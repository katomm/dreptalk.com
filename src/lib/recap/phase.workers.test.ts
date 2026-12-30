import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { epochFromUnix, epochStartMs, resolveNetwork } from '../config/network.js';
import { getRecap, getRecapMeta } from '../db/recap.js';
import { loadRecapInput, recapYearEpochs } from '../db/recapInputs.js';
import { drepPhases, initialDrepSyncState, type DrepSyncContext } from '../sync/phases/dreps.js';
import type { SyncPhaseOutcome } from '../db/syncRuns.js';
import {
  FINALIZE_BACKSTOP_MS,
  RECAP_SOURCE_PHASES,
  earlierPhasesReady,
  recapSourcesReady,
  runRecapSyncPhase,
} from './phase.js';
import { FINALIZE_AT_MS, RECAP_YEAR, YEAR_END_MS, YEAR_START_MS } from './year.js';

const cfg = resolveNetwork('mainnet');
const DAY_MS = 86_400_000;
const sec = (ms: number) => Math.floor(ms / 1000);
// A mid-year run, the cron before the snapshot can finalize.
const MID_YEAR = YEAR_START_MS + 200 * DAY_MS;
const epochOf = (ms: number) => epochFromUnix(sec(ms), cfg);

async function seedAction(
  id: string,
  opts: Partial<{
    type: string;
    status: string;
    decidedEpoch: number | null;
    submittedAt: number | null;
    payload: string | null;
  }> = {},
) {
  await env.DB.prepare(
    `INSERT INTO governance_actions (id, type, title, status, decided_epoch, submitted_at, onchain_payload, topic_id, created_at, last_synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 0)`,
  )
    .bind(
      id,
      opts.type ?? 'InfoAction',
      `Title ${id}`,
      opts.status ?? 'active',
      opts.decidedEpoch ?? null,
      opts.submittedAt ?? null,
      opts.payload ?? null,
    )
    .run();
}

async function seedDrep(drepId: string, registeredEpoch: number | null = epochOf(YEAR_START_MS) - 50) {
  await env.DB.prepare(
    `INSERT INTO dreps (drep_id, status, active, registered_epoch, name, last_synced_at, created_at)
     VALUES (?, 'registered', 1, ?, ?, 0, 0)`,
  )
    .bind(drepId, registeredEpoch, `Name ${drepId}`)
    .run();
}

