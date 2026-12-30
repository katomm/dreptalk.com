// DRep metadata D1 access tests -- runs in real workerd via @cloudflare/vitest-plugin.
// Exercises the content-addressed putDrepMetadata / getDrepMetadataByHash and GC
// against the real miniflare D1 binding. Hashes are kept globally unique so the
// by-hash read is unambiguous.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { putDrepMetadata, getDrepMetadataByHash, gcDrepMetadata } from './drepMetadata.js';

const db = () => env.DB;

const NOW = 1_748_000_000;

// Fixture values: a realistic CIP-129 drep id and matching JSON + hash.
const DREP_ID = 'drep1yyqw67szjkwns4vfqvnk0v8r20zy5qmv3hge2qlxm0s3apgsp3qsk6j5t4';
const BODY = JSON.stringify({ '@context': 'https://github.com/cardano-foundation/CIPs/tree/master/CIP-0119', name: 'Test DRep', bio: 'Hello' });
const HASH = 'a'.repeat(64); // 64 hex chars, placeholder for blake2b-256 output
const NAME = 'Test DRep';

describe('putDrepMetadata + getDrepMetadataByHash', () => {
  it('inserts a row and reads it back by hash with all fields intact', async () => {
    await putDrepMetadata(db(), { drepId: DREP_ID, body: BODY, hash: HASH, name: NAME, createdAt: NOW });

    const result = await getDrepMetadataByHash(db(), HASH);

    expect(result).not.toBeNull();
    expect(result!.drepId).toBe(DREP_ID);
    // body must round-trip exactly, byte-for-byte (it is hashed on-chain).
    expect(result!.body).toBe(BODY);
    expect(result!.hash).toBe(HASH);
    expect(result!.name).toBe(NAME);
    expect(result!.createdAt).toBe(NOW);
  });

  it('returns null for an unknown hash', async () => {
    expect(await getDrepMetadataByHash(db(), 'b'.repeat(64))).toBeNull();
    expect(await getDrepMetadataByHash(db(), '9'.repeat(64))).toBeNull();
  });

  it('is content-addressed: re-posting identical content only moves its timestamp forward', async () => {
    const drepId = `${DREP_ID}-idem`;
    const hash = '5'.repeat(64);
    await putDrepMetadata(db(), { drepId, body: BODY, hash, name: NAME, createdAt: NOW });
    // A second write of the SAME content (same hash) must not overwrite or error.
    // It restarts the grace period of the cleanup.
    await putDrepMetadata(db(), { drepId, body: BODY, hash, name: 'Tampered', createdAt: NOW + 9999 });

    const result = await getDrepMetadataByHash(db(), hash);
    expect(result!.name).toBe(NAME); // original kept
    expect(result!.createdAt).toBe(NOW + 9999);
  });

  it('lets two different documents for the same drep id coexist (no clobber)', async () => {
    const drepId = `${DREP_ID}-coexist`;
    const bodyA = '{"v":1}';
    const hashA = '1'.repeat(64);
    const bodyB = '{"v":2}';
    const hashB = '2'.repeat(64);
    await putDrepMetadata(db(), { drepId, body: bodyA, hash: hashA, name: 'A', createdAt: NOW });
    await putDrepMetadata(db(), { drepId, body: bodyB, hash: hashB, name: 'B', createdAt: NOW + 1 });

    expect((await getDrepMetadataByHash(db(), hashA))!.body).toBe(bodyA);
    expect((await getDrepMetadataByHash(db(), hashB))!.body).toBe(bodyB);
  });
});

