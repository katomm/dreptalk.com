/// <reference types="@cloudflare/workers-types" />
// D1 reads that build the RecapInput for the yearly DRep recap. Every query
// takes the year bounds as fixed binds and narrows to the year in SQL (action
// and voter sets are subqueries, never bound id lists), so no statement comes
// near D1's 100 bound-parameter cap however many DReps or actions there are.

import { epochFromUnix, epochStartMs, type NetworkConfig } from '../config/network.js';
import { treasuryEntries } from '../governance/onchain.js';
import type { RecapAction, RecapBadge, RecapDrep, RecapInput, RecapVote, RecapVoteEvent } from '../recap/types.js';
import { YEAR_END_MS, YEAR_START_MS } from '../recap/year.js';
import { qualifyingActionSql } from './drepReportCard.js';
import { confirmedVoteSql } from './drepVotes.js';

const YEAR_START_S = YEAR_START_MS / 1000;
const YEAR_END_S = YEAR_END_MS / 1000;

/**
 * Epochs of the recap year: from the first epoch that starts on or after the
 * year start to the epoch containing `now` (or the last instant of the year).
 */
export function recapYearEpochs(cfg: NetworkConfig, now: number): { start: number; end: number } {
  let start = epochFromUnix(YEAR_START_S, cfg);
  if (epochStartMs(start, cfg) < YEAR_START_MS) start += 1;
  const end = epochFromUnix(Math.min(now, YEAR_END_MS - 1) / 1000, cfg);
  return { start, end };
}

// Binds shared by every CTE below: ?1/?2 the year in unix seconds, ?3/?4 the year epochs.
// The predicate of listQualifyingDecidedEpochs, restricted to the year epochs.
const QUALIFYING_SQL = `
  SELECT g.id, g.decided_epoch FROM governance_actions g
   WHERE ${qualifyingActionSql('g')} AND g.decided_epoch BETWEEN ?3 AND ?4`;

// Confirmed DRep casts inside the year, from the current votes and the archive.
// The archive only ever holds confirmed rows (local rows are never archived).
const YEAR_CASTS_SQL = (col: 'ga_id' | 'voter_id') => `
  SELECT ${col} FROM drep_votes
   WHERE voter_role = 'DRep' AND ${confirmedVoteSql()} AND block_time >= ?1 AND block_time < ?2
  UNION
  SELECT ${col} FROM drep_vote_history
   WHERE voter_role = 'DRep' AND block_time >= ?1 AND block_time < ?2`;

/** Actions with a DRep cast in the year, plus the qualifying actions (for participation). */
const ACTIONS_CTE = `WITH acts AS (${YEAR_CASTS_SQL('ga_id')} UNION SELECT id FROM (${QUALIFYING_SQL}))`;

/** Every DRep with a cast in the year: a superset of the recap cohort. */
const VOTERS_CTE = `WITH voters AS (${YEAR_CASTS_SQL('voter_id')})`;

const VOTES: Record<string, RecapVote> = { yes: 'Yes', no: 'No', abstain: 'Abstain' };

function withdrawalLovelace(type: string, payload: string | null): bigint | null {
  if (type !== 'TreasuryWithdrawals' || !payload) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  const entries = treasuryEntries(parsed);
  return entries.length === 0 ? null : entries.reduce((sum, e) => sum + e.lovelace, 0n);
}

function toBigInt(s: string): bigint | null {
  try {
    return BigInt(s);
  } catch {
    return null;
  }
}

