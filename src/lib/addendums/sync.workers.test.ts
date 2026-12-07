import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { buildTestCose } from '../governance/__fixtures__/buildTestCose.js';
import { UNLIMITED } from '../sync/queryBudget.js';
import { canonicalizeCip100Body, CIP185_COMMON_CONTEXT } from './canonical.js';
import { CIP185_ANCHOR_TYPE, CIP185_DOC_TYPE } from './constants.js';
import {
  getActionsNeedingAuthorSet,
  getAddendumSyncState,
  getAddendumsForAction,
  getAnchorUrisWithStatusForAction,
  getAuthorSetForAction,
  upsertAddendumAnchors,
  upsertAuthorSet,
} from './db.js';
import { encodeGovActionId } from './govActionId.js';
import { type AddendumSyncKoios, resolveActionAuthorSet, syncAddendums } from './sync.js';

const GA_TX = 'aa'.repeat(32);
const GA_ID = `${GA_TX}#0`;
const BECH32_ID = encodeGovActionId(GA_TX, 0);
const NOW = 1_750_000_000;

async function buildSignedCip108Doc() {
  const body = {
    title: 'Workers Sync Test Proposal',
    abstract: 'Abstract text',
    motivation: 'Motivation text',
    rationale: 'Rationale text',
  };
  const unsigned = {
    '@context':
      'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0108/cip-0108.common.jsonld',
    hashAlgorithm: 'blake2b-256',
    body,
    authors: [] as unknown[],
  };
  const { bodyHashHex } = await canonicalizeCip100Body(unsigned, { safe: false });
  const cose = await buildTestCose({
    payloadHex: bodyHashHex,
    addrType: 'reward',
    networkId: 0,
    hashed: false,
  });
  const docJson = JSON.stringify({
    ...unsigned,
    authors: [
      {
        name: 'Orig Author',
        witness: {
          witnessAlgorithm: 'CIP-0008',
          publicKey: cose.coseKeyHex,
          signature: cose.coseSign1Hex,
        },
      },
    ],
  });
  return {
    docJson,
    dataHash: bytesToHex(blake2b256(new TextEncoder().encode(docJson))),
    cose,
  };
}

async function buildSignedCip185Update(opts: {
  sequenceNumber: number;
  updateContext: string;
  signerSeedCose?: Awaited<ReturnType<typeof buildTestCose>>;
  overrideKey?: { coseKeyHex: string; pubHashPayloadHex: string };
}) {
  const body = {
    governanceActionId: BECH32_ID,
    updateType: 'Clarification',
    sequenceNumber: opts.sequenceNumber,
    updateContext: opts.updateContext,
  };
  const unsigned = {
    '@context': CIP185_COMMON_CONTEXT,
    '@type': CIP185_DOC_TYPE,
    hashAlgorithm: 'blake2b-256',
    body,
    authors: [] as unknown[],
  };
  const { bodyHashHex } = await canonicalizeCip100Body(unsigned, { safe: true });
  return { unsigned, bodyHashHex };
}

