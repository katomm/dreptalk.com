/// <reference types="@cloudflare/workers-types" />
import { env } from 'cloudflare:test';
import type { EventRef } from 'drep-groups';
import { describe, expect, it } from 'vitest';
import { epochStartUnix, resolveNetwork } from '../config/network.js';
import { type GroupSeed, seedGroup as seedGroupRow } from '../groups/__tests__/engineFixtures.js';
import { keyHex, txHex } from '../groups/__tests__/loadFixtures.js';
import { credBytes, hashBytes } from '../groups/codec.js';
import { drepIdForCredential, groupIdString } from '../groups/ids.js';
import { getVotesByGaId } from './drepVotes.js';
import { actionGroups, GROUP_VOTES_PAGE_SIZE, groupVotesPage } from './groupVotes.js';

const db = env.DB as D1Database;
const NET = 'mainnet';
/** The start of an epoch in unix seconds. */
const at = (epoch: number): number => epochStartUnix(epoch, resolveNetwork(NET));
const refOf = (n: number): EventRef => ({ txHash: txHex(n), index: 0 });
const idOf = (n: number): string => groupIdString(refOf(n));
const drepOf = (n: number): string => drepIdForCredential({ kind: 'key', hash: keyHex(n) });
const pos = (h: number | null): string => (h === null ? 'NULL, NULL, NULL, NULL, NULL' : `${h}, 0, 2, 0, X'${txHex(h)}'`);
const group = (n: number, o?: GroupSeed): Promise<void> => seedGroupRow(db, n, { members: 2, ...o });

/** The label tx at a height, where the events of that height get their time. */
async function tx(h: number, time: number | null): Promise<void> {
  await db
    .prepare('INSERT INTO drep_group_txs (tx_hash, block_height, block_hash, tx_index, marker, block_time) VALUES (?, ?, ?, 0, 0, ?)')
    .bind(hashBytes(txHex(h)), h, hashBytes(txHex(h)), time)
    .run();
}

/** A stay. The caches say open throughout, the reads must not trust them. */
async function member(g: number, join: number, m: number, joined: number, o: { mode?: string; approved?: number; closed?: number } = {}): Promise<void> {
  await db
    .prepare(
      `INSERT INTO drep_group_instances (join_tx, join_ix, group_tx, group_ix, cred, drep_id, mode, joined_h, joined_ti, joined_ph,
        joined_ix, joined_tx, approved_h, approved_ti, approved_ph, approved_ix, approved_tx, closed_h, closed_ti, closed_ph,
        closed_ix, closed_tx, close_reason, counted_as)
       VALUES (?, 0, ?, 0, ?, ?, ?, ${pos(joined)}, ${pos(o.approved ?? null)}, ${pos(o.closed ?? null)}, ?, 'open')`,
    )
    .bind(hashBytes(txHex(join)), hashBytes(txHex(g)), credBytes(`key:${keyHex(m)}`), drepOf(m), o.mode ?? 'open', o.closed ? 'left' : null)
    .run();
}

async function action(id: string, status: string, o: { ratified?: number; decided?: number; expiry?: number } = {}): Promise<void> {
  await db
    .prepare(
      `INSERT INTO governance_actions (id, type, title, status, ratified_epoch, decided_epoch, expiry_epoch, created_at, last_synced_at)
       VALUES (?, 'InfoAction', ?, ?, ?, ?, ?, 0, 0)`,
    )
    .bind(id, `Title ${id}`, status, o.ratified ?? null, o.decided ?? null, o.expiry ?? o.decided ?? 900)
    .run();
}

async function vote(id: string, m: number, v: string, time: number): Promise<void> {
  await db
    .prepare("INSERT INTO drep_votes (ga_id, voter_role, voter_id, vote, synced_at, block_time) VALUES (?, 'DRep', ?, ?, 0, ?)")
    .bind(id, drepOf(m), v, time)
    .run();
}