describe('gcDrepMetadata', () => {
  it('restarts the grace period when the same profile is hosted again', async () => {
    const doc = { drepId: 'gc-returning-drep', body: '{}', hash: '9'.repeat(64), name: 'R' };
    await putDrepMetadata(db(), { ...doc, createdAt: 1000 });
    await putDrepMetadata(db(), { ...doc, createdAt: 1_000_000 });
    await gcDrepMetadata(db(), { registeredIds: new Set(['someone-else']), keepHashes: new Set(), olderThanSec: 500_000 });
    expect(await getDrepMetadataByHash(db(), doc.hash)).not.toBeNull();
  });

  it('deletes only old rows that are neither a registered drep nor a referenced hash', async () => {
    const OLD = 1000;
    const RECENT = 1_000_000;
    const THRESHOLD = 500_000;

    const registeredId = 'gc-registered-drep';
    const registeredHash = 'd'.repeat(64);
    const referencedId = 'gc-referenced-junk-id';
    const referencedHash = 'c'.repeat(64);
    const junkId = 'gc-pure-junk-id';
    const junkHash = 'e'.repeat(64);
    const recentJunkId = 'gc-recent-junk-id';
    const recentHash = 'f'.repeat(64);

    // A: registered drep, old -> kept (registered)
    await putDrepMetadata(db(), { drepId: registeredId, body: '{}', hash: registeredHash, name: 'A', createdAt: OLD });
    // B: junk id but its hash is a current on-chain anchor, old -> kept (referenced)
    await putDrepMetadata(db(), { drepId: referencedId, body: '{}', hash: referencedHash, name: 'B', createdAt: OLD });
    // C: pure junk, old -> deleted
    await putDrepMetadata(db(), { drepId: junkId, body: '{}', hash: junkHash, name: 'C', createdAt: OLD });
    // D: pure junk but recent (within grace) -> kept
    await putDrepMetadata(db(), { drepId: recentJunkId, body: '{}', hash: recentHash, name: 'D', createdAt: RECENT });

    const result = await gcDrepMetadata(db(), {
      registeredIds: new Set([registeredId]),
      keepHashes: new Set([referencedHash]),
      olderThanSec: THRESHOLD,
    });

    expect(result.deleted).toBe(1);
    expect(await getDrepMetadataByHash(db(), registeredHash)).not.toBeNull();
    expect(await getDrepMetadataByHash(db(), referencedHash)).not.toBeNull();
    expect(await getDrepMetadataByHash(db(), junkHash)).toBeNull();
    expect(await getDrepMetadataByHash(db(), recentHash)).not.toBeNull();
  });

  it('keeps every document of a DRep that has a dreps row, even after it retired', async () => {
    const retiredId = 'gc-retired-drep';
    await db()
      .prepare(
        `INSERT INTO dreps (drep_id, hex, has_script, status, active, last_synced_at, created_at)
         VALUES (?, 'ab', 0, 'retired', 0, 1, 1)`,
      )
      .bind(retiredId)
      .run();
    await putDrepMetadata(db(), { drepId: retiredId, body: '{"v":1}', hash: '6'.repeat(64), name: 'old', createdAt: 100 });
    await putDrepMetadata(db(), { drepId: retiredId, body: '{"v":2}', hash: '7'.repeat(64), name: 'last', createdAt: 100 });

    const result = await gcDrepMetadata(db(), { registeredIds: new Set(), keepHashes: new Set(), olderThanSec: 500_000 });

    expect(result.deleted).toBe(0);
    expect(await getDrepMetadataByHash(db(), '6'.repeat(64))).not.toBeNull();
    expect(await getDrepMetadataByHash(db(), '7'.repeat(64))).not.toBeNull();
  });

  it('deletes only the junk row of an unregistered drep id, keeping its referenced-hash row', async () => {
    const id = 'gc-mixed-unregistered';
    const keptHash = '3'.repeat(64);
    const junkHash = '4'.repeat(64);
    await putDrepMetadata(db(), { drepId: id, body: '{"keep":1}', hash: keptHash, name: 'keep', createdAt: 100 });
    await putDrepMetadata(db(), { drepId: id, body: '{"junk":1}', hash: junkHash, name: 'junk', createdAt: 100 });

    const result = await gcDrepMetadata(db(), {
      registeredIds: new Set(), // id is NOT registered
      keepHashes: new Set([keptHash]), // but one of its hashes is on-chain
      olderThanSec: 500_000,
    });

    expect(result.deleted).toBe(1);
    expect(await getDrepMetadataByHash(db(), keptHash)).not.toBeNull(); // referenced row kept
    expect(await getDrepMetadataByHash(db(), junkHash)).toBeNull(); // junk row deleted
  });
});