export async function loadRecapInput(db: D1Database, cfg: NetworkConfig, now: number): Promise<RecapInput> {
  const yearEpochs = recapYearEpochs(cfg, now);
  const binds = [YEAR_START_S, YEAR_END_S, yearEpochs.start, yearEpochs.end] as const;
  // A statement takes as many values as its highest ?N, so bind exactly that many.
  const q = (sql: string, n = 4) => db.prepare(sql).bind(...binds.slice(0, n));
  const qMs = (sql: string) => db.prepare(sql).bind(YEAR_START_MS, YEAR_END_MS);

  const [votes, actions, qualifying, dreps, power, words, posts, upvotes, badges] = await db.batch([
    // All casts before the year end on the loaded actions, whatever their start:
    // the first cast decides whether a vote is a 2026 vote, so the December 2025
    // cast of a vote changed in 2026 must be here. Casts from 2027 never count,
    // so the current vote is the last cast inside the year. Rows with a NULL
    // block_time (optimistic local rows) fail the comparison and are left out.
    // Equal times put the archived row before the current one.
    q(`${ACTIONS_CTE}
       SELECT ga_id, voter_id, vote, block_time, has_rationale FROM (
         SELECT ga_id, voter_id, vote, block_time,
                (meta_url IS NOT NULL AND meta_url <> '') AS has_rationale, 0 AS src
           FROM drep_vote_history
          WHERE voter_role = 'DRep' AND block_time < ?2 AND ga_id IN (SELECT ga_id FROM acts)
         UNION ALL
         SELECT ga_id, voter_id, vote, block_time,
                (meta_url IS NOT NULL AND meta_url <> '') AS has_rationale, 1 AS src
           FROM drep_votes
          WHERE voter_role = 'DRep' AND ${confirmedVoteSql()} AND block_time < ?2
            AND ga_id IN (SELECT ga_id FROM acts)
       )
       ORDER BY block_time, src, ga_id, voter_id`),
    q(`${ACTIONS_CTE}
       SELECT id, type, status, submitted_at, decided_epoch, title,
              CASE WHEN type = 'TreasuryWithdrawals' THEN onchain_payload END AS payload
         FROM governance_actions WHERE id IN (SELECT ga_id FROM acts)
        ORDER BY id`),
    q(`SELECT id, decided_epoch FROM (${QUALIFYING_SQL}) ORDER BY decided_epoch, id`),
    q(`${VOTERS_CTE}
       SELECT drep_id, name, slug, registered_epoch, do_not_list, status
         FROM dreps WHERE drep_id IN (SELECT voter_id FROM voters)
        ORDER BY drep_id`, 2),
    q(`${VOTERS_CTE}
       SELECT drep_id, epoch, amount, delegator_count FROM drep_voting_power_history
        WHERE epoch BETWEEN ?3 AND ?4 AND drep_id IN (SELECT voter_id FROM voters)
        ORDER BY drep_id, epoch`),
    // body_text is whitespace-collapsed plain text, so words are spaces plus one.
    // A rationale without text (stored as ' ') is not a rationale to measure.
    qMs(`SELECT voter_id, COUNT(*) AS n,
                SUM(length(trim(body_text)) - length(replace(trim(body_text), ' ', '')) + 1) AS words
           FROM action_rationale
          WHERE status = 'ok' AND trim(body_text) <> '' AND created_at >= ?1 AND created_at < ?2
          GROUP BY voter_id`),
    qMs(`SELECT u.drep_id, COUNT(*) AS n
           FROM posts p JOIN users u ON u.id = p.author_id
          WHERE u.drep_id IS NOT NULL AND p.source IS NULL AND p.deleted = 0 AND p.hidden = 0
            AND p.created_at >= ?1 AND p.created_at < ?2
          GROUP BY u.drep_id`),
    // Upvotes received in the year, on any of the DRep's visible posts.
    qMs(`SELECT u.drep_id, COUNT(*) AS n
           FROM post_reactions r
           JOIN posts p ON p.id = r.post_id
           JOIN users u ON u.id = p.author_id
          WHERE u.drep_id IS NOT NULL AND r.reaction = 'up' AND p.source IS NULL AND p.deleted = 0 AND p.hidden = 0
            AND r.created_at >= ?1 AND r.created_at < ?2
          GROUP BY u.drep_id`),
    db.prepare(
      // Best first: gold before silver before bronze, then the rarest badge.
      `SELECT b.subject_id, b.badge_id, b.tier
         FROM badge_awards b
         LEFT JOIN badge_holder_counts h ON h.badge_id = b.badge_id
        WHERE b.subject_type = 'drep'
        ORDER BY b.subject_id, b.tier DESC, COALESCE(h.n, 0), b.badge_id`,
    ),
  ]);

  const voteEvents: RecapVoteEvent[] = [];
  for (const r of (votes.results ?? []) as {
    ga_id: string;
    voter_id: string;
    vote: string;
    block_time: number;
    has_rationale: number;
  }[]) {
    const vote = VOTES[r.vote.toLowerCase()];
    if (!vote) continue;
    voteEvents.push({
      gaId: r.ga_id,
      voterId: r.voter_id,
      vote,
      blockTimeMs: r.block_time * 1000,
      hasRationale: r.has_rationale === 1,
    });
  }

  const recapActions: RecapAction[] = (
    (actions.results ?? []) as {
      id: string;
      type: string;
      status: string;
      submitted_at: number | null;
      decided_epoch: number | null;
      title: string | null;
      payload: string | null;
    }[]
  ).map((a) => ({
    id: a.id,
    type: a.type,
    status: a.status,
    submittedAtMs: a.submitted_at,
    decidedEpoch: a.decided_epoch,
    withdrawalLovelace: withdrawalLovelace(a.type, a.payload),
    title: a.title,
  }));

  const recapDreps: RecapDrep[] = (
    (dreps.results ?? []) as {
      drep_id: string;
      name: string | null;
      slug: string | null;
      registered_epoch: number | null;
      do_not_list: number;
      status: string;
    }[]
  ).map((d) => ({
    drepId: d.drep_id,
    name: d.name,
    slug: d.slug,
    registeredEpoch: d.registered_epoch,
    listed: d.do_not_list === 0,
    registered: d.status === 'registered',
  }));

  const powerRows: RecapInput['power'] = [];
  for (const r of (power.results ?? []) as {
    drep_id: string;
    epoch: number;
    amount: string;
    delegator_count: number | null;
  }[]) {
    const lovelace = toBigInt(r.amount);
    if (lovelace === null) continue;
    powerRows.push({ drepId: r.drep_id, epoch: r.epoch, lovelace, delegators: r.delegator_count });
  }

  const rationaleWords = new Map<string, { count: number; words: number }>();
  for (const r of (words.results ?? []) as { voter_id: string; n: number; words: number }[]) {
    rationaleWords.set(r.voter_id, { count: r.n, words: r.words });
  }

  const postStats = new Map<string, { posts: number; upvotes: number }>();
  for (const r of (posts.results ?? []) as { drep_id: string; n: number }[]) {
    postStats.set(r.drep_id, { posts: r.n, upvotes: 0 });
  }
  for (const r of (upvotes.results ?? []) as { drep_id: string; n: number }[]) {
    const s = postStats.get(r.drep_id) ?? { posts: 0, upvotes: 0 };
    s.upvotes = r.n;
    postStats.set(r.drep_id, s);
  }

  const badgeMap = new Map<string, RecapBadge[]>();
  for (const r of (badges.results ?? []) as { subject_id: string; badge_id: string; tier: number }[]) {
    const list = badgeMap.get(r.subject_id) ?? [];
    list.push({ id: r.badge_id, tier: r.tier });
    badgeMap.set(r.subject_id, list);
  }

  return {
    dreps: recapDreps,
    votes: voteEvents,
    actions: recapActions,
    qualifyingActions: ((qualifying.results ?? []) as { id: string; decided_epoch: number }[]).map((r) => ({
      id: r.id,
      decidedEpoch: r.decided_epoch,
    })),
    yearEpochs,
    power: powerRows,
    rationaleWords,
    posts: postStats,
    badges: badgeMap,
    epochStartMs: (epoch) => epochStartMs(epoch, cfg),
  };
}