const page = (g: number, n = 1) => groupVotesPage(db, refOf(g), NET, n);
const short = async (g: number, n = 1) =>
  (await page(g, n)).rows.map((r) => [r.id, r.votes.map((v) => `${v.drepId === drepOf(1) ? 1 : v.drepId === drepOf(2) ? 2 : 3}:${v.vote ?? '-'}${v.late ? '!' : ''}`).join(' ')]);

describe('groupVotesPage', () => {
  it('counts the members at the end of voting, open actions first, dropped ones left out', async () => {
    await group(5001);
    await tx(5101, at(600) + 10);
    await tx(5102, at(602) + 10);
    await tx(5103, at(604) + 10);
    await member(5001, 5101, 1, 5101, { closed: 5103 });
    await member(5001, 5102, 2, 5102);
    await action('early', 'expired', { decided: 600 });
    await action('one', 'expired', { decided: 602 });
    await action('both', 'enacted', { ratified: 604, decided: 605 });
    await action('left', 'closed', { decided: 606 });
    await action('gone', 'dropped', { decided: 604 });
    await action('live', 'active');
    await vote('one', 1, 'No', at(599));
    await vote('one', 2, 'Yes', at(599));
    await vote('both', 1, 'Yes', at(603));
    await vote('both', 2, 'Yes', at(604) + 5);
    await vote('live', 1, 'Yes', at(606));
    expect(await short(5001)).toEqual([
      ['live', '2:-'],
      ['left', '2:-'],
      ['both', '1:Yes 2:Yes!'],
      ['one', '1:No'],
    ]);
    const { rows } = await page(5001);
    expect(rows[2]).toMatchObject({ open: false, epoch: 604, same: false, title: 'Title both', counts: { voted: 1, late: 1, members: 2 } });
  });

  it('never counts a pending request and starts a permissioned stay at the approval', async () => {
    await group(5001, { mode: 'permissioned' });
    await tx(5101, at(600) + 10);
    await tx(5102, at(602) + 10);
    await member(5001, 5101, 1, 5101, { mode: 'permissioned', approved: 5102 });
    await member(5001, 5104, 2, 5101, { mode: 'permissioned' });
    await action('before', 'expired', { decided: 602 });
    await action('after', 'expired', { decided: 603 });
    await action('live', 'active');
    expect(await short(5001)).toEqual([['live', '1:-'], ['after', '1:-']]);
  });

  it('ends a stay at the applied retirement while the caches still say open', async () => {
    await group(5001);
    await tx(5101, at(600) + 10);
    await member(5001, 5101, 1, 5101);
    const cred = credBytes(`key:${keyHex(1)}`);
    await db
      .prepare(
        `INSERT INTO drep_group_tracked (cred, seq, known, history_done, retiring, applied_h, applied_ti, applied_ph, applied_ix, applied_tx)
         VALUES (?, 1, 1, 1, 1, ${pos(5200)})`,
      )
      .bind(cred)
      .run();
    await db
      .prepare(
        `INSERT INTO drep_group_ledger (tx_hash, cert_index, cred, kind, block_height, block_hash, tx_index, block_time, witness_state)
         VALUES (?, 0, ?, 'unreg', 5150, ?, 0, ?, 'na')`,
      )
      .bind(hashBytes(txHex(5150)), cred, hashBytes(txHex(5150)), at(602) + 10)
      .run();
    await action('in', 'expired', { decided: 602 });
    await action('out', 'expired', { decided: 603 });
    await action('live', 'active');
    expect(await short(5001)).toEqual([['in', '1:-']]);
  });

  it('shows the history of a dissolved group on page one behind many later actions, and pages it', async () => {
    await group(5001, { status: 'dissolved', dissolvedAt: 5102 });
    await tx(5101, at(500) + 10);
    await tx(5102, at(530) + 10);
    await member(5001, 5101, 1, 5101);
    for (let e = 501; e <= 560; e++) await action(`e${e}`, 'expired', { decided: e });
    await action('live', 'active');
    const first = await page(5001);
    expect(first.rows).toHaveLength(GROUP_VOTES_PAGE_SIZE);
    expect(first.rows[0].id).toBe('e530');
    expect(first.totalPages).toBe(2);
    expect((await page(5001, 2)).rows.map((r) => r.id).at(-1)).toBe('e501');
    expect((await page(5001, 99)).page).toBe(2);
  });

  it('reads the votes of more members than one statement binds', async () => {
    await group(5001);
    await tx(5101, at(600));
    await action('live', 'active');
    for (let m = 1; m <= 90; m++) {
      await member(5001, 6000 + m, m, 5101);
      await vote('live', m, 'Yes', at(601));
    }
    expect((await page(5001)).rows[0].counts).toMatchObject({ yes: 90, members: 90, notVoted: 0 });
  });

  it('gives nothing for a group without a confirmed member and while the tables are missing', async () => {
    await group(5001);
    await action('live', 'active');
    expect((await page(5001)).rows).toEqual([]);
    await db.prepare('ALTER TABLE drep_group_instances RENAME TO drep_group_instances_off').run();
    await vote('live', 1, 'Yes', 1);
    expect((await page(5001)).rows).toEqual([]);
    expect(await actionGroups(db, { id: 'live', status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: null }, await getVotesByGaId(db, 'live'), NET)).toEqual([]);
    await db.prepare('ALTER TABLE drep_group_instances_off RENAME TO drep_group_instances').run();
  });
});

