import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildTestCose } from '../governance/__fixtures__/buildTestCose.js';
import { verifyCip100Witnesses, verifyPublishedAddendumWitness } from './witness.js';

const DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE_JSON = JSON.parse(readFileSync(join(DIR, '__fixtures__/update.jsonld'), 'utf8')) as {
  authors: Array<{
    name?: string;
    witness: { witnessAlgorithm: string; publicKey: string; signature: string };
  }>;
};
const FIXTURE_BODY_HASH = '632bc7dce83652ea9f21bbfe8e819405e31de1af6bde583ba2e3c7e197298c49';

describe('CIP-0185 witness verification', () => {
  it('verifies the official CIP-0185 raw 32-byte Ed25519 signature over bodyHash and rejects tampering', async () => {
    const ok = await verifyCip100Witnesses(FIXTURE_JSON.authors, FIXTURE_BODY_HASH);
    expect(ok.totalCount).toBe(1);
    expect(ok.invalidCount).toBe(0);
    expect(ok.validSigners).toEqual([
      {
        pubKeyHex: '7ea09a34aebb13c9841c71397b1cabfec5ddf950405293dee496cac2f437480a',
        name: 'Proposer Name',
        witnessAlgorithm: 'ed25519',
      },
    ]);

    const tampered = structuredClone(FIXTURE_JSON.authors);
    const sig = tampered[0].witness.signature;
    tampered[0].witness.signature = `${sig[0] === 'a' ? 'b' : 'a'}${sig.slice(1)}`;
    const bad = await verifyCip100Witnesses(tampered, FIXTURE_BODY_HASH);
    expect(bad.validSigners).toEqual([]);
    expect(bad.invalidCount).toBe(1);
  });

  it('counts witnesses beyond the checked limit as invalid instead of ignoring them', async () => {
    const many = Array.from({ length: 51 }, () => structuredClone(FIXTURE_JSON.authors[0]));
    const res = await verifyCip100Witnesses(many, FIXTURE_BODY_HASH);
    expect(res.truncated).toBe(true);
    expect(res.totalCount).toBe(51);
    expect(res.invalidCount).toBe(1);
  });

  it('verifies CIP-0008 COSE_Sign1 witnesses (reward and enterprise keys) and rejects network/payload mismatch', async () => {
    const bodyHashHex = 'cd'.repeat(32);
    const reward = await buildTestCose({
      payloadHex: bodyHashHex,
      addrType: 'reward',
      networkId: 0,
      hashed: false,
    });
    const enterprise = await buildTestCose({
      payloadHex: bodyHashHex,
      addrType: 'enterprise',
      networkId: 0,
      hashed: false,
    });

    const pubReward = await verifyPublishedAddendumWitness({
      keyHex: reward.coseKeyHex,
      signatureHex: reward.coseSign1Hex,
      bodyHashHex,
      expectedNetworkId: 0,
    });
    expect(pubReward).toEqual({ ok: true, publicKeyHex: reward.publicKeyHex });

    const pubDrep = await verifyPublishedAddendumWitness({
      keyHex: enterprise.coseKeyHex,
      signatureHex: enterprise.coseSign1Hex,
      bodyHashHex,
      expectedNetworkId: 0,
    });
    expect(pubDrep).toEqual({ ok: true, publicKeyHex: enterprise.publicKeyHex });

    const wrongNet = await verifyPublishedAddendumWitness({
      keyHex: reward.coseKeyHex,
      signatureHex: reward.coseSign1Hex,
      bodyHashHex,
      expectedNetworkId: 1,
    });
    expect(wrongNet.ok).toBe(false);

    const mixedList = await verifyCip100Witnesses(
      [
        {
          name: 'Stake Signer',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: reward.coseKeyHex,
            signature: reward.coseSign1Hex,
          },
        },
        {
          name: 'DRep Signer',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: enterprise.coseKeyHex,
            signature: enterprise.coseSign1Hex,
          },
        },
      ],
      bodyHashHex,
    );
    expect(mixedList.invalidCount).toBe(0);
    expect(mixedList.validSigners).toHaveLength(2);
  });
});
