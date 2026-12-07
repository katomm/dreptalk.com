import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { getCollectablePins, putGovActionMetadata } from '../db/govActionMetadata.js';
import { collectUnreferencedPins } from '../governance/pinCollector.js';

const NOW = 1_750_000_000;
const OLD = NOW - 30 * 86_400;

describe('CIP-0185 pin-gc protection (Workers D1)', () => {
  it('never collects a CIP-0185 pin anchored in ga_addendum_anchors and supports excludeKinds', async () => {
    const anchoredHash = 'aa'.repeat(32);
    const unanchored185 = 'bb'.repeat(32);
    const unanchored108 = 'cc'.repeat(32);

    await putGovActionMetadata(env.DB, {
      hash: anchoredHash,
      cid: 'cid-185-anchored',
      body: '{}',
      createdAt: OLD,
      pinataFileId: 'file-185-anchored',
      kind: 'cip185',
    });
    await putGovActionMetadata(env.DB, {
      hash: unanchored185,
      cid: 'cid-185-orphan',
      body: '{}',
      createdAt: OLD,
      pinataFileId: 'file-185-orphan',
      kind: 'cip185',
    });
    await putGovActionMetadata(env.DB, {
      hash: unanchored108,
      cid: 'cid-108-orphan',
      body: '{}',
      createdAt: OLD,
      pinataFileId: 'file-108-orphan',
      kind: 'cip108',
    });

    await env.DB.prepare(
      `INSERT INTO ga_addendum_anchors
         (tx_hash, ga_id, data_hash, uri, block_height, block_hash, abs_slot, tx_index, block_time, discovered_at)
       VALUES (?, ?, ?, 'ipfs://cid-185-anchored', 100, ?, 1000, 0, ?, ?)`,
    )
      .bind('11'.repeat(32), `${'22'.repeat(32)}#0`, anchoredHash, '33'.repeat(32), OLD, OLD)
      .run();

    // With excludeKinds=['cip185'] (when addendums discovery was unhealthy): only cip108 orphan is eligible.
    const protectedRes = await getCollectablePins(env.DB, {
      graceCutoff: NOW - 7 * 86_400,
      staleClaimCutoff: NOW - 3600,
      limit: 50,
      excludeKinds: ['cip185'],
    });
    expect(protectedRes.pins.map(p => p.hash)).toEqual([unanchored108]);

    // When discovery succeeded cleanly (no excludeKinds): anchoredHash stays protected, unanchored185 + unanchored108 are eligible.
    const removeFile = vi.fn(async (_fileId: string, _requireGroup: string) => 'removed' as const);
    const gcRes = await collectUnreferencedPins({
      db: env.DB,
      remover: { removeFile },
      groupId: 'grp',
      anchoredElsewhere: async () => new Set<string>(),
      now: NOW,
      limit: 50,
    });
    expect(gcRes.deleted).toBe(2);
    expect(removeFile).toHaveBeenCalledTimes(2);
    const deletedIds = removeFile.mock.calls.map(c => c[0]).sort();
    expect(deletedIds).toEqual(['file-108-orphan', 'file-185-orphan']);
  });
});