describe('syncAddendums & resolveActionAuthorSet (Workers D1)', () => {
  it('discovers label 1694 anchors with depth/dedup/fallback URI, caches O, and handles rollbacks', async () => {
    const orig = await buildSignedCip108Doc();
    await env.DB.prepare(
      `INSERT INTO governance_actions
         (id, proposal_id, type, title, anchor_url, anchor_hash, anchor_status, return_address, deposit, status, submitted_at, created_at, last_synced_at)
       VALUES (?, ?, 'InfoAction', 'Test Action', ?, ?, 'ok', 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv', '1000000000', 'active', ?, ?, ?)`,
    )
      .bind(
        GA_ID,
        BECH32_ID,
        'https://orig.example/cip108.jsonld',
        orig.dataHash,
        NOW,
        NOW * 1000,
        NOW * 1000,
      )
      .run();

    // Reuse original author's COSE signing key? Wait: buildTestCose generates a random key each time,
    // so let's sign our update with buildTestCose or verify both author-mismatch/non-author and fallback URI!
    const updUnsigned = await buildSignedCip185Update({
      sequenceNumber: 1,
      updateContext: 'Clarified milestones.',
    });
    const updCose = await buildTestCose({
      payloadHex: updUnsigned.bodyHashHex,
      addrType: 'reward',
      networkId: 0,
      hashed: false,
    });
    const updateDocJson = JSON.stringify({
      ...updUnsigned.unsigned,
      authors: [
        {
          name: 'Other Signer',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: updCose.coseKeyHex,
            signature: updCose.coseSign1Hex,
          },
        },
      ],
    });
    const updateHash = bytesToHex(blake2b256(new TextEncoder().encode(updateDocJson)));

    const txEarly = '10'.repeat(32);
    const txLateSameHash = '20'.repeat(32);
    const txAboveDepth = '30'.repeat(32);
    const txOther1694 = '40'.repeat(32);

    const blocks = new Map<number, string>([
      [40, 'b0'.repeat(32)],
      [100, 'b1'.repeat(32)],
      [102, 'b2'.repeat(32)],
      [115, 'b3'.repeat(32)],
    ]);

    const koios: AddendumSyncKoios = {
      tip: async () => ({ epoch_no: 200, block_no: 112, abs_slot: 5000 }),
      blockAt: async h => (blocks.has(h) ? { hash: blocks.get(h)!, block_time: NOW } : null),
      firstBlockAfterSlot: async () => ({ height: 40, slot: 1000 }),
      txByMetalabel: async () => [
        { tx_hash: txEarly, block_hash: blocks.get(40)!, block_height: 40 },
        { tx_hash: txOther1694, block_hash: blocks.get(40)!, block_height: 40 },
        { tx_hash: txLateSameHash, block_hash: blocks.get(100)!, block_height: 100 },
        {
          tx_hash: txAboveDepth,
          block_hash: blocks.get(110) ?? 'ba'.repeat(32),
          block_height: 110,
        }, // > 112 - 10 = 102
      ],
      txMetadataBatch: async hashes =>
        hashes.map(h => {
          if (h === txEarly) {
            return {
              tx_hash: h,
              metadata: {
                '1694': {
                  '@type': CIP185_ANCHOR_TYPE,
                  txHash: GA_TX,
                  index: 0,
                  dataHash: updateHash,
                  uri: ['https://dead-mirror.example/update.jsonld'],
                },
              },
            };
          }
          if (h === txLateSameHash) {
            return {
              tx_hash: h,
              metadata: {
                '1694': {
                  '@type': CIP185_ANCHOR_TYPE,
                  txHash: GA_TX,
                  index: 0,
                  dataHash: updateHash,
                  uri: ['https://live-mirror.example/update.jsonld'],
                },
              },
            };
          }
          return { tx_hash: h, metadata: { '1694': { '@type': 'SomethingElse' } } };
        }),
      txPositionBatch: async hashes =>
        hashes.map(h =>
          h === txEarly
            ? {
                tx_hash: h,
                block_hash: blocks.get(40)!,
                block_height: 40,
                tx_block_index: 1,
                absolute_slot: 2000,
                tx_timestamp: NOW - 100,
              }
            : {
                tx_hash: h,
                block_hash: blocks.get(100)!,
                block_height: 100,
                tx_block_index: 0,
                absolute_slot: 3000,
                tx_timestamp: NOW - 50,
              },
        ),
    };

    const fetcher: typeof fetch = async input => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === 'https://dead-mirror.example/update.jsonld') {
        return new Response('unavailable', { status: 500 });
      }
      if (url === 'https://live-mirror.example/update.jsonld') {
        return new Response(updateDocJson, {
          status: 200,
          headers: { 'content-type': 'application/ld+json' },
        });
      }
      if (url === 'https://orig.example/cip108.jsonld') {
        return new Response(orig.docJson, {
          status: 200,
          headers: { 'content-type': 'application/ld+json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const res1 = await syncAddendums({
      db: env.DB,
      koios,
      network: 'preprod',
      now: NOW,
      fetcher,
      budget: UNLIMITED,
    });

    expect(res1.healthy).toBe(true);
    expect(res1.anchorsDiscovered).toBe(2);
    expect(res1.addendumsFetched).toBe(1);
    expect(res1.authorSetsResolved).toBe(1);
    expect(res1.evaluated).toBe(1);

    // Logical addendum deduplicated to earliest anchor (block 90, txEarly) while succeeding via fallback URI.
    const rows = await getAddendumsForAction(env.DB, GA_ID);
    expect(rows).toHaveLength(1);
    expect(rows[0].firstTxHash).toBe(txEarly);
    expect(rows[0].anchorCount).toBe(2);
    expect(rows[0].fetchStatus).toBe('ok');
    expect(rows[0].verificationStatus).toBe('unverified');
    expect(rows[0].warnings.some(w => w.code === 'non-author-witness')).toBe(true);

    // Sync state advanced to safe tip 102 with block hash b2...
    const state = await getAddendumSyncState(env.DB);
    expect(state.lastBlockHeight).toBe(102);
    expect(state.lastBlockHash).toBe(blocks.get(102));

    // Cached author set O stays 'verified' even when original URL goes down later.
    const failingFetcher: typeof fetch = async () => new Response('gone', { status: 500 });
    const cachedO = await resolveActionAuthorSet(
      {
        gaId: GA_ID,
        type: 'InfoAction',
        anchorUrl: 'https://orig.example/cip108.jsonld',
        anchorHash: orig.dataHash,
        deposit: '1000000000',
        returnAddress: null,
        onchainPayload: null,
      },
      { db: env.DB, network: 'preprod', now: NOW + 100, fetcher: failingFetcher },
    );
    expect(cachedO.status).toBe('verified');
    expect(cachedO.authorKeys).toHaveLength(1);
    expect((await getAuthorSetForAction(env.DB, GA_ID))?.authorKeys[0].pubKeyHex).toBe(
      orig.cose.publicKeyHex,
    );

    // Now simulate rollback at height 102 -> blockAt(102) returns forked hash -> rewinds and prunes block 100 anchor.
    const rollbackKoios: AddendumSyncKoios = {
      ...koios,
      tip: async () => ({ epoch_no: 200, block_no: 112, abs_slot: 5000 }),
      blockAt: async h =>
        h === 102
          ? { hash: 'f0'.repeat(32), block_time: NOW }
          : blocks.has(h)
            ? { hash: blocks.get(h)!, block_time: NOW }
            : null,
      txByMetalabel: async () => [],
    };
    await syncAddendums({
      db: env.DB,
      koios: rollbackKoios,
      network: 'preprod',
      now: NOW + 200,
      fetcher,
      budget: UNLIMITED,
    });
    const afterRollback = await getAddendumsForAction(env.DB, GA_ID);
    expect(afterRollback).toHaveLength(1);
    expect(afterRollback[0].anchorCount).toBe(1);
    expect(afterRollback[0].firstTxHash).toBe(txEarly);
  });

  it('persists canonicalize-failed for broken @context, keeps retrying, and never overwrites verified author sets', async () => {
    const brokenGa = `${'cc'.repeat(32)}#0`;
    const brokenDoc = JSON.stringify({
      '@context': 'https://untrusted.example/custom.jsonld',
      body: { title: 'Broken context' },
      authors: [],
    });
    const brokenHash = bytesToHex(blake2b256(new TextEncoder().encode(brokenDoc)));

    await env.DB.prepare(
      `INSERT INTO governance_actions (id, type, status, anchor_url, anchor_hash, submitted_epoch, submitted_at, created_at, last_synced_at)
       VALUES (?, 'InfoAction', 'active', 'https://orig.example/broken.jsonld', ?, 200, ?, ?, ?)`,
    )
      .bind(brokenGa, brokenHash, NOW - 1000, NOW * 1000, NOW * 1000)
      .run();

    await upsertAddendumAnchors(env.DB, [
      {
        txHash: '10'.repeat(32),
        gaId: brokenGa,
        dataHash: '20'.repeat(32),
        uri: 'https://orig.example/add1.jsonld',
        blockHeight: 100,
        blockHash: '30'.repeat(32),
        absSlot: 1000,
        txIndex: 0,
        blockTime: NOW - 100,
        discoveredAt: NOW,
      },
    ]);

    const resFail = await resolveActionAuthorSet(
      {
        gaId: brokenGa,
        type: 'InfoAction',
        anchorUrl: 'https://orig.example/broken.jsonld',
        anchorHash: brokenHash,
        deposit: null,
        returnAddress: null,
        onchainPayload: null,
      },
      {
        db: env.DB,
        network: 'preprod',
        now: NOW,
        fetcher: async () =>
          new Response(brokenDoc, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      },
    );
    expect(resFail.status).toBe('canonicalize-failed');
    expect(resFail.verifiedAt).toBeNull();

    // Retried by getActionsNeedingAuthorSet instead of cached forever as 'verified'.
    const retryQueue = await getActionsNeedingAuthorSet(env.DB, { maxAttempts: 10, limit: 10 });
    expect(retryQueue.some(a => a.gaId === brokenGa)).toBe(true);

    // Once verified, upsertAuthorSet refuses to overwrite with a non-verified row.
    const verifiedGa = `${'dd'.repeat(32)}#0`;
    await upsertAuthorSet(env.DB, {
      gaId: verifiedGa,
      anchorUrl: 'https://orig.example/ok.jsonld',
      anchorHash: '40'.repeat(32),
      status: 'verified',
      authorKeys: [{ pubKeyHex: 'ee'.repeat(32), name: 'Verified Author' }],
      onchainMismatch: false,
      onchainMismatchReason: null,
      attempts: 1,
      verifiedAt: NOW,
      updatedAt: NOW,
    });
    await upsertAuthorSet(env.DB, {
      gaId: verifiedGa,
      anchorUrl: 'https://orig.example/ok.jsonld',
      anchorHash: '40'.repeat(32),
      status: 'fetch-failed',
      authorKeys: [],
      onchainMismatch: false,
      onchainMismatchReason: null,
      attempts: 2,
      verifiedAt: null,
      updatedAt: NOW + 10,
    });
    const kept = await getAuthorSetForAction(env.DB, verifiedGa);
    expect(kept?.status).toBe('verified');
    expect(kept?.authorKeys).toHaveLength(1);
  });

  it('continues past bad-hash mirrors, tracks per-URI statuses, and retries hash-mismatch when a new mirror URI arrives', async () => {
    const gaId = `${'ee'.repeat(32)}#0`;
    const updUnsigned = await buildSignedCip185Update({
      sequenceNumber: 1,
      updateContext: 'Mirror test update.',
    });
    const updCose = await buildTestCose({
      payloadHex: updUnsigned.bodyHashHex,
      addrType: 'reward',
      networkId: 0,
      hashed: false,
    });
    const updateDocJson = JSON.stringify({
      ...updUnsigned.unsigned,
      authors: [
        {
          name: 'Mirror Author',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: updCose.coseKeyHex,
            signature: updCose.coseSign1Hex,
          },
        },
      ],
    });
    const updateDataHash = bytesToHex(blake2b256(new TextEncoder().encode(updateDocJson)));
    const badMirrorUri = 'https://bad-mirror.example/update.jsonld';
    const goodMirrorUri = 'https://good-mirror.example/update.jsonld';

    await env.DB.prepare(
      `INSERT INTO governance_actions (id, type, status, submitted_epoch, submitted_at, created_at, last_synced_at)
       VALUES (?, 'InfoAction', 'active', 200, ?, ?, ?)`,
    )
      .bind(gaId, NOW - 1000, NOW * 1000, NOW * 1000)
      .run();

    // First anchor points only to a tampered mirror -> results in hash-mismatch.
    await upsertAddendumAnchors(env.DB, [
      {
        txHash: '50'.repeat(32),
        gaId,
        dataHash: updateDataHash,
        uri: badMirrorUri,
        blockHeight: 100,
        blockHash: '60'.repeat(32),
        absSlot: 1000,
        txIndex: 0,
        blockTime: NOW - 100,
        discoveredAt: NOW,
      },
    ]);

    const koiosNoNew: AddendumSyncKoios = {
      tip: async () => ({ epoch_no: 200, block_no: 112, abs_slot: 5000 }),
      blockAt: async h => ({ hash: `b${h}`.padEnd(64, '0').slice(0, 64), block_time: NOW }),
      txByMetalabel: async () => [],
      txMetadataBatch: async () => [],
      txPositionBatch: async () => [],
    };
    const mirrorFetcher: typeof fetch = async input => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === badMirrorUri) {
        return new Response('{"tampered":true}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === goodMirrorUri) {
        return new Response(updateDocJson, {
          status: 200,
          headers: { 'content-type': 'application/ld+json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    await syncAddendums({
      db: env.DB,
      koios: koiosNoNew,
      network: 'preprod',
      now: NOW,
      fetcher: mirrorFetcher,
      budget: UNLIMITED,
    });
    const afterBad = await getAddendumsForAction(env.DB, gaId);
    expect(afterBad[0].fetchStatus).toBe('hash-mismatch');

    // Now a second anchor for the same dataHash adds a valid mirror URI -> resets fetch_status to pending
    // and succeeds by skipping past the earlier hash-mismatch mirror while recording per-URI statuses!
    await upsertAddendumAnchors(env.DB, [
      {
        txHash: '51'.repeat(32),
        gaId,
        dataHash: updateDataHash,
        uri: goodMirrorUri,
        blockHeight: 101,
        blockHash: '61'.repeat(32),
        absSlot: 1010,
        txIndex: 0,
        blockTime: NOW - 50,
        discoveredAt: NOW + 10,
      },
    ]);

    const pendingAfterMirror = await getAddendumsForAction(env.DB, gaId);
    expect(pendingAfterMirror[0].fetchStatus).toBe('pending');

    await syncAddendums({
      db: env.DB,
      koios: koiosNoNew,
      network: 'preprod',
      now: NOW + 20,
      fetcher: mirrorFetcher,
      budget: UNLIMITED,
    });
    const afterRecover = await getAddendumsForAction(env.DB, gaId);
    expect(afterRecover[0].fetchStatus).toBe('ok');
    expect(afterRecover[0].anchorCount).toBe(2);

    const uriMap = await getAnchorUrisWithStatusForAction(env.DB, gaId);
    const uris = uriMap.get(updateDataHash) ?? [];
    expect(uris.map(u => [u.uri, u.lastFetchStatus])).toEqual([
      [badMirrorUri, 'hash-mismatch'],
      [goodMirrorUri, 'ok'],
    ]);
  });
});
