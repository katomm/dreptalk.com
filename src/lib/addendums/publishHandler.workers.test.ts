import { env } from 'cloudflare:test';
import { ed25519 } from '@noble/curves/ed25519.js';
import { encode } from 'cborg';
import { describe, expect, it, vi } from 'vitest';
import { encodeBech32 } from '../crypto/bech32.js';
import { blake2b224, blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { buildTestCose } from '../governance/__fixtures__/buildTestCose.js';
import { fetchAnchorDoc } from '../governance/metadata.js';
import { canonicalizeCip100Body } from './canonical.js';
import { upsertAuthorSet } from './db.js';
import { encodeGovActionId } from './govActionId.js';
import {
  handleAddendumContext,
  handleAddendumFinalize,
  prepareAddendumBodyHash,
} from './publishHandler.js';

const GA_TX = 'bb'.repeat(32);
const GA_ID = `${GA_TX}#0`;
const BECH32_ID = encodeGovActionId(GA_TX, 0);
const NOW_MS = 1_750_000_000_000;

function coseSignWithSeed(seed: Uint8Array, payloadHex: string) {
  const pub = ed25519.getPublicKey(seed);
  const keyHash = blake2b224(pub);
  const address = new Uint8Array([0xe0, ...keyHash]);
  const protectedBstr = encode(
    new Map<number | string, unknown>([
      [1, -8],
      ['address', address],
    ]),
  );
  const payloadBytes = Uint8Array.from(Buffer.from(payloadHex, 'hex'));
  const toSign = encode(['Signature1', protectedBstr, new Uint8Array(0), payloadBytes]);
  const signature = ed25519.sign(toSign, seed);
  const coseSign1 = encode([protectedBstr, new Map(), payloadBytes, signature]);
  const coseKey = encode(
    new Map<number, unknown>([
      [1, 1],
      [3, -8],
      [-1, 6],
      [-2, pub],
    ]),
  );
  return {
    coseSign1Hex: bytesToHex(coseSign1),
    coseKeyHex: bytesToHex(coseKey),
    publicKeyHex: bytesToHex(pub),
    stakeAddrPreprod: encodeBech32('stake_test', address),
  };
}

describe('CIP-0185 publishHandler (Workers D1)', () => {
  it('allows original author to prepare, sign, and pin to Pinata with dedup, while blocking non-author pins', async () => {
    const authorSeed = new Uint8Array(32).fill(7);
    const nonAuthorSeed = new Uint8Array(32).fill(9);

    // Seed original CIP-108 signed by authorSeed.
    const origUnsigned = {
      '@context':
        'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0108/cip-0108.common.jsonld',
      hashAlgorithm: 'blake2b-256',
      body: { title: 'Test', abstract: 'Abs', motivation: 'Mot', rationale: 'Rat' },
      authors: [] as unknown[],
    };
    const { bodyHashHex: origBodyHash } = await canonicalizeCip100Body(origUnsigned, {
      safe: false,
    });
    const origSig = coseSignWithSeed(authorSeed, origBodyHash);
    const origDocJson = JSON.stringify({
      ...origUnsigned,
      authors: [
        {
          name: 'Alice',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: origSig.coseKeyHex,
            signature: origSig.coseSign1Hex,
          },
        },
      ],
    });
    const origAnchorHash = bytesToHex(blake2b256(new TextEncoder().encode(origDocJson)));

    await env.DB.prepare(
      `INSERT INTO governance_actions
         (id, proposal_id, type, title, anchor_url, anchor_hash, anchor_status, return_address, deposit, status, submitted_at, created_at, last_synced_at)
       VALUES (?, ?, 'InfoAction', 'Orig Proposal', 'https://orig.example/cip108.json', ?, 'ok', ?, '1000000000', 'active', ?, ?, ?)`,
    )
      .bind(
        GA_ID,
        BECH32_ID,
        origAnchorHash,
        origSig.stakeAddrPreprod,
        NOW_MS / 1000,
        NOW_MS,
        NOW_MS,
      )
      .run();

    const fetcher: typeof fetch = vi.fn(
      async () =>
        new Response(origDocJson, {
          status: 200,
          headers: { 'content-type': 'application/ld+json' },
        }),
    );

    // 0. Uncached author set: handleAddendumContext NEVER fetches or mutates attempts, returns 'pending'.
    const pendingCtx = await handleAddendumContext({
      db: env.DB,
      gaId: GA_ID,
      network: 'preprod',
      nowMs: NOW_MS,
      hasPinataJwt: true,
      fetcher,
    });
    expect(pendingCtx.status).toBe(200);
    expect(pendingCtx.json).toMatchObject({
      gaId: GA_ID,
      authorSetStatus: 'pending',
    });
    expect(fetcher).not.toHaveBeenCalled();

    // Seed verified author set (simulating background sync having resolved O) -> reads directly, still zero fetch.
    await upsertAuthorSet(env.DB, {
      gaId: GA_ID,
      anchorUrl: 'https://orig.example/cip108.json',
      anchorHash: origAnchorHash,
      status: 'verified',
      authorKeys: [{ pubKeyHex: origSig.publicKeyHex, name: 'Alice' }],
      onchainMismatch: false,
      onchainMismatchReason: null,
      attempts: 1,
      verifiedAt: NOW_MS / 1000,
      updatedAt: NOW_MS / 1000,
    });

    const ctxRes = await handleAddendumContext({
      db: env.DB,
      gaId: GA_ID,
      network: 'preprod',
      nowMs: NOW_MS,
      hasPinataJwt: true,
      fetcher,
    });
    expect(ctxRes.status).toBe(200);
    expect(ctxRes.json).toMatchObject({
      gaId: GA_ID,
      govActionId: BECH32_ID,
      nextSequenceNumber: 1,
      authorSetStatus: 'verified',
      pinningAvailable: true,
    });
    expect(fetcher).not.toHaveBeenCalled();

    const draftBody = {
      gaId: GA_ID,
      updateType: 'Clarification',
      sequenceNumber: 1,
      updateContext: 'Clarified scope details.',
      references: [{ '@type': 'Other', label: 'Spec', uri: 'https://example.org/spec' }],
    };

    const prepRes = await prepareAddendumBodyHash({ body: draftBody, db: env.DB });
    expect(prepRes.status).toBe(200);
    const { bodyHash } = prepRes.json as { bodyHash: string };
    expect(bodyHash).toMatch(/^[0-9a-f]{64}$/);

    // 1. Non-author signing + hostMode='pinata' -> rejected 403 pin_requires_author before hitting pinGate/upload.
    const nonAuthSig = coseSignWithSeed(nonAuthorSeed, bodyHash);
    const pinGateSpy = vi.fn(async () => ({ ok: true as const, jwt: 'jwt' }));
    const uploadSpy = vi.fn();
    const blockedPin = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'pinata',
        author: {
          name: 'Outsider',
          keyHex: nonAuthSig.coseKeyHex,
          signatureHex: nonAuthSig.coseSign1Hex,
        },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
      pinGate: pinGateSpy,
      upload: uploadSpy,
    });
    expect(blockedPin.status).toBe(403);
    expect((blockedPin.json as { error: string }).error).toBe('pin_requires_author');
    expect(pinGateSpy).not.toHaveBeenCalled();
    expect(uploadSpy).not.toHaveBeenCalled();

    // 2. Same non-author with hostMode='external' -> allowed! Returns downloadable signed JSON-LD.
    const externalRes = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'external',
        author: {
          name: 'Outsider',
          keyHex: nonAuthSig.coseKeyHex,
          signatureHex: nonAuthSig.coseSign1Hex,
        },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
    });
    expect(externalRes.status).toBe(200);
    expect(externalRes.json).toMatchObject({
      hostMode: 'external',
      signerMatch: 'unverified',
      txHash: GA_TX,
      index: 0,
    });

    // 3. Original author with hostMode='pinata' -> pins to IPFS with kind='cip185', and 2nd call dedups.
    const authSig = coseSignWithSeed(authorSeed, bodyHash);
    const fakeCid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
    const uploader = vi.fn(async (file: File) => ({
      cid: fakeCid,
      size: file.size,
      fileId: 'pin-file-185',
      isDuplicate: false,
    }));

    const pinGateSpy2 = vi.fn(async () => ({ ok: true as const, jwt: 'jwt', groupId: 'grp' }));
    const pinRes1 = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'pinata',
        author: { name: 'Alice', keyHex: authSig.coseKeyHex, signatureHex: authSig.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
      pinGate: pinGateSpy2,
      upload: uploader,
    });
    expect(pinRes1.status).toBe(200);
    expect(pinRes1.json).toMatchObject({
      hostMode: 'pinata',
      anchorUrl: `ipfs://${fakeCid}`,
      signerMatch: 'original-author',
    });
    expect(uploader).toHaveBeenCalledTimes(1);
    expect(pinGateSpy2).toHaveBeenCalledTimes(1);

    const row = await env.DB.prepare(
      'SELECT kind, pinata_file_id FROM gov_action_metadata WHERE hash = ?',
    )
      .bind((pinRes1.json as { dataHash: string }).dataHash)
      .first<{ kind: string; pinata_file_id: string }>();
    expect(row).toEqual({ kind: 'cip185', pinata_file_id: 'pin-file-185' });

    // Re-finalizing identical cached content hits cache BEFORE calling pinGate -> zero quota burned.
    const pinRes2 = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'pinata',
        author: { name: 'Alice', keyHex: authSig.coseKeyHex, signatureHex: authSig.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
      pinGate: pinGateSpy2,
      upload: uploader,
    });
    expect(pinRes2.status).toBe(200);
    expect((pinRes2.json as { reused?: boolean }).reused).toBe(true);
    expect(uploader).toHaveBeenCalledTimes(1);
    expect(pinGateSpy2).toHaveBeenCalledTimes(1);

    // 4. Hosting on DRepTalk: refused for a non-author, served from our own site for the author.
    const blockedHost = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'dreptalk',
        author: { keyHex: nonAuthSig.coseKeyHex, signatureHex: nonAuthSig.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
    });
    expect(blockedHost.status).toBe(403);

    const hosted = await handleAddendumFinalize({
      body: {
        ...draftBody,
        hostMode: 'dreptalk',
        author: { name: 'Alice', keyHex: authSig.coseKeyHex, signatureHex: authSig.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      fetcher,
    });
    expect(hosted.status).toBe(200);
    const hostedJson = hosted.json as { hostMode: string; anchorUrl: string; dataHash: string };
    expect(hostedJson.hostMode).toBe('dreptalk');
    expect(hostedJson.anchorUrl).toBe(`https://preprod.dreptalk.com/addendum/${hostedJson.dataHash}.jsonld`);
    // The sync reads the hosted document straight from D1 and it passes the strict hash check.
    const readBack = await fetchAnchorDoc(hostedJson.anchorUrl, hostedJson.dataHash, {
      db: env.DB,
      fetchImpl: fetcher,
      strictHash: true,
    });
    expect(readBack.status).toBe('ok');
  });

  it('allows deposit return key fallback pinning when O is empty and rejects invalid witnesses', async () => {
    const stakeSeed = new Uint8Array(32).fill(5);
    const pub = ed25519.getPublicKey(stakeSeed);
    const stakeAddr = encodeBech32('stake_test', new Uint8Array([0xe0, ...blake2b224(pub)]));

    await env.DB.prepare(
      `INSERT INTO governance_actions
         (id, proposal_id, type, title, anchor_url, anchor_hash, anchor_status, return_address, deposit, status, submitted_at, created_at, last_synced_at)
       VALUES (?, ?, 'InfoAction', 'No Anchor Action', NULL, NULL, 'missing', ?, '1000000000', 'active', ?, ?, ?)`,
    )
      .bind(GA_ID, BECH32_ID, stakeAddr, NOW_MS / 1000, NOW_MS, NOW_MS)
      .run();

    const body = {
      gaId: GA_ID,
      updateType: 'Update',
      sequenceNumber: 1,
      updateContext: 'Fallback deposit key update.',
    };
    const { bodyHash } = (await prepareAddendumBodyHash({ body, db: env.DB })).json as {
      bodyHash: string;
    };
    const sig = coseSignWithSeed(stakeSeed, bodyHash);

    const fakeCid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
    const res = await handleAddendumFinalize({
      body: {
        ...body,
        hostMode: 'pinata',
        author: { keyHex: sig.coseKeyHex, signatureHex: sig.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
      pinGate: async () => ({ ok: true, jwt: 'jwt' }),
      upload: async file => ({
        cid: fakeCid,
        size: file.size,
        fileId: 'pin-2',
        isDuplicate: false,
      }),
    });
    expect(res.status).toBe(200);
    expect((res.json as { signerMatch: string }).signerMatch).toBe('deposit-account');

    // Wrong network tag witness -> 400 invalid_witness.
    const mainnetWitness = await buildTestCose({
      payloadHex: bodyHash,
      addrType: 'reward',
      networkId: 1,
      hashed: false,
    });
    const badRes = await handleAddendumFinalize({
      body: {
        ...body,
        hostMode: 'external',
        author: { keyHex: mainnetWitness.coseKeyHex, signatureHex: mainnetWitness.coseSign1Hex },
      },
      db: env.DB,
      network: 'preprod',
      expectedNetworkId: 0,
      nowMs: NOW_MS,
    });
    expect(badRes.status).toBe(400);
    expect((badRes.json as { error: string }).error).toBe('invalid_witness');
  });
});
