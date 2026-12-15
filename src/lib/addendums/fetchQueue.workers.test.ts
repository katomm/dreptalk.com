import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { putGovActionMetadata } from '../db/govActionMetadata.js';
import { ADDENDUM_ANCHORS_PER_ADDENDUM_MAX, ADDENDUM_UNVERIFIED_PER_ACTION_MAX } from './constants.js';
import { getAddendumsForAction, getAnchorUrisWithStatusForAction, getPendingFetchAddendums } from './db.js';

const NOW = 1_750_000_000;
const GA_A = `${'a1'.repeat(32)}#0`;
const GA_B = `${'b1'.repeat(32)}#0`;

let seq = 0;
function hash(): string {
  seq++;
  return seq.toString(16).padStart(64, '0');
}

async function addRow(
  gaId: string,
  opts: { slot: number; fetchStatus?: string; attempts?: number; updatedAt?: number; verification?: string; dataHash?: string },
): Promise<string> {
  const dataHash = opts.dataHash ?? hash();
  await env.DB.prepare(
    `INSERT INTO ga_addendums
       (ga_id, data_hash, first_tx_hash, first_uri, first_block_height, first_abs_slot, first_tx_index,
        first_block_time, fetch_status, fetch_attempts, verification_status, updated_at)
     VALUES (?, ?, ?, 'ipfs://x', 1, ?, 0, ?, ?, ?, ?, ?)`,
  )
    .bind(
      gaId,
      dataHash,
      hash(),
      opts.slot,
      NOW - 1000,
      opts.fetchStatus ?? 'pending',
      opts.attempts ?? 0,
      opts.verification ?? 'pending',
      opts.updatedAt ?? NOW,
    )
    .run();
  return dataHash;
}

const pending = async (limit: number, now = NOW) =>
  (await getPendingFetchAddendums(env.DB, { maxAttempts: 10, limit, now })).map((r) => r.dataHash);

describe('addendum fetch queue (Workers D1)', () => {
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM ga_addendums').run();
    await env.DB.prepare('DELETE FROM gov_action_metadata').run();
  });

  it('serves actions round robin so a flood on one action cannot starve another', async () => {
    const flood = [];
    for (let i = 0; i < 5; i++) flood.push(await addRow(GA_A, { slot: 100 + i }));
    const other = await addRow(GA_B, { slot: 900 });
    expect(await pending(2)).toEqual([flood[0], other]);
  });

  it('waits out an exponential backoff before retrying a failed fetch', async () => {
    const failed = await addRow(GA_A, { slot: 100, fetchStatus: 'fetch-failed', attempts: 1, updatedAt: NOW - 100 });
    expect(await pending(10)).toEqual([]);
    // 300 * 2^1 = 600 seconds after the failure it is due again.
    expect(await pending(10, NOW + 500)).toEqual([failed]);
  });

  it('fetches documents DRepTalk hosts itself first', async () => {
    const remote = await addRow(GA_A, { slot: 100 });
    const hosted = await addRow(GA_B, { slot: 900 });
    await putGovActionMetadata(env.DB, { hash: hosted, cid: 'cid-hosted', body: '{}', createdAt: NOW, kind: 'cip185' });
    expect(await pending(2)).toEqual([hosted, remote]);
  });

  it('puts actions that already hold the maximum of unverified addendums last', async () => {
    for (let i = 0; i < ADDENDUM_UNVERIFIED_PER_ACTION_MAX; i++) {
      await addRow(GA_A, { slot: i, fetchStatus: 'ok', verification: 'unverified' });
    }
    const saturated = await addRow(GA_A, { slot: 500 });
    const fresh = await addRow(GA_B, { slot: 900 });
    expect(await pending(2)).toEqual([fresh, saturated]);
  });

  it('reads every verified addendum but caps the unverified ones per action', async () => {
    const verified = await addRow(GA_A, { slot: 10_000, fetchStatus: 'ok', verification: 'author-complete' });
    for (let i = 0; i < ADDENDUM_UNVERIFIED_PER_ACTION_MAX + 5; i++) {
      await addRow(GA_A, { slot: i, fetchStatus: 'ok', verification: 'unverified' });
    }
    const rows = await getAddendumsForAction(env.DB, GA_A);
    expect(rows).toHaveLength(ADDENDUM_UNVERIFIED_PER_ACTION_MAX + 1);
    expect(rows.map((r) => r.dataHash)).toContain(verified);
    expect(rows.filter((r) => r.verificationStatus === 'unverified')).toHaveLength(ADDENDUM_UNVERIFIED_PER_ACTION_MAX);
  });
});

describe('addendum anchor reads (Workers D1)', () => {
  it('returns at most a capped number of anchors per document', async () => {
    await env.DB.prepare('DELETE FROM ga_addendums').run();
    await env.DB.prepare('DELETE FROM ga_addendum_anchors').run();
    const dataHash = await addRow(GA_A, { slot: 1, fetchStatus: 'ok', verification: 'unverified' });
    for (let i = 0; i < ADDENDUM_ANCHORS_PER_ADDENDUM_MAX + 3; i++) {
      await env.DB.prepare(
        `INSERT INTO ga_addendum_anchors
           (tx_hash, ga_id, data_hash, uri, block_height, block_hash, abs_slot, tx_index, block_time, discovered_at)
         VALUES (?, ?, ?, 'ipfs://x', 1, ?, ?, 0, ?, ?)`,
      )
        .bind(hash(), GA_A, dataHash, hash(), i, NOW, NOW)
        .run();
    }
    const byHash = await getAnchorUrisWithStatusForAction(env.DB, GA_A);
    expect(byHash.get(dataHash)).toHaveLength(ADDENDUM_ANCHORS_PER_ADDENDUM_MAX);
  });
});
