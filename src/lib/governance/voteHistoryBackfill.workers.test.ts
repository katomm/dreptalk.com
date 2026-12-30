import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { backfillVoteHistorySweep, supersededFromVoteList } from './voteHistoryBackfill.js';
import type { ActionVoteListRow } from '../koios/client.js';
import { recordLocalVote, upsertVotes, type VoteInput } from '../db/drepVotes.js';

async function seedAction(
  id: string,
  over: { status?: string; sweptAt?: number | null; votesSyncedAt?: number | null; submittedEpoch?: number } = {},
) {
  await env.DB.prepare(
    `INSERT INTO governance_actions
       (id, proposal_id, type, title, status, decided_epoch, topic_id, created_at, last_synced_at,
        vote_history_swept_at, votes_synced_at, submitted_epoch)
     VALUES (?, ?, 'InfoAction', ?, ?, 500, NULL, 0, 0, ?, ?, ?)`,
  )
    .bind(
      id, proposalIdOf(id), `Action ${id}`, over.status ?? 'enacted',
      over.sweptAt ?? null, over.votesSyncedAt ?? null, over.submittedEpoch ?? null,
    )
    .run();
}

/** The bech32 id Koios knows the action by, never the stored `txhash#index` id. */
const proposalIdOf = (id: string) => `gov_action1${id}`;

/** A Koios that answers like the real one: an id it does not know yields an empty list. */
function koiosWith(feeds: Record<string, ActionVoteListRow[]>) {
  const calls: string[] = [];
  return {
    calls,
    actionVoteList: async (proposalId: string) => {
      calls.push(proposalId);
      const id = Object.keys(feeds).find((k) => proposalIdOf(k) === proposalId);
      return id ? feeds[id] : [];
    },
  };
}

const vote = (over: Partial<VoteInput> = {}): VoteInput => ({
  voterRole: 'DRep', voterId: 'drepA', voterHex: null, vote: 'Yes', blockTime: 1000, ...over,
});

async function sweptAt(id: string) {
  const row = await env.DB.prepare('SELECT vote_history_swept_at AS at FROM governance_actions WHERE id = ?')
    .bind(id).first<{ at: number | null }>();
  return row?.at;
}

function feedRow(over: Partial<ActionVoteListRow>): ActionVoteListRow {
  return { voter_id: 'drepA', voter_role: 'DRep', vote: 'Yes', block_time: 1000, meta_url: null, meta_hash: null, ...over };
}

async function historyRows(gaId: string) {
  return (
    await env.DB.prepare(
      'SELECT voter_id, voter_role, vote, block_time, superseded_at FROM drep_vote_history WHERE ga_id = ? ORDER BY voter_id, block_time',
    ).bind(gaId).all<{ voter_id: string; voter_role: string; vote: string; block_time: number; superseded_at: number }>()
  ).results ?? [];
}

describe('supersededFromVoteList', () => {
  it('keeps all but the newest vote per voter, chained by the successor time', () => {
    const rows = supersededFromVoteList([
      feedRow({ block_time: 1000, vote: 'No' }),
      feedRow({ block_time: 2000, vote: 'Abstain' }),
      feedRow({ block_time: 3000, vote: 'Yes' }),
      feedRow({ voter_id: 'drepB', block_time: 1500, vote: 'Yes' }),
    ]);
    expect(rows).toEqual([
      { voterId: 'drepA', voterRole: 'DRep', vote: 'No', metaUrl: null, metaHash: null, blockTime: 1000, supersededAt: 2000 },
      { voterId: 'drepA', voterRole: 'DRep', vote: 'Abstain', metaUrl: null, metaHash: null, blockTime: 2000, supersededAt: 3000 },
    ]);
  });

  it('treats the same voter id in different roles as separate chains', () => {
    const rows = supersededFromVoteList([
      feedRow({ voter_role: 'DRep', block_time: 1000 }),
      feedRow({ voter_role: 'SPO', block_time: 2000 }),
    ]);
    expect(rows).toEqual([]);
  });
});