describe('actionGroups', () => {
  const live = { id: 'live', status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: null };
  const read = async (a = live) => actionGroups(db, a, await getVotesByGaId(db, a.id), NET);

  it('lists groups with two members and a vote, most voting members first', async () => {
    await action('live', 'active');
    await tx(5101, at(600));
    await group(5001, { power: '900' });
    await group(5002, { power: '100' });
    await group(5003);
    await group(5004);
    await member(5001, 6001, 1, 5101);
    await member(5001, 6002, 3, 5101);
    await member(5002, 6003, 1, 5101);
    await member(5002, 6004, 2, 5101);
    await member(5003, 6005, 1, 5101); // one member only
    await member(5004, 6006, 3, 5101); // nobody voted
    await member(5004, 6007, 4, 5101);
    await vote('live', 1, 'No', at(601));
    await vote('live', 2, 'No', at(601));
    await db.prepare("INSERT INTO drep_group_profiles (group_tx, group_ix, status, name) VALUES (?, 0, 'ok', 'Council')").bind(hashBytes(txHex(5002))).run();
    const groups = await read();
    expect(groups.map((g) => [g.groupId, g.counts.voted, g.counts.members])).toEqual([[idOf(5002), 2, 2], [idOf(5001), 1, 2]]);
    expect(groups[0].name).toBe('Council');
  });

  it('marks late votes from all voters and gives no groups for a dropped action', async () => {
    const a = { id: 'rat', status: 'ratified', ratifiedEpoch: 605, decidedEpoch: 605, expiryEpoch: 606 };
    await action('rat', 'ratified', { ratified: 605, decided: 605 });
    await tx(5101, at(600));
    await group(5001);
    await member(5001, 6001, 1, 5101);
    await member(5001, 6002, 2, 5101);
    await vote('rat', 1, 'Yes', at(604));
    await vote('rat', 2, 'Yes', at(605));
    expect((await read(a))[0].counts).toMatchObject({ yes: 1, late: 1, voted: 1, members: 2 });
    expect(await read({ ...a, status: 'dropped' })).toEqual([]);
  });

  it('leaves out a group that is not listed', async () => {
    await action('live', 'active');
    await tx(5101, at(600));
    await group(5001);
    await member(5001, 6001, 1, 5101);
    await member(5001, 6002, 2, 5101);
    await vote('live', 1, 'Yes', at(601));
    await db.prepare('UPDATE drep_groups SET counted_members = 0').run();
    expect(await read()).toEqual([]);
  });
});