async function seedVote(
  gaId: string,
  voterId: string,
  vote: string,
  blockTimeMs: number,
  opts: Partial<{ metaUrl: string | null; localStatus: string | null; role: string }> = {},
) {
  await env.DB.prepare(
    `INSERT INTO drep_votes (ga_id, voter_role, voter_id, vote, meta_url, block_time, synced_at, local_status)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
  )
    .bind(gaId, opts.role ?? 'DRep', voterId, vote, opts.metaUrl ?? null, sec(blockTimeMs), opts.localStatus ?? null)
    .run();
}

async function seedHistory(gaId: string, voterId: string, vote: string, blockTimeMs: number, metaUrl: string | null = null) {
  await env.DB.prepare(
    `INSERT INTO drep_vote_history (ga_id, voter_id, voter_role, vote, meta_url, block_time, superseded_at)
     VALUES (?, ?, 'DRep', ?, ?, ?, 0)`,
  )
    .bind(gaId, voterId, vote, metaUrl, sec(blockTimeMs))
    .run();
}

/** n open actions, each with one confirmed vote of `drepId` at `atMs + i hours`. */
async function seedYearVotes(drepId: string, n: number, atMs: number, prefix = drepId) {
  for (let i = 0; i < n; i++) {
    await seedAction(`${prefix}_ga${i}`);
    await seedVote(`${prefix}_ga${i}`, drepId, 'Yes', atMs + i * 3_600_000);
  }
}

async function seedRun(kind: string, startedAt: number, status: string, phases: SyncPhaseOutcome[] | null) {
  await env.DB.prepare(
    `INSERT INTO sync_runs (kind, started_at, finished_at, status, phases) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(kind, startedAt, startedAt + 60_000, status, phases ? JSON.stringify(phases) : null)
    .run();
}

const okPhase = (phase: string): SyncPhaseOutcome => ({ phase, ok: true, ms: 1, items: 0, failed: 0 });
const failedPhase = (phase: string): SyncPhaseOutcome => ({ phase, ok: false, ms: 1, items: 0, failed: 0, error: 'x' });
/** A phase that finished but reported failed items, recorded as ok by the run recorder. */
const partialPhase = (phase: string): SyncPhaseOutcome => ({ phase, ok: true, ms: 1, items: 3, failed: 2 });

async function markFinalized(at: number) {
  await env.DB.prepare('INSERT INTO drep_recap_meta (year, computed_at, finalized_at) VALUES (?, ?, ?)')
    .bind(RECAP_YEAR, at, at)
    .run();
}

const votesSources = () => RECAP_SOURCE_PHASES.votes.map(okPhase);
const drepsSources = () => RECAP_SOURCE_PHASES.dreps.map(okPhase);

describe('runRecapSyncPhase with fixed readiness', () => {
  const quiet = { log: () => {}, warn: () => {} };
  // Clean source runs at the finalize instant, so from then on readiness only
  // depends on the outcomes of the current run.
  beforeEach(async () => {
    await seedRun('votes', FINALIZE_AT_MS, 'ok', votesSources());
    await seedRun('dreps', FINALIZE_AT_MS, 'ok', drepsSources());
  });
  const runWithReadiness = (now: number, sourcesReady: boolean) =>
    runRecapSyncPhase(env.DB, cfg, now, sourcesReady ? drepsSources() : [], quiet);

  it('writes a payload for a DRep with 10 confirmed 2026 votes', async () => {
    await seedDrep('drep_ten');
    await seedYearVotes('drep_ten', 10, YEAR_START_MS + 10 * DAY_MS);
    await seedDrep('drep_nine');
    await seedYearVotes('drep_nine', 9, YEAR_START_MS + 10 * DAY_MS);

    const r = await runWithReadiness(MID_YEAR, true);
    expect(r).toEqual({ written: 1, finalized: false, skipped: false });
    const payload = await getRecap(env.DB, RECAP_YEAR, 'drep_ten');
    expect(payload?.votes).toEqual({ total: 10, yes: 10, no: 0, abstain: 0 });
    expect(payload?.asOf).toBe(MID_YEAR);
    expect(await getRecap(env.DB, RECAP_YEAR, 'drep_nine')).toBeNull();
    expect(await getRecapMeta(env.DB, RECAP_YEAR)).toEqual({ computedAt: MID_YEAR, finalizedAt: null });
  });

  it('skips everything after finalized_at is set', async () => {
    await seedDrep('drep_a');
    await seedYearVotes('drep_a', 10, YEAR_START_MS + DAY_MS);
    const first = await runWithReadiness(FINALIZE_AT_MS, true);
    expect(first).toEqual({ written: 1, finalized: true, skipped: false });

    await seedDrep('drep_b');
    await seedYearVotes('drep_b', 10, YEAR_START_MS + DAY_MS);
    const later = FINALIZE_AT_MS + DAY_MS;
    const second = await runWithReadiness(later, true);
    expect(second).toEqual({ written: 0, finalized: false, skipped: true });
    expect(await getRecap(env.DB, RECAP_YEAR, 'drep_b')).toBeNull();
    expect(await getRecapMeta(env.DB, RECAP_YEAR)).toEqual({ computedAt: FINALIZE_AT_MS, finalizedAt: FINALIZE_AT_MS });
  });

  it('finalizes on a run at 2027-01-03 and includes a 2026-12-31T23:59Z vote seeded just before', async () => {
    await seedDrep('drep_nye');
    await seedYearVotes('drep_nye', 9, YEAR_START_MS + 30 * DAY_MS);
    const mid = await runWithReadiness(MID_YEAR, true);
    expect(mid.written).toBe(0);

    // Cast on New Year's Eve, synced on 2 January.
    await seedAction('ga_nye');
    await seedVote('ga_nye', 'drep_nye', 'No', YEAR_END_MS - 60_000);

    const r = await runWithReadiness(FINALIZE_AT_MS, true);
    expect(r).toEqual({ written: 1, finalized: true, skipped: false });
    expect((await getRecap(env.DB, RECAP_YEAR, 'drep_nye'))?.votes).toEqual({ total: 10, yes: 9, no: 1, abstain: 0 });
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBe(FINALIZE_AT_MS);
  });

  it('does not finalize when sources are not ready and finalizes on the next ready run', async () => {
    await seedDrep('drep_wait');
    await seedYearVotes('drep_wait', 10, YEAR_START_MS + DAY_MS);

    const notReady = await runWithReadiness(FINALIZE_AT_MS, false);
    expect(notReady).toEqual({ written: 1, finalized: false, skipped: false });
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBeNull();

    const next = FINALIZE_AT_MS + 6 * 3_600_000;
    const ready = await runWithReadiness(next, true);
    expect(ready).toEqual({ written: 1, finalized: true, skipped: false });
    expect(await getRecapMeta(env.DB, RECAP_YEAR)).toEqual({ computedAt: next, finalizedAt: next });
  });

  it('never finalizes an empty cohort', async () => {
    const r = await runWithReadiness(FINALIZE_AT_MS, true);
    expect(r).toEqual({ written: 0, finalized: false, skipped: false });
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBeNull();
  });

  it('never finalizes before the finalize instant even when sources are ready', async () => {
    await seedDrep('drep_early');
    await seedYearVotes('drep_early', 10, YEAR_START_MS + DAY_MS);
    const r = await runWithReadiness(FINALIZE_AT_MS - 1, true);
    expect(r.finalized).toBe(false);
  });
});

describe('loadRecapInput', () => {
  it('loads Dec 2025 votes on an action decided in 2026', async () => {
    await seedDrep('drep_dec');
    await seedAction('ga_dec', { status: 'enacted', decidedEpoch: epochOf(YEAR_START_MS + 40 * DAY_MS) });
    await seedVote('ga_dec', 'drep_dec', 'Yes', YEAR_START_MS - 5 * DAY_MS);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.qualifyingActions).toEqual([{ id: 'ga_dec', decidedEpoch: epochOf(YEAR_START_MS + 40 * DAY_MS) }]);
    expect(input.votes.map((v) => [v.gaId, v.voterId, v.blockTimeMs])).toEqual([
      ['ga_dec', 'drep_dec', sec(YEAR_START_MS - 5 * DAY_MS) * 1000],
    ]);
    expect(input.actions.map((a) => a.id)).toEqual(['ga_dec']);
  });

  it('ignores a vote cast in 2027', async () => {
    await seedDrep('drep_late');
    await seedAction('ga_2027');
    await seedVote('ga_2027', 'drep_late', 'Yes', YEAR_END_MS + DAY_MS);
    // Cast in 2026, changed in January 2027: the 2026 Yes stays the vote.
    await seedAction('ga_changed');
    await seedHistory('ga_changed', 'drep_late', 'Yes', YEAR_END_MS - DAY_MS);
    await seedVote('ga_changed', 'drep_late', 'No', YEAR_END_MS + DAY_MS);

    const input = await loadRecapInput(env.DB, cfg, FINALIZE_AT_MS);
    expect(input.votes.map((v) => [v.gaId, v.vote])).toEqual([['ga_changed', 'Yes']]);
    expect(input.actions.map((a) => a.id)).toEqual(['ga_changed']);
  });

  it('excludes failed local votes', async () => {
    await seedDrep('drep_local');
    await seedAction('ga_failed');
    await seedVote('ga_failed', 'drep_local', 'Yes', YEAR_START_MS + DAY_MS, { localStatus: 'failed' });
    // A confirmed vote of another DRep keeps the action itself in the load.
    await seedVote('ga_failed', 'drep_other', 'No', YEAR_START_MS + 2 * DAY_MS);
    await seedAction('ga_pending');
    await seedVote('ga_pending', 'drep_local', 'Yes', YEAR_START_MS + DAY_MS, { localStatus: 'pending' });
    await seedAction('ga_ok');
    await seedVote('ga_ok', 'drep_local', 'Yes', YEAR_START_MS + DAY_MS);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.votes.map((v) => [v.gaId, v.voterId])).toEqual([
      ['ga_ok', 'drep_local'],
      ['ga_failed', 'drep_other'],
    ]);
  });

  it('loads DRep votes only, with the rationale flag per cast', async () => {
    await seedAction('ga_roles');
    await seedVote('ga_roles', 'pool1', 'Yes', YEAR_START_MS + DAY_MS, { role: 'SPO' });
    await seedVote('ga_roles', 'drep_r', 'yes', YEAR_START_MS + DAY_MS, { metaUrl: 'ipfs://r' });
    await seedVote('ga_roles', 'drep_empty', 'abstain', YEAR_START_MS + DAY_MS, { metaUrl: '' });

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.votes.map((v) => [v.voterId, v.vote, v.hasRationale])).toEqual([
      ['drep_empty', 'Abstain', false],
      ['drep_r', 'Yes', true],
    ]);
  });

  it('orders casts by time, history before the current row at equal times', async () => {
    const t = YEAR_START_MS + 3 * DAY_MS;
    await seedAction('ga_tie');
    await seedVote('ga_tie', 'drep_t', 'No', t);
    await seedHistory('ga_tie', 'drep_t', 'Yes', t);
    await seedHistory('ga_tie', 'drep_t', 'Abstain', t - DAY_MS);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.votes.map((v) => v.vote)).toEqual(['Abstain', 'Yes', 'No']);
  });

  it('keeps qualifying actions to concluded, not dropped, DRep-voted actions decided in the year', async () => {
    const decided = epochOf(YEAR_START_MS + 60 * DAY_MS);
    await seedAction('ga_q', { status: 'ratified', decidedEpoch: decided });
    await seedVote('ga_q', 'drep_q', 'Yes', YEAR_START_MS + 50 * DAY_MS);
    await seedAction('ga_dropped', { status: 'dropped', decidedEpoch: decided });
    await seedVote('ga_dropped', 'drep_q', 'Yes', YEAR_START_MS + 50 * DAY_MS);
    await seedAction('ga_spo', { status: 'expired', decidedEpoch: decided });
    await seedVote('ga_spo', 'pool1', 'No', YEAR_START_MS + 50 * DAY_MS, { role: 'SPO' });
    await seedAction('ga_failed_only', { status: 'expired', decidedEpoch: decided });
    await seedVote('ga_failed_only', 'drep_q', 'No', YEAR_START_MS + 50 * DAY_MS, { localStatus: 'failed' });
    await seedAction('ga_2025', { status: 'enacted', decidedEpoch: epochOf(YEAR_START_MS - 30 * DAY_MS) });
    await seedVote('ga_2025', 'drep_q', 'Yes', YEAR_START_MS - 40 * DAY_MS);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.qualifyingActions).toEqual([{ id: 'ga_q', decidedEpoch: decided }]);
    // The 2025 action has no 2026 cast and is not decided in 2026, so it is not loaded.
    expect(input.actions.map((a) => a.id).sort()).toEqual(['ga_dropped', 'ga_q']);
  });

  it('derives the year epochs from the network timing', async () => {
    const { start, end } = recapYearEpochs(cfg, FINALIZE_AT_MS);
    expect(epochStartMs(start, cfg)).toBeGreaterThanOrEqual(YEAR_START_MS);
    expect(epochStartMs(start - 1, cfg)).toBeLessThan(YEAR_START_MS);
    expect(end).toBe(epochOf(YEAR_END_MS - 1));
    expect(recapYearEpochs(cfg, MID_YEAR).end).toBe(epochOf(MID_YEAR));
    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.yearEpochs).toEqual(recapYearEpochs(cfg, MID_YEAR));
    expect(input.epochStartMs(start)).toBe(epochStartMs(start, cfg));
  });

  it('reads the withdrawal amount, action fields, power rows, rationale words and badges', async () => {
    await seedDrep('drep_x');
    const payload = JSON.stringify({
      tag: 'TreasuryWithdrawals',
      contents: [[[{ credential: { keyHash: 'a'.repeat(56) }, network: 'Mainnet' }, 5_000_000], [{ credential: { keyHash: 'b'.repeat(56) }, network: 'Mainnet' }, 7_000_000]], null],
    });
    await seedAction('ga_tw', { type: 'TreasuryWithdrawals', status: 'enacted', submittedAt: YEAR_START_MS, payload });
    await seedVote('ga_tw', 'drep_x', 'No', YEAR_START_MS + DAY_MS);
    await seedAction('ga_tw_bad', { type: 'TreasuryWithdrawals', payload: 'not json' });
    await seedVote('ga_tw_bad', 'drep_x', 'No', YEAR_START_MS + DAY_MS);

    const { start, end } = recapYearEpochs(cfg, MID_YEAR);
    const power = env.DB.prepare(
      'INSERT INTO drep_voting_power_history (drep_id, epoch, amount, delegator_count) VALUES (?, ?, ?, ?)',
    );
    await env.DB.batch([
      power.bind('drep_x', start - 1, '1', 1),
      power.bind('drep_x', start, '100', 3),
      power.bind('drep_x', end, '250', null),
      // No 2026 cast, so it can never be in the cohort.
      power.bind('drep_idle', start, '999', 1),
    ]);

    const rationale = env.DB.prepare(
      `INSERT INTO action_rationale (ga_id, voter_id, body_html, body_text, source, status, created_at, fetched_at)
       VALUES (?, ?, '', ?, 'onchain', ?, ?, 0)`,
    );
    await env.DB.batch([
      rationale.bind('r1', 'drep_x', 'one two three', 'ok', YEAR_START_MS + DAY_MS),
      rationale.bind('r2', 'drep_x', 'four five', 'ok', YEAR_START_MS + 2 * DAY_MS),
      rationale.bind('r3', 'drep_x', ' ', 'ok', YEAR_START_MS + 2 * DAY_MS),
      rationale.bind('r4', 'drep_x', 'failed fetch', 'failed', YEAR_START_MS + 2 * DAY_MS),
      rationale.bind('r5', 'drep_x', 'last year words', 'ok', YEAR_START_MS - DAY_MS),
    ]);

    const badge = env.DB.prepare(
      `INSERT INTO badge_awards (subject_type, subject_id, badge_id, tier, awarded_at) VALUES (?, ?, ?, ?, ?)`,
    );
    const holders = env.DB.prepare(`INSERT INTO badge_holder_counts (badge_id, n, updated_at) VALUES (?, ?, 0)`);
    await env.DB.batch([
      badge.bind('drep', 'drep_x', 'first-vote', 0, 1),
      badge.bind('drep', 'drep_x', 'identified', 0, 2),
      badge.bind('drep', 'drep_x', 'active-voice', 2, 3),
      badge.bind('spo', 'drep_x', 'pool-thing', 3, 4),
      holders.bind('first-vote', 300),
      holders.bind('identified', 40),
    ]);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    const tw = input.actions.find((a) => a.id === 'ga_tw');
    expect(tw).toEqual({
      id: 'ga_tw',
      type: 'TreasuryWithdrawals',
      status: 'enacted',
      submittedAtMs: YEAR_START_MS,
      decidedEpoch: null,
      withdrawalLovelace: 12_000_000n,
      title: 'Title ga_tw',
    });
    expect(input.actions.find((a) => a.id === 'ga_tw_bad')?.withdrawalLovelace).toBeNull();
    expect(input.power).toEqual([
      { drepId: 'drep_x', epoch: start, lovelace: 100n, delegators: 3 },
      { drepId: 'drep_x', epoch: end, lovelace: 250n, delegators: null },
    ]);
    expect(input.rationaleWords.get('drep_x')).toEqual({ count: 2, words: 5 });
    // Highest tier first, then the rarer badge.
    expect(input.badges.get('drep_x')).toEqual([
      { id: 'active-voice', tier: 2 },
      { id: 'identified', tier: 0 },
      { id: 'first-vote', tier: 0 },
    ]);
    expect(input.dreps).toEqual([
      { drepId: 'drep_x', name: 'Name drep_x', slug: null, registeredEpoch: epochOf(YEAR_START_MS) - 50, listed: true, registered: true },
    ]);
  });

  it('excludes hidden posts', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO users (id, drep_id, created_at, last_verified_at) VALUES ('u1', 'drep_p', 0, 0)`),
      env.DB.prepare(`INSERT INTO users (id, drep_id, created_at, last_verified_at) VALUES ('u2', NULL, 0, 0)`),
    ]);
    const post = env.DB.prepare(
      `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, deleted, hidden, source, created_at)
       VALUES (?, 't1', ?, 'x', 'x', ?, ?, ?, ?)`,
    );
    const inYear = YEAR_START_MS + 5 * DAY_MS;
    await env.DB.batch([
      post.bind('p1', 'u1', 0, 0, null, inYear),
      post.bind('p2', 'u1', 0, 0, null, inYear),
      post.bind('p3', 'u1', 0, 0, null, inYear),
      post.bind('p_hidden', 'u1', 0, 1, null, inYear),
      post.bind('p_deleted', 'u1', 1, 0, null, inYear),
      post.bind('p_rationale', 'u1', 0, 0, 'vote_rationale', inYear),
      post.bind('p_2025', 'u1', 0, 0, null, YEAR_START_MS - DAY_MS),
      post.bind('p_2027', 'u1', 0, 0, null, YEAR_END_MS),
      post.bind('p_other', 'u2', 0, 0, null, inYear),
    ]);
    const react = env.DB.prepare(`INSERT INTO post_reactions (post_id, reactor_id, reaction, created_at) VALUES (?, ?, ?, ?)`);
    await env.DB.batch([
      react.bind('p1', 'u2', 'up', inYear),
      // An upvote received in 2026 on a 2025 post counts.
      react.bind('p_2025', 'u2', 'up', inYear),
      react.bind('p2', 'u2', 'down', inYear),
      react.bind('p_hidden', 'u2', 'up', inYear),
      react.bind('p3', 'u2', 'up', YEAR_END_MS),
    ]);

    const input = await loadRecapInput(env.DB, cfg, MID_YEAR);
    expect(input.posts.get('drep_p')).toEqual({ posts: 3, upvotes: 2 });
    expect(input.posts.size).toBe(1);
  });
});

describe('recapSourcesReady', () => {
  const after = FINALIZE_AT_MS + 3_600_000;
  const now = FINALIZE_AT_MS + 7 * 3_600_000;

  it('is ready when the latest finished votes and dreps runs started after the cutoff with clean source phases', async () => {
    await seedRun('votes', after, 'ok', votesSources());
    await seedRun('dreps', after, 'ok', drepsSources());
    expect(await recapSourcesReady(env.DB, now)).toBe(true);
  });

  it('ignores failures of phases that do not feed the recap', async () => {
    await seedRun('votes', after, 'partial', [...votesSources(), failedPhase('rationales'), failedPhase('pool-avatars')]);
    await seedRun('dreps', after, 'partial', [
      okPhase('dreps'),
      ...drepsSources(),
      failedPhase('avatars'),
      failedPhase('constitutions'),
      failedPhase('group-profile-docs-gc'),
    ]);
    expect(await recapSourcesReady(env.DB, now)).toBe(true);
  });

  it('is not ready when a run started before the cutoff', async () => {
    await seedRun('votes', after, 'ok', votesSources());
    await seedRun('dreps', FINALIZE_AT_MS - 1, 'ok', drepsSources());
    expect(await recapSourcesReady(env.DB, now)).toBe(false);
  });

  it('is not ready when a source phase failed or is missing', async () => {
    await seedRun('dreps', after, 'ok', drepsSources());
    await seedRun('votes', after, 'error', [failedPhase('votes'), okPhase('finalized-backfill')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after + 1, 'ok', [okPhase('votes')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after + 2, 'ok', votesSources());
    await seedRun('dreps', after + 2, 'partial', [okPhase('voting-power-history'), failedPhase('vote-history-sweep')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);
  });

  it('is not ready when a source phase ran but reported failed items', async () => {
    await seedRun('dreps', after, 'ok', drepsSources());
    await seedRun('votes', after, 'partial', [partialPhase('votes'), okPhase('finalized-backfill')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after + 1, 'partial', [okPhase('votes'), partialPhase('finalized-backfill')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after + 2, 'ok', votesSources());
    await seedRun('dreps', after + 2, 'partial', [okPhase('voting-power-history'), partialPhase('vote-history-sweep')]);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);
  });

  it('is not ready on a killed run or no run at all', async () => {
    await seedRun('dreps', after, 'ok', drepsSources());
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after, 'killed', null);
    expect(await recapSourcesReady(env.DB, now)).toBe(false);

    await seedRun('votes', after + 1, 'ok', votesSources());
    expect(await recapSourcesReady(env.DB, now)).toBe(true);
  });

  it('ignores a run that is still running', async () => {
    await seedRun('votes', after, 'ok', votesSources());
    await seedRun('dreps', after, 'ok', drepsSources());
    await env.DB.prepare(`INSERT INTO sync_runs (kind, started_at, status) VALUES ('votes', ?, 'running')`)
      .bind(after + 10)
      .run();
    expect(await recapSourcesReady(env.DB, now)).toBe(true);
  });
});

describe('earlierPhasesReady', () => {
  it('needs voting-power-history and vote-history-sweep of this run to have succeeded', () => {
    expect(earlierPhasesReady([okPhase('voting-power-history'), okPhase('vote-history-sweep'), failedPhase('avatars')])).toBe(true);
    expect(earlierPhasesReady([okPhase('voting-power-history'), failedPhase('vote-history-sweep')])).toBe(false);
    expect(earlierPhasesReady([okPhase('vote-history-sweep')])).toBe(false);
    expect(earlierPhasesReady([okPhase('voting-power-history'), partialPhase('vote-history-sweep')])).toBe(false);
    expect(earlierPhasesReady([])).toBe(false);
  });
});

describe('runRecapSyncPhase', () => {
  function logger() {
    return { log: vi.fn<(msg: string) => void>(), warn: vi.fn<(msg: string) => void>() };
  }

  async function seedCohortAndCleanRuns() {
    await seedDrep('drep_sp');
    await seedYearVotes('drep_sp', 10, YEAR_START_MS + DAY_MS);
    await seedRun('votes', FINALIZE_AT_MS + 1, 'ok', votesSources());
    await seedRun('dreps', FINALIZE_AT_MS + 1, 'ok', drepsSources());
  }

  it('writes without finalizing and without a warning before the finalize instant', async () => {
    await seedCohortAndCleanRuns();
    const l = logger();
    expect(await runRecapSyncPhase(env.DB, cfg, MID_YEAR, [], l)).toEqual({ written: 1, finalized: false, skipped: false });
    expect(l.warn).not.toHaveBeenCalled();
  });

  it('stays open and warns once while sources are not ready before the backstop', async () => {
    await seedCohortAndCleanRuns();
    const l = logger();
    const failing = [okPhase('voting-power-history'), failedPhase('vote-history-sweep')];
    const r = await runRecapSyncPhase(env.DB, cfg, FINALIZE_BACKSTOP_MS - 1, failing, l);
    expect(r.finalized).toBe(false);
    expect(l.warn).toHaveBeenCalledTimes(1);
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBeNull();
  });

  it('finalizes at the backstop even when sources are not ready', async () => {
    await seedDrep('drep_bs');
    await seedYearVotes('drep_bs', 10, YEAR_START_MS + DAY_MS);
    const l = logger();
    const r = await runRecapSyncPhase(env.DB, cfg, FINALIZE_BACKSTOP_MS, [], l);
    expect(r).toEqual({ written: 1, finalized: true, skipped: false });
    expect(l.warn).toHaveBeenCalledTimes(1);
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBe(FINALIZE_BACKSTOP_MS);
  });

  it('finalizes on a ready run between the finalize instant and the backstop without a warning', async () => {
    await seedCohortAndCleanRuns();
    const l = logger();
    const r = await runRecapSyncPhase(env.DB, cfg, FINALIZE_AT_MS + DAY_MS, drepsSources(), l);
    expect(r.finalized).toBe(true);
    expect(l.warn).not.toHaveBeenCalled();
  });

  it('costs one read once the year is finalized', async () => {
    await markFinalized(FINALIZE_AT_MS);
    const prepare = vi.spyOn(env.DB, 'prepare');
    const l = logger();
    expect(await runRecapSyncPhase(env.DB, cfg, FINALIZE_BACKSTOP_MS + DAY_MS, [], l)).toEqual({
      written: 0,
      finalized: false,
      skipped: true,
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(l.log).not.toHaveBeenCalled();
    prepare.mockRestore();
  });
});

describe('drep-recap phase', () => {
  // The registered phase logs through console, kept out of the test output.
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function ctx(now: number, outcomes: SyncPhaseOutcome[]): DrepSyncContext {
    return { db: env.DB, cfg, now, outcomes, state: initialDrepSyncState() } as unknown as DrepSyncContext;
  }

  function phase() {
    const def = drepPhases.find((d) => d.name === 'drep-recap');
    if (!def) throw new Error('drep-recap phase is not registered');
    return def;
  }

  it('runs after every other DRep phase except the recap delegation check', () => {
    expect(drepPhases.map((d) => d.name).slice(-2)).toEqual(['drep-recap', 'recap-delegation-confirm']);
  });

  it('finalizes only when this run and the latest finished runs are ready', async () => {
    await seedDrep('drep_ph');
    await seedYearVotes('drep_ph', 10, YEAR_START_MS + DAY_MS);
    await seedRun('votes', FINALIZE_AT_MS + 1, 'ok', votesSources());
    await seedRun('dreps', FINALIZE_AT_MS + 1, 'ok', drepsSources());
    const now = FINALIZE_AT_MS + 6 * 3_600_000;

    const failing = [okPhase('voting-power-history'), failedPhase('vote-history-sweep')];
    expect(await phase().run(ctx(now, failing))).toEqual({ items: 1 });
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBeNull();

    expect(await phase().run(ctx(now + 1, drepsSources()))).toEqual({ items: 1 });
    expect((await getRecapMeta(env.DB, RECAP_YEAR))?.finalizedAt).toBe(now + 1);

    expect(await phase().run(ctx(now + 2, drepsSources()))).toEqual({ items: 0 });
  });

  it('leaves a finalized snapshot untouched by a later run', async () => {
    await markFinalized(FINALIZE_AT_MS);
    expect(await phase().run(ctx(FINALIZE_AT_MS + 1, []))).toEqual({ items: 0 });
    expect(await getRecapMeta(env.DB, RECAP_YEAR)).toEqual({ computedAt: FINALIZE_AT_MS, finalizedAt: FINALIZE_AT_MS });
  });
});

describe('vote-history-sweep phase', () => {
  it('reports failed actions as failed items, so the recap readiness sees them', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await seedAction('ga_sweep_bad');
    await env.DB.prepare(`UPDATE governance_actions SET proposal_id = 'gov_action1bad' WHERE id = 'ga_sweep_bad'`).run();
    const koios = {
      actionVoteList: async () => {
        throw new Error('koios down');
      },
    };
    const def = drepPhases.find((d) => d.name === 'vote-history-sweep');
    if (!def) throw new Error('vote-history-sweep phase is not registered');
    const ctx = { db: env.DB, cfg, now: MID_YEAR, koios, outcomes: [], state: initialDrepSyncState() } as unknown as DrepSyncContext;
    const r = await def.run(ctx);
    expect(r.failed).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });
});