describe('backfillVoteHistorySweep', () => {
  it('sweeps queued actions, inserts superseded rows, and is a no-op when done', async () => {
    await seedAction('gaS1');
    await seedAction('gaS2');
    const koios = koiosWith({
      gaS1: [feedRow({ block_time: 1000, vote: 'No' }), feedRow({ block_time: 2000, vote: 'Yes' })],
      gaS2: [feedRow({ voter_id: 'drepB', block_time: 500, vote: 'Yes' })],
    });

    const r = await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 });
    expect(r).toMatchObject({ pending: 2, swept: 2, inserted: 1, failed: 0 });

    expect(await historyRows('gaS1')).toEqual([
      { voter_id: 'drepA', voter_role: 'DRep', vote: 'No', block_time: 1000, superseded_at: 2000 },
    ]);
    // A single (current) vote yields no history.
    expect(await historyRows('gaS2')).toEqual([]);

    const r2 = await backfillVoteHistorySweep({ koios, db: env.DB, now: 222 });
    expect(r2).toEqual({ pending: 0, swept: 0, inserted: 0, failed: 0 });
  });

  it('never duplicates rows the live tracking already archived', async () => {
    await seedAction('gaDup');
    await env.DB.prepare(
      `INSERT INTO drep_vote_history (ga_id, voter_id, voter_role, vote, meta_url, meta_hash, block_time, body_html, superseded_at)
       VALUES ('gaDup', 'drepA', 'DRep', 'No', NULL, NULL, 1000, '<p>kept</p>', 999)`,
    ).run();
    const koios = {
      actionVoteList: async () => [feedRow({ block_time: 1000, vote: 'No' }), feedRow({ block_time: 2000, vote: 'Yes' })],
    };

    const r = await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 });
    expect(r.inserted).toBe(0);
    // The live-tracked row keeps its body and superseded_at.
    const rows = (
      await env.DB.prepare('SELECT body_html, superseded_at FROM drep_vote_history WHERE ga_id = ?')
        .bind('gaDup').all<{ body_html: string | null; superseded_at: number }>()
    ).results;
    expect(rows).toEqual([{ body_html: '<p>kept</p>', superseded_at: 999 }]);
  });

  it('isolates a failing action and leaves it queued', async () => {
    await seedAction('gaBad');
    await seedAction('gaGood');
    const koios = {
      actionVoteList: async (id: string) => {
        if (id === proposalIdOf('gaBad')) throw new Error('koios down');
        return [feedRow({ block_time: 1000, vote: 'No' }), feedRow({ block_time: 2000, vote: 'Yes' })];
      },
    };

    const r = await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 });
    expect(r).toMatchObject({ pending: 2, swept: 1, inserted: 1, failed: 1 });

    const bad = await env.DB.prepare('SELECT vote_history_swept_at FROM governance_actions WHERE id = ?')
      .bind('gaBad').first<{ vote_history_swept_at: number | null }>();
    expect(bad?.vote_history_swept_at).toBeNull();
  });

  it('respects the per-run action cap', async () => {
    await seedAction('gaC1');
    await seedAction('gaC2');
    await seedAction('gaC3');
    const koios = { actionVoteList: async () => [] };

    const r = await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 }, { actionsPerRun: 2 });
    expect(r).toMatchObject({ pending: 3, swept: 2 });
  });

  it('fails an action whose list comes back empty although it has synced votes', async () => {
    await seedAction('gaEmpty');
    await upsertVotes(env.DB, 'gaEmpty', [vote()], 1);

    const r = await backfillVoteHistorySweep({ koios: koiosWith({}), db: env.DB, now: 111 });
    expect(r).toMatchObject({ swept: 0, failed: 1 });
    expect(await sweptAt('gaEmpty')).toBeNull();
  });

  it('recovers the vote a re-vote cast on the site replaced', async () => {
    await seedAction('gaLocal', { status: 'active', sweptAt: 50, votesSyncedAt: 100 });
    await upsertVotes(env.DB, 'gaLocal', [vote({ vote: 'No', blockTime: 1000 })], 1);
    await recordLocalVote(env.DB, {
      gaId: 'gaLocal', drepId: 'drepA', voterHex: null, vote: 'Yes', metaUrl: null, txHash: 'tx', now: 2,
    });
    await upsertVotes(env.DB, 'gaLocal', [vote({ vote: 'Yes', blockTime: 2000 })], 3);
    expect(await historyRows('gaLocal')).toEqual([]);

    const koios = koiosWith({
      gaLocal: [feedRow({ block_time: 1000, vote: 'No' }), feedRow({ block_time: 2000, vote: 'Yes' })],
    });
    await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 });
    expect(await historyRows('gaLocal')).toEqual([
      { voter_id: 'drepA', voter_role: 'DRep', vote: 'No', block_time: 1000, superseded_at: 2000 },
    ]);
  });

  it('sweeps an action again after a later vote sync, and only then', async () => {
    await seedAction('gaLater', { sweptAt: 100, votesSyncedAt: 200 });
    await seedAction('gaDone', { sweptAt: 200, votesSyncedAt: 100 });
    // Decided, its final vote pull still outstanding: wait for that pull.
    await seedAction('gaWaiting', { sweptAt: 100, votesSyncedAt: null });
    const koios = koiosWith({});

    expect(await backfillVoteHistorySweep({ koios, db: env.DB, now: 300 })).toMatchObject({ pending: 1, swept: 1 });
    expect(koios.calls).toEqual([proposalIdOf('gaLater')]);
    expect(await sweptAt('gaLater')).toBe(300);
    expect(await backfillVoteHistorySweep({ koios, db: env.DB, now: 400 })).toMatchObject({ pending: 0, swept: 0 });
  });

  it('takes never swept actions first, then the longest waiting, newest action first on a tie', async () => {
    await seedAction('gaO1', { sweptAt: 50, votesSyncedAt: 200, submittedEpoch: 9 });
    await seedAction('gaO2', { sweptAt: 0, votesSyncedAt: 200, submittedEpoch: 5 });
    await seedAction('gaO3', { sweptAt: 0, votesSyncedAt: 200, submittedEpoch: 7 });
    await seedAction('gaO4', { submittedEpoch: 1 });
    const koios = koiosWith({});

    await backfillVoteHistorySweep({ koios, db: env.DB, now: 300 });
    expect(koios.calls).toEqual(['gaO4', 'gaO3', 'gaO2', 'gaO1'].map(proposalIdOf));
  });

  it('leaves the stored current vote to the live archiver, which keeps its rationale body', async () => {
    await seedAction('gaRace', { status: 'active' });
    await upsertVotes(env.DB, 'gaRace', [vote({ vote: 'No', blockTime: 1000, metaUrl: 'ipfs://old' })], 1);
    await env.DB.prepare(
      `INSERT INTO action_rationale (ga_id, voter_id, body_html, source, anchor_url, status, attempts, created_at, fetched_at)
       VALUES ('gaRace', 'drepA', '<p>old</p>', 'onchain', 'ipfs://old', 'ok', 1, 0, 0)`,
    ).run();
    // The re-vote is on chain, the vote sync has not stored it yet.
    const koios = koiosWith({
      gaRace: [feedRow({ block_time: 1000, vote: 'No', meta_url: 'ipfs://old' }), feedRow({ block_time: 2000, vote: 'Yes' })],
    });
    await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 });
    expect(await historyRows('gaRace')).toEqual([]);

    await upsertVotes(env.DB, 'gaRace', [vote({ vote: 'Yes', blockTime: 2000 })], 3);
    const row = await env.DB.prepare(`SELECT body_html FROM drep_vote_history WHERE ga_id = 'gaRace'`)
      .first<{ body_html: string | null }>();
    expect(row?.body_html).toBe('<p>old</p>');
  });

  it('leaves the vote numbers of closed epochs untouched', async () => {
    await env.DB.prepare(
      `INSERT INTO governance_epoch_stats
         (epoch, total_drep_power, powered_drep_count, recently_voting_drep_count, gini, top10_share_pct,
          min_coalition_50, min_coalition_67, votes_cast, vote_data_complete, computed_at)
       VALUES (600, '1', 1, 7, 0, 0, 1, 1, 42, 1, 5)`,
    ).run();
    await seedAction('gaFrozen', { sweptAt: 0, votesSyncedAt: 10 });
    const koios = koiosWith({ gaFrozen: [feedRow({ block_time: 1000 }), feedRow({ block_time: 2000 })] });
    expect((await backfillVoteHistorySweep({ koios, db: env.DB, now: 111 })).inserted).toBe(1);

    const row = await env.DB.prepare(
      'SELECT votes_cast, recently_voting_drep_count, vote_data_complete, computed_at FROM governance_epoch_stats WHERE epoch = 600',
    ).first();
    expect(row).toEqual({ votes_cast: 42, recently_voting_drep_count: 7, vote_data_complete: 1, computed_at: 5 });
  });
});
