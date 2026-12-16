/// <reference types="@cloudflare/workers-types" />
// Parameterized D1 access for the governance_actions table.
// All queries use .prepare().bind(); never string-concatenated SQL.

import { OPENING_POST_MATCH } from './forum.js';
import { sqlPlaceholders, chunked, D1_MAX_BINDS } from './sql.js';
import { TERMINAL_STATUSES, OPEN_STATUSES } from '../governance/view.js';
import type { GovSort, GovStatus } from '../governance/sort.js';
import type { ProposalListRow } from '../koios/client.js';
import { liveVoteSql } from './drepVotes.js';
import { bucketsDrifted } from '../governance/fullStakeView.js';
import type { AnchorReference } from '../governance/metadata.js';
// The read cap comes from the leaf limits module, not from metadata.js: a value
// import of that module would pull the markdown renderer and blake2b into every
// page that touches governance data, for one number.
import { REFERENCES_READ_MAX } from '../governance/infoActionLimits.js';

/** Returns the set of governance-action ids already stored, for the sync diff. */
export async function getKnownActionIds(db: D1Database): Promise<Set<string>> {
  const rows = (await db.prepare('SELECT id FROM governance_actions').all<{ id: string }>()).results ?? [];
  return new Set(rows.map((r) => r.id));
}

/** Ids of actions whose on-chain payload has not yet been stored (backfill target). */
export async function getActionIdsMissingOnchainPayload(db: D1Database): Promise<Set<string>> {
  const rows =
    (await db.prepare('SELECT id FROM governance_actions WHERE onchain_payload IS NULL').all<{ id: string }>())
      .results ?? [];
  return new Set(rows.map((r) => r.id));
}

/** Stores the raw proposal_description JSON for one action (backfill). */
export async function updateActionOnchainPayload(db: D1Database, id: string, payload: string): Promise<void> {
  await db.prepare('UPDATE governance_actions SET onchain_payload = ? WHERE id = ?').bind(payload, id).run();
}

/** Ids of actions whose exact submission time has not yet been stored (backfill target). */
export async function getActionIdsMissingSubmittedAt(db: D1Database): Promise<Set<string>> {
  const rows =
    (await db.prepare('SELECT id FROM governance_actions WHERE submitted_at IS NULL').all<{ id: string }>())
      .results ?? [];
  return new Set(rows.map((r) => r.id));
}

/** Stores the exact on-chain submission time (unix ms) for one action (backfill). */
export async function updateActionSubmittedAt(db: D1Database, id: string, submittedAt: number): Promise<void> {
  await db.prepare('UPDATE governance_actions SET submitted_at = ? WHERE id = ?').bind(submittedAt, id).run();
}

export interface NewGovernanceAction {
  id: string;
  proposalId: string | null;
  type: string;
  title: string | null;
  abstract: string | null;
  rationaleHtml: string | null;
  /** Self-declared author names from the anchor document, or null. */
  authors: string[] | null;
  /** Supporting links from the anchor document's body.references, or null. */
  references: AnchorReference[] | null;
  anchorUrl: string | null;
  anchorHash: string | null;
  anchorStatus: string;
  returnAddress: string | null;
  deposit: string | null;
  submittedEpoch: number | null;
  /** Exact on-chain submission time (unix ms, from Koios block_time), or null/absent. */
  submittedAt?: number | null;
  expiryEpoch: number | null;
  /** Enactment epoch from Koios /proposal_list; null until the action enacts. */
  enactedEpoch: number | null;
  /** Raw Koios proposal_description JSON, or null/absent when not available. */
  onchainPayload?: string | null;
  /** Metadata-extraction version used when writing title/abstract/rationale_html. */
  metaVersion: number;
  /** Null while the action waits for a readable anchor before its thread opens. */
  topicId: string | null;
  now: number;
}

/**
 * Builds the (idempotent) governance-action INSERT as a prepared statement so it
 * can be committed in the same atomic db.batch() as the topic and first post.
 */
export function buildInsertGovernanceAction(db: D1Database, a: NewGovernanceAction): D1PreparedStatement {
  return db
    .prepare(
      // status starts 'pending' (discovered, not yet verified). The tally/lifecycle
      // sync sets the real status (active / enacted / expired / dropped). Showing a
      // freshly discovered action as 'active' before we have checked would mislead.
      `INSERT OR IGNORE INTO governance_actions
         (id, proposal_id, type, title, abstract, rationale_html, authors, references_json, anchor_url, anchor_hash, anchor_status,
          return_address, deposit, submitted_epoch, submitted_at, expiry_epoch, enacted_epoch, onchain_payload, status, meta_version, topic_id, created_at, last_synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    )
    .bind(
      a.id,
      a.proposalId,
      a.type,
      a.title,
      a.abstract,
      a.rationaleHtml,
      a.authors ? JSON.stringify(a.authors) : null,
      a.references ? JSON.stringify(a.references) : null,
      a.anchorUrl,
      a.anchorHash,
      a.anchorStatus,
      a.returnAddress,
      a.deposit,
      a.submittedEpoch,
      a.submittedAt ?? null,
      a.expiryEpoch,
      a.enactedEpoch ?? null,
      a.onchainPayload ?? null,
      a.metaVersion,
      a.topicId,
      a.now,
      a.now,
    );
}

// Tally percentages are power-weighted for DRep/SPO and count-weighted for CC
// (as Koios computes them). Counts are the votes_cast numbers. All nullable
// until the tally sync first populates them.
export interface GovernanceAction {
  id: string;
  proposalId: string | null;
  type: string;
  title: string | null;
  abstract: string | null;
  rationaleHtml: string | null;
  /** Self-declared author names from the anchor document, or null. */
  authors: string[] | null;
  /** Supporting links from the anchor document's body.references, or null. */
  references: AnchorReference[] | null;
  anchorUrl: string | null;
  anchorHash: string | null;
  anchorStatus: string;
  returnAddress: string | null;
  deposit: string | null;
  submittedEpoch: number | null;
  submittedAt: number | null;
  expiryEpoch: number | null;
  /** Epoch the action was enacted on-chain; null until Koios reports it. */
  enactedEpoch: number | null;
  status: string;
  onchainPayload: string | null;
  // Per-option vote COUNTS (number of DReps / pools / CC members voting each way).
  drepYes: number | null;
  drepNo: number | null;
  drepAbstain: number | null;
  spoYes: number | null;
  spoNo: number | null;
  spoAbstain: number | null;
  ccYes: number | null;
  ccNo: number | null;
  ccAbstain: number | null;
  // Per-option vote POWER in lovelace (DRep/SPO only; CC has no stake). The amount
  // of stake behind each option, distinct from the counts above.
  drepYesPower: number | null;
  drepNoPower: number | null;
  drepAbstainPower: number | null;
  spoYesPower: number | null;
  spoNoPower: number | null;
  spoAbstainPower: number | null;
  /** Eligible SPO voting stake (lovelace): the denominator for SPO turnout.
      Numerator is spoYesPower + spoNoPower + spoAbstainPower. */
  spoEligiblePower: number | null;
  // Stake of DReps/SPOs with a predefined delegation option (always-abstain,
  // always-no-confidence), captured from Koios at tally time. RAW LOVELACE
  // STRINGS on purpose: the always-abstain bucket exceeds
  // Number.MAX_SAFE_INTEGER, so these bypass powerNum and stay strings end to
  // end (BigInt or display formatting only, never Number()).
  drepAlwaysAbstainPower: string | null;
  drepAlwaysNoConfidencePower: string | null;
  spoAlwaysAbstainPower: string | null;
  spoAlwaysNoConfidencePower: string | null;
  // The ratification No side per body: cast No + non-voting default No +
  // always-no-confidence, as Koios reports it in one figure. With the Yes power it
  // gives the exact ratification denominator. Same raw-string discipline as the
  // buckets above, and never summed with *AlwaysNoConfidencePower, which it
  // already contains (see eligibleStake in koios/corrections.ts).
  drepNoSidePower: string | null;
  spoNoSidePower: string | null;
  drepYesPct: number | null;
  drepNoPct: number | null;
  spoYesPct: number | null;
  spoNoPct: number | null;
  ccYesPct: number | null;
  ccNoPct: number | null;
  drepVotedPower: number | null;
  tallyEpoch: number | null;
  tallySyncedAt: number | null;
  decidedEpoch: number | null;
  /**
   * Epoch the action was ratified in (migration 0093). Unlike decidedEpoch this
   * survives the move to 'enacted', so anything keyed to the moment the tally
   * froze must read this. Null for actions that never ratified, and for rows
   * last synced before 0093.
   */
  ratifiedEpoch: number | null;
  /** Frozen per-body threshold snapshot JSON (see thresholds.ts), or null before the first tally. */
  thresholdsJson: string | null;
  /** Epoch the threshold snapshot was evaluated for; null before the first tally. */
  thresholdsEpoch: number | null;
  /** Metadata-extraction version stored with this row's title/abstract/rationale_html. */
  metaVersion: number;
  /**
   * Failed anchor re-extractions so far. Below META_REEXTRACT_MAX_ATTEMPTS the
   * backfill is still going to retry this anchor, which is what lets display
   * surfaces tell "not fetched yet" apart from "given up on".
   */
  metaAttempts: number;
  topicId: string | null;
  /** Proposal Drafts thread this action was linked to via its references, or null. */
  draftTopicId: string | null;
  /** The draft's author unlinked this action, so it never links again. */
  draftLinkRejected: boolean;
  createdAt: number;
  lastSyncedAt: number;
  /** Materialized trending sort key (gov-sync cron); null until first refreshed. */
  trendingScore: number | null;
}

interface GovernanceActionRow {
  id: string;
  proposal_id: string | null;
  type: string;
  title: string | null;
  abstract: string | null;
  rationale_html: string | null;
  authors: string | null;
  references_json: string | null;
  anchor_url: string | null;
  anchor_hash: string | null;
  anchor_status: string;
  return_address: string | null;
  deposit: string | null;
  submitted_epoch: number | null;
  submitted_at: number | null;
  expiry_epoch: number | null;
  enacted_epoch: number | null;
  status: string;
  onchain_payload: string | null;
  drep_yes: number | null;
  drep_no: number | null;
  drep_abstain: number | null;
  spo_yes: number | null;
  spo_no: number | null;
  spo_abstain: number | null;
  cc_yes: number | null;
  cc_no: number | null;
  cc_abstain: number | null;
  drep_yes_power: number | null;
  drep_no_power: number | null;
  drep_abstain_power: number | null;
  spo_yes_power: number | null;
  spo_no_power: number | null;
  spo_abstain_power: number | null;
  spo_eligible_power: number | null;
  drep_no_side_power: string | null;
  spo_no_side_power: string | null;
  drep_always_abstain_power: string | null;
  drep_always_no_confidence_power: string | null;
  spo_always_abstain_power: string | null;
  spo_always_no_confidence_power: string | null;
  drep_yes_pct: number | null;
  drep_no_pct: number | null;
  spo_yes_pct: number | null;
  spo_no_pct: number | null;
  cc_yes_pct: number | null;
  cc_no_pct: number | null;
  drep_voted_power: number | null;
  tally_epoch: number | null;
  tally_synced_at: number | null;
  decided_epoch: number | null;
  ratified_epoch: number | null;
  thresholds_json: string | null;
  thresholds_epoch: number | null;
  meta_version: number;
  meta_attempts: number;
  topic_id: string | null;
  draft_topic_id: string | null;
  draft_link_rejected: number;
  created_at: number;
  last_synced_at: number;
  trending_score: number | null;
}

/**
 * Parses the stored authors JSON. Anything that is not a non-empty array of
 * strings reads back as null, so a malformed row degrades to the address
 * fallback instead of throwing during a list render.
 */
export function parseAuthors(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length === 0) return null;
    if (!v.every((s) => typeof s === 'string')) return null;
    // Defense in depth: a stored row that somehow bypassed the extractor's
    // own cap (MAX_AUTHORS = 10 in src/lib/governance/metadata.ts) must not
    // let the UI render an unbounded list, and an empty name must not
    // resolve to a declared proposer with nothing to show.
    const names = (v as string[]).filter((s) => s.length > 0).slice(0, 10);
    return names.length > 0 ? names : null;
  } catch {
    return null;
  }
}

/**
 * Parses the stored references JSON back into label/uri pairs. The column is
 * opaque TEXT, so this degrades to null rather than throwing in the middle of a
 * page render, and re-applies the cap the extractor used in case a row was ever
 * written by something else.
 */
function parseReferences(raw: string | null): AnchorReference[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const refs: AnchorReference[] = [];
    for (const entry of v) {
      if (refs.length === REFERENCES_READ_MAX) break;
      if (!entry || typeof entry !== 'object') continue;
      const { label, uri } = entry as { label?: unknown; uri?: unknown };
      if (typeof uri !== 'string' || uri.length === 0) continue;
      refs.push({ label: typeof label === 'string' ? label : '', uri });
    }
    return refs.length > 0 ? refs : null;
  } catch {
    return null;
  }
}

/**
 * Drops a body's power columns when they contradict its frozen percentage (see
 * bucketsDrifted), so every reader of a GovernanceAction gets either amounts from
 * the tally's own snapshot or none, and falls back to the percentage alone.
 */
function driftedBodies(
  a: Pick<
    GovernanceAction,
    'type' | 'drepYesPct' | 'drepYesPower' | 'drepNoSidePower' | 'spoYesPct' | 'spoYesPower' | 'spoNoSidePower'
  >,
): { drep: boolean; spo: boolean } {
  return {
    drep: bucketsDrifted({
      actionType: a.type, body: 'DRep', storedPct: a.drepYesPct, yesPower: a.drepYesPower, noSidePower: a.drepNoSidePower,
    }),
    spo: bucketsDrifted({
      actionType: a.type, body: 'SPO', storedPct: a.spoYesPct, yesPower: a.spoYesPower, noSidePower: a.spoNoSidePower,
    }),
  };
}

function withoutDriftedBuckets(a: GovernanceAction): GovernanceAction {
  const { drep, spo } = driftedBodies(a);
  if (!drep && !spo) return a;
  return {
    ...a,
    ...(drep && {
      drepYesPower: null, drepNoPower: null, drepAbstainPower: null, drepVotedPower: null,
      drepNoSidePower: null, drepAlwaysAbstainPower: null, drepAlwaysNoConfidencePower: null,
    }),
    ...(spo && {
      spoYesPower: null, spoNoPower: null, spoAbstainPower: null, spoEligiblePower: null,
      spoNoSidePower: null, spoAlwaysAbstainPower: null, spoAlwaysNoConfidencePower: null,
    }),
  };
}

function rowToGovernanceAction(r: GovernanceActionRow): GovernanceAction {
  return withoutDriftedBuckets({
    id: r.id,
    proposalId: r.proposal_id,
    type: r.type,
    title: r.title,
    abstract: r.abstract,
    rationaleHtml: r.rationale_html,
    authors: parseAuthors(r.authors),
    references: parseReferences(r.references_json),
    anchorUrl: r.anchor_url,
    anchorHash: r.anchor_hash,
    anchorStatus: r.anchor_status,
    returnAddress: r.return_address,
    deposit: r.deposit,
    submittedEpoch: r.submitted_epoch,
    submittedAt: r.submitted_at,
    expiryEpoch: r.expiry_epoch,
    enactedEpoch: r.enacted_epoch,
    status: r.status,
    onchainPayload: r.onchain_payload,
    drepYes: r.drep_yes,
    drepNo: r.drep_no,
    drepAbstain: r.drep_abstain,
    spoYes: r.spo_yes,
    spoNo: r.spo_no,
    spoAbstain: r.spo_abstain,
    ccYes: r.cc_yes,
    ccNo: r.cc_no,
    ccAbstain: r.cc_abstain,
    drepYesPower: r.drep_yes_power,
    drepNoPower: r.drep_no_power,
    drepAbstainPower: r.drep_abstain_power,
    spoYesPower: r.spo_yes_power,
    spoNoPower: r.spo_no_power,
    spoAbstainPower: r.spo_abstain_power,
    spoEligiblePower: r.spo_eligible_power,
    drepNoSidePower: r.drep_no_side_power,
    spoNoSidePower: r.spo_no_side_power,
    drepAlwaysAbstainPower: r.drep_always_abstain_power,
    drepAlwaysNoConfidencePower: r.drep_always_no_confidence_power,
    spoAlwaysAbstainPower: r.spo_always_abstain_power,
    spoAlwaysNoConfidencePower: r.spo_always_no_confidence_power,
    drepYesPct: r.drep_yes_pct,
    drepNoPct: r.drep_no_pct,
    spoYesPct: r.spo_yes_pct,
    spoNoPct: r.spo_no_pct,
    ccYesPct: r.cc_yes_pct,
    ccNoPct: r.cc_no_pct,
    drepVotedPower: r.drep_voted_power,
    tallyEpoch: r.tally_epoch,
    tallySyncedAt: r.tally_synced_at,
    decidedEpoch: r.decided_epoch,
    ratifiedEpoch: r.ratified_epoch,
    thresholdsJson: r.thresholds_json,
    thresholdsEpoch: r.thresholds_epoch,
    metaVersion: r.meta_version,
    metaAttempts: r.meta_attempts ?? 0,
    topicId: r.topic_id,
    draftTopicId: r.draft_topic_id ?? null,
    draftLinkRejected: r.draft_link_rejected === 1,
    createdAt: r.created_at,
    lastSyncedAt: r.last_synced_at,
    trendingScore: r.trending_score,
  });
}

/** Returns the governance action attached to a topic, or null. Drives the GA thread header. */
export async function getGovernanceActionByTopicId(
  db: D1Database,
  topicId: string,
): Promise<GovernanceAction | null> {
  const row = await db
    .prepare('SELECT * FROM governance_actions WHERE topic_id = ?')
    .bind(topicId)
    .first<GovernanceActionRow>();
  return row ? rowToGovernanceAction(row) : null;
}

/**
 * Returns syncable actions (status 'active' or 'pending'; terminal actions are
 * frozen and excluded) ordered for incremental, budget-bounded syncing:
 * never-synced rows first (tally_synced_at NULL), then the least-recently-synced,
 * capped by `limit`. Both the tally and vote syncs use this so a run always makes
 * forward progress on the backlog. Koios is latency-limited under a large burst
 * (proposal_voting_summary 504s/times-out), so a run must stay small and
 * prioritise what has never been synced; otherwise the same front rows are
 * re-synced every run and never-synced ones at the tail starve.
 */
export async function getStaleSyncableActions(db: D1Database, limit: number): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare(
        // `tally_synced_at IS NOT NULL` sorts NULL (never-synced) first; then
        // oldest tally first; expiry breaks ties deterministically.
        `SELECT * FROM governance_actions
         WHERE status IN ('active', 'pending')
         ORDER BY tally_synced_at IS NOT NULL, tally_synced_at ASC, expiry_epoch ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Ratified-but-not-yet-enacted actions, for the lightweight lifecycle re-check.
 * Koios sets enacted_epoch ~1 epoch after ratified_epoch, so 'ratified' is a
 * transient resting state, not a frozen one: getStaleSyncableActions excludes it
 * (its tally is final), but the re-check keeps reading these from the shared
 * proposal_list until they flip to a truly terminal status (usually 'enacted'),
 * so a row first synced inside that gap is not stuck on 'ratified' forever.
 * Least-recently-synced first, bounded by `limit`, mirroring the tally sync.
 */
export async function getRatifiedActions(db: D1Database, limit: number): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare(
        `SELECT * FROM governance_actions
         WHERE status = 'ratified'
         ORDER BY last_synced_at ASC, expiry_epoch ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Like getStaleSyncableActions, but ordered for the vote-list sync: never-vote-
 * synced rows first (votes_synced_at NULL), then the least-recently vote-synced.
 * The vote sync has its own timestamp because it runs on a different cadence than
 * the tally sync; ordering by tally recency would let active actions whose tally
 * is fresh but whose vote list is hours stale starve when the active set exceeds
 * the per-run limit.
 */
export async function getVoteStaleSyncableActions(db: D1Database, limit: number): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare(
        // `votes_synced_at IS NOT NULL` sorts NULL (never-synced) first; then
        // oldest vote sync first; expiry breaks ties deterministically.
        `SELECT * FROM governance_actions
         WHERE status IN ('active', 'pending')
         ORDER BY votes_synced_at IS NOT NULL, votes_synced_at ASC, expiry_epoch ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Returns every governance action. The table holds one row per on-chain action
 * (low hundreds), so this is a single param-less query, used by the sorted
 * governance-actions list (which would otherwise exceed D1's bound-parameter cap
 * with a large IN clause).
 */
export async function getAllGovernanceActions(db: D1Database): Promise<GovernanceAction[]> {
  const rows = (
    await db.prepare('SELECT * FROM governance_actions').all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/** The newest governance action plus its thread slug, for the homepage hero preview. */
export interface LatestGovernanceAction {
  action: GovernanceAction;
  slug: string;
}

/**
 * Returns the single newest titled governance action with a live topic, for the
 * homepage hero card. One indexed LIMIT 1 query joined to topics for the thread
 * slug; ordered by exact on-chain submission time (newest first), then submission
 * epoch and discovery time as fallbacks while submitted_at is still null. Null
 * when none exist yet (fresh deploy / local dev without sync).
 */
export async function getLatestGovernanceAction(db: D1Database): Promise<LatestGovernanceAction | null> {
  const row = await db
    .prepare(
      `SELECT ga.*, t.slug AS slug
         FROM governance_actions ga
         JOIN topics t ON t.id = ga.topic_id
        WHERE t.deleted = 0 AND ga.title IS NOT NULL
        ORDER BY ga.submitted_at IS NULL, ga.submitted_at DESC, ga.submitted_epoch DESC, ga.created_at DESC
        LIMIT 1`,
    )
    .first<GovernanceActionRow & { slug: string }>();
  return row ? { action: rowToGovernanceAction(row), slug: row.slug } : null;
}

// Newest titled candidates we consider for the vote-ringed hero. The hero is
// almost always the newest few actions, so this cap avoids the previous plan
// that walked the full submission-time ordering while evaluating a correlated
// COUNT per row. Beyond ~30 the action would be too old to headline anyway; a
// null return falls through to the plain "newest action" hero.
const HERO_CANDIDATE_LIMIT = 30;

/**
 * The newest governance action that already has at least `minVoters` recorded
 * DRep votes, for the homepage hero's ring of real voter pills. Same visibility
 * filter and ordering as getLatestGovernanceAction; a fresh action whose pill
 * ring would be empty is skipped (the card and its six pills describe the same
 * action, so a half-empty ring is never shown). Returns null when none of the
 * top HERO_CANDIDATE_LIMIT titled actions qualifies, leaving the caller on the
 * decorative fallback hero.
 *
 * Implementation: fetch the newest N titled candidates and count their DRep
 * votes in a single batched follow-up, then pick the first winner in JS. This
 * replaces a correlated per-row COUNT in the ORDER BY that scanned tens of
 * thousands of drep_votes rows on every anonymous homepage hit.
 */
export async function getLatestActionWithVotes(
  db: D1Database,
  opts: { minVoters: number },
): Promise<LatestGovernanceAction | null> {
  const min = Math.max(opts.minVoters, 1);
  const candidates = (
    await db
      .prepare(
        `SELECT ga.*, t.slug AS slug
           FROM governance_actions ga
           JOIN topics t ON t.id = ga.topic_id
          WHERE t.deleted = 0 AND ga.title IS NOT NULL
          ORDER BY ga.submitted_at IS NULL, ga.submitted_at DESC, ga.submitted_epoch DESC, ga.created_at DESC
          LIMIT ?`,
      )
      .bind(HERO_CANDIDATE_LIMIT)
      .all<GovernanceActionRow & { slug: string }>()
  ).results ?? [];
  if (candidates.length === 0) return null;
  const counts = (
    await db
      .prepare(
        `SELECT ga_id, COUNT(*) AS n FROM drep_votes
          WHERE voter_role = 'DRep' AND ga_id IN (${sqlPlaceholders(candidates)})
          GROUP BY ga_id`,
      )
      .bind(...candidates.map((c) => c.id))
      .all<{ ga_id: string; n: number }>()
  ).results ?? [];
  const countByGa = new Map(counts.map((r) => [r.ga_id, r.n]));
  const winner = candidates.find((c) => (countByGa.get(c.id) ?? 0) >= min);
  return winner ? { action: rowToGovernanceAction(winner), slug: winner.slug } : null;
}

// D1 caps bound params at 100 per query; each id binds one placeholder, so this
// chunks even though a single notifications-page batch never realistically nears it.
const SLUG_CHUNK = 100;

/**
 * Batch-resolves each governance-action id to its forum-topic slug (null when
 * the action has no topic yet, or when that topic was deleted: the notification
 * keeps its place in the inbox and simply stops linking into a 404), for
 * hydrating notification links in one pass
 * (no N+1 per row). Used by the notifications inbox to link delegator DRep-vote
 * events to their action's thread (there is no standalone /ga/<id> route).
 */
export async function getGovernanceActionSlugsByIds(
  db: D1Database,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (ids.length === 0) return map;
  for (let i = 0; i < ids.length; i += SLUG_CHUNK) {
    const chunk = ids.slice(i, i + SLUG_CHUNK);
    const rows = (
      await db
        .prepare(
          // The deleted filter belongs in the ON, not the WHERE: it must null the
          // slug, not drop the row, so a deleted thread reads the same as no
          // thread and every requested id still comes back in the map.
          `SELECT g.id AS id, t.slug AS slug FROM governance_actions g
           LEFT JOIN topics t ON t.id = g.topic_id AND t.deleted = 0
           WHERE g.id IN (${sqlPlaceholders(chunk)})`,
        )
        .bind(...chunk)
        .all<{ id: string; slug: string | null }>()
    ).results ?? [];
    for (const row of rows) map.set(row.id, row.slug);
  }
  return map;
}

/**
 * Batch-resolves each governance-action id (the "<txHash>#<index>" key, never
 * the bech32 proposal_id) to its title, null when the action has no title yet,
 * absent from the map when there is no row at all. Used by the /ga/new
 * context handler to attach titles to the purpose-chain rows read live from
 * Koios (which know their own bech32 id, but not our stored title). Chunked
 * under D1's bound-param cap, one bind per id.
 */
export async function getGovernanceActionTitlesByIds(
  db: D1Database,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (ids.length === 0) return map;
  for (const chunk of chunked(ids, D1_MAX_BINDS)) {
    const rows = (
      await db
        .prepare(`SELECT id, title FROM governance_actions WHERE id IN (${sqlPlaceholders(chunk)})`)
        .bind(...chunk)
        .all<{ id: string; title: string | null }>()
    ).results ?? [];
    for (const row of rows) map.set(row.id, row.title);
  }
  return map;
}

/** Batch-loads governance actions by topic id (no N+1 when rendering a list). */
export async function getGovernanceActionsByTopicIds(
  db: D1Database,
  topicIds: string[],
): Promise<Map<string, GovernanceAction>> {
  if (topicIds.length === 0) return new Map();

  const placeholders = sqlPlaceholders(topicIds);
  const rows = (
    await db
      .prepare(`SELECT * FROM governance_actions WHERE topic_id IN (${placeholders})`)
      .bind(...topicIds)
      .all<GovernanceActionRow>()
  ).results ?? [];

  const map = new Map<string, GovernanceAction>();
  for (const row of rows) {
    if (row.topic_id) map.set(row.topic_id, rowToGovernanceAction(row));
  }
  return map;
}

// ORDER BY fragment (plus any bound params it needs) per sort mode. The fragments are
// constant strings chosen by a fixed switch over the GovSort union (never user input), so
// interpolating them is injection-safe; all actual values stay bound. Every mode ends with
// topic_id so equal-key ties are deterministic. Sort never filters now (the status filter
// does); the closing tiebreak just sinks terminal actions to the bottom.
function govPageOrderBy(sort: GovSort): { orderBy: string; orderBinds: string[] } {
  switch (sort) {
    case 'new':
      // Exact on-chain submission time first (newest); submitted_at IS NULL puts
      // not-yet-backfilled rows last, where they fall back to epoch order.
      return { orderBy: 'ga.submitted_at IS NULL, ga.submitted_at DESC, ga.submitted_epoch DESC, ga.topic_id ASC', orderBinds: [] };
    case 'old':
      // Reverse of 'new': oldest submission first. submitted_at IS NULL still puts
      // not-yet-backfilled rows last, where they fall back to ascending epoch order.
      // Under ASC, SQLite sorts NULL epochs first, so an explicit IS NULL keeps
      // not-yet-known epochs at the bottom.
      return { orderBy: 'ga.submitted_at IS NULL, ga.submitted_at ASC, ga.submitted_epoch IS NULL, ga.submitted_epoch ASC, ga.topic_id ASC', orderBinds: [] };
    case 'closing':
      // Open actions first (terminal ones have no time left), then soonest expiry, nulls
      // last. The CASE binds the same terminal set used by the status filter, so "terminal"
      // has one definition across ordering and filtering.
      return {
        orderBy: `CASE WHEN ga.status IN (${sqlPlaceholders([...TERMINAL_STATUSES])}) THEN 1 ELSE 0 END, ga.expiry_epoch IS NULL, ga.expiry_epoch ASC, ga.topic_id ASC`,
        orderBinds: [...TERMINAL_STATUSES],
      };
    case 'ratified':
      // Most recently decided first. decided_epoch DESC already sinks NULL (open) rows to
      // the bottom in SQLite, so open actions land last without an extra clause.
      return { orderBy: 'ga.decided_epoch DESC, ga.topic_id ASC', orderBinds: [] };
    default:
      // trending (default): the cron-materialized score drives it; submitted_epoch then
      // topic_id break ties. NULL scores (not yet refreshed) sort last under DESC.
      return { orderBy: 'ga.trending_score DESC, ga.submitted_epoch DESC, ga.topic_id ASC', orderBinds: [] };
  }
}

/**
 * One page of governance-action topic ids for the list view, ordered and sliced in the
 * database so the hot path is O(page size), not O(all actions). Inner-joins topics to
 * actions (an action with no live, non-deleted topic in this category is never listed,
 * matching the old in-memory filter), orders per the sort mode (trending reads the
 * cron-materialized trending_score; the others read raw lifecycle-epoch columns), and
 * returns the page's topic ids plus the full matching count for pagination. The status
 * filter (open/decided/all) narrows both the page and the count; sort only orders.
 *
 * The caller hydrates the ids with getTopicsByIds + getGovernanceActionsByTopicIds (two
 * batched IN queries, no N+1). limit is clamped to [1,100]; offset to >= 0.
 */
export async function getGovernanceActionTopicIdsPage(
  db: D1Database,
  opts: { categorySlug: string; sort: GovSort; status?: GovStatus; limit: number; offset: number; type?: string | null },
): Promise<{ topicIds: string[]; total: number }> {
  const limit = Math.min(Math.max(opts.limit, 1), 100);
  const offset = Math.max(opts.offset, 0);

  // Status filter: 'open' and 'decided' narrow by lifecycle; 'all' (default) leaves the
  // query unchanged. The status sets are bound (spread from the shared constants), so the
  // SQL and the badge lifecycle cannot drift. Applied to BOTH the list and count queries.
  const status = opts.status ?? 'all';
  const statusBinds =
    status === 'open' ? [...OPEN_STATUSES] : status === 'decided' ? [...TERMINAL_STATUSES] : [];
  const statusFilter = statusBinds.length ? ` AND ga.status IN (${sqlPlaceholders(statusBinds)})` : '';

  // Optional single-type filter, bound (never interpolated).
  const typeBinds = opts.type ? [opts.type] : [];
  const typeFilter = opts.type ? ' AND ga.type = ?' : '';

  const base =
    'FROM governance_actions ga JOIN topics t ON t.id = ga.topic_id ' +
    `WHERE t.category_slug = ? AND t.deleted = 0${statusFilter}${typeFilter}`;

  // The order fragment may carry its own binds (the closing tiebreak's terminal set); they
  // sit after the WHERE binds and before limit/offset on the list query only. The count
  // query has no ORDER BY, so it binds just the WHERE params.
  const { orderBy, orderBinds } = govPageOrderBy(opts.sort);

  const [idResult, countRow] = await Promise.all([
    db
      .prepare(`SELECT ga.topic_id AS topic_id ${base} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .bind(opts.categorySlug, ...statusBinds, ...typeBinds, ...orderBinds, limit, offset)
      .all<{ topic_id: string }>(),
    db
      .prepare(`SELECT COUNT(*) AS n ${base}`)
      .bind(opts.categorySlug, ...statusBinds, ...typeBinds)
      .first<{ n: number }>(),
  ]);

  return { topicIds: (idResult.results ?? []).map((r) => r.topic_id), total: countRow?.n ?? 0 };
}

/**
 * Writes precomputed trending scores in one atomic batch (no-op when empty). Driven by
 * the gov-sync cron's only-changed refresh, so the usual batch is small; the first run
 * after a deploy writes the whole (low-hundreds) backlog in a single batch.
 */
export async function batchUpdateTrendingScores(
  db: D1Database,
  updates: readonly { id: string; score: number }[],
): Promise<void> {
  if (updates.length === 0) return;
  await db.batch(
    updates.map((u) =>
      db.prepare('UPDATE governance_actions SET trending_score = ? WHERE id = ?').bind(u.score, u.id),
    ),
  );
}

/**
 * Attempt-clock column per governance_actions backfill that rotates its
 * candidates. Each backfill has its own clock, so a failure in one pass never
 * rests an action for another.
 */
const BACKFILL_ATTEMPT_COLUMNS = {
  votedPower: 'voted_power_attempted_at',
  thresholds: 'thresholds_attempted_at',
  finalizedVotes: 'votes_backfill_attempted_at',
} as const;

export type GovernanceBackfill = keyof typeof BACKFILL_ATTEMPT_COLUMNS;

/**
 * The candidate filter and ordering shared by the rotating backfills: an action
 * attempted after the bound retry-before timestamp (unix ms) is left out, and
 * never-attempted actions come first, so one Koios cannot answer for is retried
 * once per window instead of on every tick, and a pile of those can never fill
 * the whole limit ahead of actions that would succeed. Binds one parameter.
 */
function backfillRotation(backfill: GovernanceBackfill): { where: string; orderBy: string } {
  const column = BACKFILL_ATTEMPT_COLUMNS[backfill];
  return {
    where: `(${column} IS NULL OR ${column} <= ?)`,
    orderBy: `ORDER BY ${column} ASC NULLS FIRST, id`,
  };
}

/** Stamps a backfill attempt at an action, the clock its candidate query's retry window runs on. */
export async function markBackfillAttempt(
  db: D1Database,
  backfill: GovernanceBackfill,
  id: string,
  attemptedAt: number,
): Promise<void> {
  await db
    .prepare(`UPDATE governance_actions SET ${BACKFILL_ATTEMPT_COLUMNS[backfill]} = ? WHERE id = ?`)
    .bind(attemptedAt, id)
    .run();
}

/**
 * Terminal actions still missing power data: the turnout sum (drep_voted_power),
 * the per-option power buckets (drep_yes_power), the eligible SPO stake
 * (spo_eligible_power), or the default-option power buckets
 * (drep_always_abstain_power), or the ratification No side (drep_no_side_power).
 * Active/pending actions get these from the normal tally, so they are excluded
 * here. Re-fetching the summary also corrects any older SPO power that predates
 * the active/passive split, and any spo_eligible_power written before the
 * always-no-confidence double count was removed from that sum. The last two
 * clauses each re-queue every terminal action exactly once when their column is
 * first introduced (draining at the backfill's existing per-run budget). Bounded
 * by `limit` so a cron tick stays within Koios/subrequest budgets, and rotated
 * by `retryBefore` (unix ms) as described at backfillRotation.
 *
 * Caveat: for an action decided long ago this writes today's Koios figures, which
 * can contradict the frozen percentage (see bucketsReproduceTally). The row mapper
 * drops such columns on read. Do not add a new bucket column to this re-queue for
 * terminal actions, capture it at tally time.
 */
export async function getActionsNeedingVotedPower(
  db: D1Database,
  limit: number,
  retryBefore: number,
): Promise<GovernanceAction[]> {
  const rotation = backfillRotation('votedPower');
  const rows = (
    await db
      .prepare(
        `SELECT * FROM governance_actions
         WHERE proposal_id IS NOT NULL
           AND (drep_voted_power IS NULL OR drep_yes_power IS NULL OR spo_eligible_power IS NULL
                OR drep_always_abstain_power IS NULL OR drep_no_side_power IS NULL)
           AND status NOT IN ('active', 'pending')
           AND ${rotation.where}
         ${rotation.orderBy}
         LIMIT ?`,
      )
      .bind(retryBefore, limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/** A governance topic plus the fields needed to derive its submission time. */
export interface GovTopicSubmittedAt {
  topicId: string;
  submittedEpoch: number;
  /** Exact on-chain submission time (unix ms), when the sync has stored it. */
  submittedAt: number | null;
  createdAt: number;
  /**
   * The opening (mirror) post's date, or null for a topic with no opening post.
   * Read separately from the topic's own date because the two can disagree: a
   * run that stamped a vote-rationale cross-post instead of the mirror post
   * left the topic at its target while the mirror post kept the old date.
   */
  openingPostAt: number | null;
}

/**
 * Governance topics with a known submission epoch, for the post-date backfill.
 * Sweeps our own tables (not the live Koios list), so the whole backlog is
 * covered, including terminal actions Koios may no longer return. Replied
 * topics are included; the correction recomputes last_post_at from the posts
 * themselves, so no reply data is needed here. Bounded by `limit`.
 */
export async function getGovTopicsForSubmittedAtBackfill(
  db: D1Database,
  limit: number,
): Promise<GovTopicSubmittedAt[]> {
  const rows = (
    await db
      .prepare(
        `SELECT t.id AS topicId, ga.submitted_epoch AS submittedEpoch, ga.submitted_at AS submittedAt,
                t.created_at AS createdAt,
                (SELECT p.created_at FROM posts p
                  WHERE p.topic_id = t.id AND p.author_id = t.author_id AND p.parent_post_id IS NULL
                  ORDER BY p.created_at ASC LIMIT 1) AS openingPostAt
         FROM topics t
         JOIN governance_actions ga ON ga.topic_id = t.id
         WHERE t.source = 'governance' AND ga.submitted_epoch IS NOT NULL
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovTopicSubmittedAt>()
  ).results ?? [];
  return rows;
}

/**
 * Governance actions whose stored title differs from their topic's title: the topic
 * kept a discovery-time fallback while the action later got the real anchor title
 * (the anchor failed at discovery and was re-fetched, or an older backfill updated
 * only the action row). The topic-title reconciliation sweep reads these and syncs
 * the topic + opening post. Excludes rows with a null action title (only a fallback
 * exists, nothing to sync) and deleted topics. `t.title IS NOT ga.title` is the
 * null-safe inequality (action title is already non-null here).
 */
export async function getGovActionsWithStaleTopicTitle(db: D1Database, limit: number): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare(
        `SELECT ga.* FROM governance_actions ga
         JOIN topics t ON t.id = ga.topic_id
         WHERE t.source = 'governance' AND t.deleted = 0 AND ga.title IS NOT NULL AND t.title IS NOT ga.title
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Governance actions without an abstract that have a live thread, each with the
 * stored Markdown of its opening post (null when the thread has none). Feeds the
 * opening-post reconcile for actions whose anchor yielded no abstract.
 */
export async function getGovActionsWithoutAbstract(
  db: D1Database,
  limit: number,
): Promise<{ action: GovernanceAction; openerMd: string | null }[]> {
  const rows = (
    await db
      .prepare(
        `SELECT ga.*,
           (SELECT p.body_md FROM posts p
             WHERE p.topic_id = t.id AND ${OPENING_POST_MATCH}
             ORDER BY p.created_at ASC LIMIT 1) AS opener_md
         FROM governance_actions ga
         JOIN topics t ON t.id = ga.topic_id
         WHERE t.source = 'governance' AND t.deleted = 0 AND ga.abstract IS NULL
         LIMIT ?`,
      )
      .bind(limit)
      .all<GovernanceActionRow & { opener_md: string | null }>()
  ).results ?? [];
  return rows.map((r) => ({ action: rowToGovernanceAction(r), openerMd: r.opener_md }));
}

/** The power fields the backfill sets: turnout sum plus per-option DRep/SPO buckets
    plus the default-option (always-abstain / always-no-confidence) buckets.
    All optional; an omitted field writes null. The default-option fields are raw
    lovelace strings (not run through powerNum), see GovernanceAction. */
export interface VotePowerFields {
  votedPower?: number | null;
  drepYesPower?: number | null;
  drepNoPower?: number | null;
  drepAbstainPower?: number | null;
  spoYesPower?: number | null;
  spoNoPower?: number | null;
  spoAbstainPower?: number | null;
  spoEligiblePower?: number | null;
  drepAlwaysAbstainPower?: string | null;
  drepAlwaysNoConfidencePower?: string | null;
  spoAlwaysAbstainPower?: string | null;
  spoAlwaysNoConfidencePower?: string | null;
  drepNoSidePower?: string | null;
  spoNoSidePower?: string | null;
}

/** Surgically sets the power columns for one action (leaves status/tally/pct untouched). */
export async function updateVotedPower(db: D1Database, id: string, p: VotePowerFields): Promise<void> {
  await db
    .prepare(
      `UPDATE governance_actions
         SET drep_voted_power = ?,
             drep_yes_power = ?, drep_no_power = ?, drep_abstain_power = ?,
             spo_yes_power = ?, spo_no_power = ?, spo_abstain_power = ?, spo_eligible_power = ?,
             drep_always_abstain_power = ?, drep_always_no_confidence_power = ?,
             spo_always_abstain_power = ?, spo_always_no_confidence_power = ?,
             drep_no_side_power = ?, spo_no_side_power = ?
       WHERE id = ?`,
    )
    .bind(
      p.votedPower ?? null,
      p.drepYesPower ?? null,
      p.drepNoPower ?? null,
      p.drepAbstainPower ?? null,
      p.spoYesPower ?? null,
      p.spoNoPower ?? null,
      p.spoAbstainPower ?? null,
      p.spoEligiblePower ?? null,
      p.drepAlwaysAbstainPower ?? null,
      p.drepAlwaysNoConfidencePower ?? null,
      p.spoAlwaysAbstainPower ?? null,
      p.spoAlwaysNoConfidencePower ?? null,
      p.drepNoSidePower ?? null,
      p.spoNoSidePower ?? null,
      id,
    )
    .run();
}

/**
 * Actions the metadata backfill should (re-)read an anchor for: either their
 * stored metadata predates the current extractor (meta_version < current), OR
 * their last anchor fetch did not succeed (anchor_status != 'ok'). The second
 * arm is what self-heals an anchor that was momentarily unreachable at discovery:
 * such a row is stamped at the current version with empty metadata, so the
 * version check alone would never revisit it. Rows that have failed
 * re-extraction maxAttempts times are excluded: their anchor is treated as
 * permanently dead so the backfill stops retrying it every run. Actions still
 * waiting for their thread (topic_id IS NULL) are excluded too: createDeferredGovTopics
 * re-reads those anchors itself, and a second reader would fetch the same document
 * twice per run and double-spend the shared meta_attempts budget.
 */
export async function getActionsNeedingMetaReextract(
  db: D1Database,
  currentVersion: number,
  limit: number,
  maxAttempts: number,
): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare(
        `SELECT * FROM governance_actions
         WHERE anchor_url IS NOT NULL AND topic_id IS NOT NULL
           AND (meta_version < ? OR anchor_status != 'ok') AND meta_attempts < ?
         LIMIT ?`,
      )
      .bind(currentVersion, maxAttempts, limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Actions discovered without a thread yet: the anchor was unreadable at
 * discovery, so opening the thread (and freezing its title-derived slug on a
 * fallback title) was deferred.
 */
export async function getActionsAwaitingTopic(db: D1Database, limit: number): Promise<GovernanceAction[]> {
  const rows = (
    await db
      .prepare('SELECT * FROM governance_actions WHERE topic_id IS NULL LIMIT ?')
      .bind(limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/**
 * Attaches a freshly created topic to its action, as a prepared statement so it
 * commits in the same batch as the topic and its first post. The topic_id guard
 * makes a concurrent second run a no-op instead of a silent re-point.
 */
export function buildAttachActionTopic(db: D1Database, id: string, topicId: string): D1PreparedStatement {
  return db
    .prepare('UPDATE governance_actions SET topic_id = ? WHERE id = ? AND topic_id IS NULL')
    .bind(topicId, id);
}

/** Records one failed metadata re-extraction attempt; drives the give-up cap. */
export async function incrementActionMetaAttempts(db: D1Database, id: string): Promise<void> {
  await db
    .prepare('UPDATE governance_actions SET meta_attempts = meta_attempts + 1 WHERE id = ?')
    .bind(id)
    .run();
}

/**
 * Count of actions the metadata backfill has permanently given up on: stale
 * metadata with an anchor, but maxAttempts failed re-extractions. These drop out
 * of getActionsNeedingMetaReextract and would otherwise be invisible, so the
 * status page surfaces the count.
 */
export async function countGivenUpMetaActions(
  db: D1Database,
  currentVersion: number,
  maxAttempts: number,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM governance_actions
       WHERE anchor_url IS NOT NULL AND (meta_version < ? OR anchor_status != 'ok') AND meta_attempts >= ?`,
    )
    .bind(currentVersion, maxAttempts)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Finalised actions whose full per-voter vote list has never been synced
 * (votes_synced_at IS NULL) and that have a proposal id to query. Active/pending
 * actions are covered by the live vote sync, so they are excluded here. Bounded
 * by `limit` so a cron tick stays within Koios/subrequest budgets, and rotated by
 * `retryBefore` (unix ms) as described at backfillRotation.
 */
export async function getActionsNeedingVoteBackfill(
  db: D1Database,
  limit: number,
  retryBefore: number,
): Promise<GovernanceAction[]> {
  const rotation = backfillRotation('finalizedVotes');
  const rows = (
    await db
      .prepare(
        `SELECT * FROM governance_actions
         WHERE status NOT IN ('active', 'pending')
           AND proposal_id IS NOT NULL AND votes_synced_at IS NULL
           AND ${rotation.where}
         ${rotation.orderBy}
         LIMIT ?`,
      )
      .bind(retryBefore, limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/** Marks an action's per-voter vote list as fully synced as of `now` (ms). */
export async function markVotesSynced(db: D1Database, id: string, now: number): Promise<void> {
  await db.prepare('UPDATE governance_actions SET votes_synced_at = ? WHERE id = ?').bind(now, id).run();
}

/**
 * Terminal actions (Info actions excluded, they have no on-chain threshold) whose
 * frozen threshold snapshot is missing or predates `version`. Drives the one-time
 * backfill that fills the CC quorum gate for pre-existing actions. Bounded by `limit`
 * and rotated by `retryBefore` (unix ms) as described at backfillRotation.
 */
export async function getActionsNeedingThresholdSnapshot(
  db: D1Database,
  version: number,
  limit: number,
  retryBefore: number,
): Promise<GovernanceAction[]> {
  const rotation = backfillRotation('thresholds');
  const rows = (
    await db
      .prepare(
        `SELECT * FROM governance_actions
         WHERE status NOT IN ('active', 'pending')
           AND type != 'InfoAction'
           AND (thresholds_json IS NULL
                OR json_extract(thresholds_json, '$.v') IS NULL
                OR json_extract(thresholds_json, '$.v') < ?)
           AND ${rotation.where}
         ${rotation.orderBy}
         LIMIT ?`,
      )
      .bind(version, retryBefore, limit)
      .all<GovernanceActionRow>()
  ).results ?? [];
  return rows.map(rowToGovernanceAction);
}

/** Writes an action's frozen threshold snapshot (json + the epoch it was evaluated for). */
export async function updateThresholdSnapshot(
  db: D1Database,
  u: { id: string; thresholdsJson: string | null; thresholdsEpoch: number | null },
): Promise<void> {
  await db
    .prepare('UPDATE governance_actions SET thresholds_json = ?, thresholds_epoch = ? WHERE id = ?')
    .bind(u.thresholdsJson, u.thresholdsEpoch, u.id)
    .run();
}

/** A gov_status feed event whose time can be re-derived from its action's epoch. */
export interface GovStatusEventTime {
  id: string;
  decidedEpoch: number;
  createdAt: number;
}

/**
 * gov_status feed events whose stored time should be re-derived from the on-chain
 * epoch boundary: the event marks the action's CURRENT terminal status, so the
 * action's single decided_epoch IS this transition's epoch. Older transitions of
 * the same action (e.g. a prior 'ratified' before it enacted) are excluded, since
 * their epoch is not recoverable from decided_epoch; they keep their detection
 * time. Drives backfillGovStatusTimes. Bounded by `limit`.
 */
export async function getGovStatusEventsForTimeFix(db: D1Database, limit: number): Promise<GovStatusEventTime[]> {
  const rows = (
    await db
      .prepare(
        `SELECT a.id AS id, ga.decided_epoch AS decidedEpoch, a.created_at AS createdAt
           FROM activity a
           JOIN governance_actions ga ON ga.topic_id = a.topic_id
          WHERE a.type = 'gov_status'
            AND ga.decided_epoch IS NOT NULL
            AND json_extract(a.payload, '$.to') = ga.status
          LIMIT ?`,
      )
      .bind(limit)
      .all<GovStatusEventTime>()
  ).results ?? [];
  return rows;
}

/** Sets one activity event's created_at (used by the gov_status time backfill). */
export async function updateActivityCreatedAt(db: D1Database, id: string, createdAt: number): Promise<void> {
  await db.prepare('UPDATE activity SET created_at = ? WHERE id = ?').bind(createdAt, id).run();
}

/** A governance action by the same proposer, with the topic slug for linking. */
export interface RelatedActionRow {
  id: string;
  title: string | null;
  type: string;
  status: string;
  topic_slug: string;
}

/**
 * Other governance actions from the same proposer (return_address) for the
 * detail-page sidebar, most recent first, excluding the current action. Only
 * actions that have a live forum topic (so they are linkable): a deleted thread
 * would render a row pointing at a 404. Returns [] when the action has no
 * proposer, since a null return_address relates to nothing.
 *
 * Type is deliberately not a relatedness signal: with only seven action types,
 * two actions sharing a type (say, two unrelated treasury withdrawals) say
 * nothing about being about the same thing. Proposer is the meaningful link.
 */
export async function getRelatedActions(
  db: D1Database,
  opts: { excludeId: string; returnAddress: string | null; limit?: number },
): Promise<RelatedActionRow[]> {
  if (opts.returnAddress === null) return [];
  const limit = Math.min(Math.max(opts.limit ?? 6, 1), 20);
  return (
    await db
      .prepare(
        `SELECT g.id AS id, g.title AS title, g.type AS type, g.status AS status, t.slug AS topic_slug
         FROM governance_actions g
         JOIN topics t ON t.id = g.topic_id
         WHERE g.return_address = ? AND g.id != ? AND t.deleted = 0
         ORDER BY g.submitted_epoch DESC
         LIMIT ?`,
      )
      .bind(opts.returnAddress, opts.excludeId, limit)
      .all<RelatedActionRow>()
  ).results ?? [];
}

/** One pickable comparison target for the voting-trend overlay. */
export interface CompareCandidateRow {
  id: string;
  title: string | null;
  type: string;
  status: string;
  topic_slug: string;
  expiry_epoch: number | null;
  decided_epoch: number | null;
}

/**
 * Binds for comparableActionSql, in the order its placeholders appear. Spread this
 * into .bind() at the position the fragment sits in the statement.
 */
export const COMPARABLE_BINDS: readonly string[] = [...TERMINAL_STATUSES];

/**
 * The one definition of "this action can be compared against". Three halves, each
 * mirroring something the chart actually needs:
 * voting is over by the canonical lifecycle set (not a decided_epoch proxy, which
 * is only a data field that happens to correlate), the action has at least one live,
 * timestamped YES vote the trend can draw as a rising step, and at least one stored
 * final pct for the curve to end on. computeVoteTrendSeries drops any body whose yes
 * weight is zero or whose final pct is null, so without those last two an eligible
 * action would render an empty overlay and a misleading note. CC votes carry no
 * voted_power by design, so a CC-only trend is admitted explicitly rather than
 * filtered out by a DRep-shaped gate. The picker query and the ?compare= resolver
 * both build on this, so a hand-typed URL cannot reach an action the picker would
 * not offer.
 */
export function comparableActionSql(alias = 'g'): string {
  return `${alias}.status IN (${sqlPlaceholders(COMPARABLE_BINDS)})
     AND (${alias}.drep_yes_pct IS NOT NULL OR ${alias}.spo_yes_pct IS NOT NULL OR ${alias}.cc_yes_pct IS NOT NULL)
     AND EXISTS (
       SELECT 1 FROM drep_votes v
       WHERE v.ga_id = ${alias}.id
         AND v.vote = 'Yes'
         AND v.block_time IS NOT NULL
         AND ${liveVoteSql('v')}
         AND (v.voted_power IS NOT NULL OR v.voter_role = 'ConstitutionalCommittee')
     )`;
}

/** Comparable actions, same type first, newest first within each group. */
export async function getCompareCandidates(
  db: D1Database,
  opts: { excludeId: string; type: string; limit?: number },
): Promise<CompareCandidateRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 6, 1), 20);
  return (
    await db
      .prepare(
        `SELECT g.id AS id, g.title AS title, g.type AS type, g.status AS status, t.slug AS topic_slug,
                g.expiry_epoch AS expiry_epoch, g.decided_epoch AS decided_epoch
         FROM governance_actions g
         JOIN topics t ON t.id = g.topic_id
         WHERE t.deleted = 0
           AND g.id != ?
           AND ${comparableActionSql('g')}
         ORDER BY (g.type = ?) DESC, g.submitted_epoch DESC, g.id ASC
         LIMIT ?`,
      )
      .bind(opts.excludeId, ...COMPARABLE_BINDS, opts.type, limit)
      .all<CompareCandidateRow>()
  ).results ?? [];
}

/** The fields the trend overlay needs from a compared action, plus its identity. */
export interface CompareAction {
  id: string;
  title: string | null;
  type: string;
  status: string;
  topicSlug: string;
  submittedEpoch: number | null;
  expiryEpoch: number | null;
  decidedEpoch: number | null;
  ratifiedEpoch: number | null;
  drepYesPct: number | null;
  spoYesPct: number | null;
  ccYesPct: number | null;
  /** Tally buckets for the explicit no share, null when they drifted from the pct. */
  drepYesPower: number | null;
  drepNoPower: number | null;
  drepNoSidePower: string | null;
  spoYesPower: number | null;
  spoNoPower: number | null;
  spoNoSidePower: string | null;
}

/**
 * Looks a comparison target up by topic slug, gated by the SAME eligibility rule the
 * picker uses. The slug and not the action id, because ids carry a `#index` suffix
 * that would have to be escaped in every href.
 */
export async function getCompareActionBySlug(db: D1Database, slug: string): Promise<CompareAction | null> {
  const r = await db
    .prepare(
      `SELECT g.id, g.title, g.type, g.status, g.submitted_epoch, g.expiry_epoch, g.decided_epoch, g.ratified_epoch,
              g.drep_yes_pct, g.spo_yes_pct, g.cc_yes_pct, t.slug AS topic_slug,
              g.drep_yes_power, g.drep_no_power, g.drep_no_side_power,
              g.spo_yes_power, g.spo_no_power, g.spo_no_side_power
       FROM governance_actions g
       JOIN topics t ON t.id = g.topic_id
       WHERE t.slug = ? AND t.deleted = 0
         AND ${comparableActionSql('g')}`,
    )
    .bind(slug, ...COMPARABLE_BINDS)
    .first<{
      id: string;
      title: string | null;
      type: string;
      status: string;
      submitted_epoch: number | null;
      expiry_epoch: number | null;
      decided_epoch: number | null;
      ratified_epoch: number | null;
      drep_yes_pct: number | null;
      spo_yes_pct: number | null;
      cc_yes_pct: number | null;
      topic_slug: string;
      drep_yes_power: number | null;
      drep_no_power: number | null;
      drep_no_side_power: string | null;
      spo_yes_power: number | null;
      spo_no_power: number | null;
      spo_no_side_power: string | null;
    }>();
  if (!r) return null;
  // Same rule as withoutDriftedBuckets: amounts that contradict the frozen pct are dropped.
  const drift = driftedBodies({
    type: r.type,
    drepYesPct: r.drep_yes_pct, drepYesPower: r.drep_yes_power, drepNoSidePower: r.drep_no_side_power,
    spoYesPct: r.spo_yes_pct, spoYesPower: r.spo_yes_power, spoNoSidePower: r.spo_no_side_power,
  });
  return {
    id: r.id,
    title: r.title,
    type: r.type,
    status: r.status,
    topicSlug: r.topic_slug,
    submittedEpoch: r.submitted_epoch,
    expiryEpoch: r.expiry_epoch,
    decidedEpoch: r.decided_epoch,
    ratifiedEpoch: r.ratified_epoch,
    drepYesPct: r.drep_yes_pct,
    spoYesPct: r.spo_yes_pct,
    ccYesPct: r.cc_yes_pct,
    drepYesPower: drift.drep ? null : r.drep_yes_power,
    drepNoPower: drift.drep ? null : r.drep_no_power,
    drepNoSidePower: drift.drep ? null : r.drep_no_side_power,
    spoYesPower: drift.spo ? null : r.spo_yes_power,
    spoNoPower: drift.spo ? null : r.spo_no_power,
    spoNoSidePower: drift.spo ? null : r.spo_no_side_power,
  };
}

/** Updates an action's extracted metadata fields and bumps its meta_version. */
export async function updateActionMetadata(
  db: D1Database,
  id: string,
  m: {
    title: string | null;
    abstract: string | null;
    rationaleHtml: string | null;
    authors: string[] | null;
    references: AnchorReference[] | null;
    metaVersion: number;
  },
  /** Statements committed in the same batch, e.g. the Proposal Drafts link. */
  extra: D1PreparedStatement[] = [],
): Promise<void> {
  // Only ever called after a successful, hash-verified extraction, so the row
  // settles as anchor_status 'ok'. This is essential for rows recovered from a
  // failed fetch: without it they keep anchor_status != 'ok' and the retry
  // predicate would re-fetch them on every run forever. A successful extract also
  // clears meta_attempts so a future version bump starts this row's retry budget
  // fresh (a past dead spell must not count against it).
  const update = db
    .prepare(
      "UPDATE governance_actions SET title = ?, abstract = ?, rationale_html = ?, authors = ?, references_json = ?, anchor_status = 'ok', meta_version = ?, meta_attempts = 0 WHERE id = ?",
    )
    .bind(
      m.title,
      m.abstract,
      m.rationaleHtml,
      m.authors ? JSON.stringify(m.authors) : null,
      m.references ? JSON.stringify(m.references) : null,
      m.metaVersion,
      id,
    );
  await db.batch([update, ...extra]);
}

// The tally + pct + epoch fields a sync writes: a subset of GovernanceAction, so
// the field list lives in exactly one place (no drift with tallyFields()).
export type GovernanceTally = Pick<
  GovernanceAction,
  | 'drepYes' | 'drepNo' | 'drepAbstain'
  | 'spoYes' | 'spoNo' | 'spoAbstain'
  | 'ccYes' | 'ccNo' | 'ccAbstain'
  | 'drepYesPct' | 'drepNoPct' | 'spoYesPct' | 'spoNoPct' | 'ccYesPct' | 'ccNoPct'
  | 'drepVotedPower'
  | 'tallyEpoch'
> &
  // Per-option power is optional on the update so older callers/tests need not
  // supply it; tallyFields always does. Omitted means the column is left null.
  Partial<
    Pick<
      GovernanceAction,
      | 'drepYesPower' | 'drepNoPower' | 'drepAbstainPower'
      | 'spoYesPower' | 'spoNoPower' | 'spoAbstainPower' | 'spoEligiblePower'
      | 'drepAlwaysAbstainPower' | 'drepAlwaysNoConfidencePower'
      | 'spoAlwaysAbstainPower' | 'spoAlwaysNoConfidencePower'
      | 'drepNoSidePower' | 'spoNoSidePower'
    >
  >;

export type GovernanceTallyUpdate = GovernanceTally & {
  id: string;
  status: string;
  // Epoch the action was decided (terminal), or null while active/pending.
  decidedEpoch: number | null;
  // Epoch the action was ratified, from Koios proposal_list. Never erased by a
  // later null (see the COALESCE in the write below).
  ratifiedEpoch: number | null;
  tallySyncedAt: number;
  now: number;
  /** Frozen per-body threshold snapshot JSON + the epoch it was evaluated for. */
  thresholdsJson: string | null;
  thresholdsEpoch: number | null;
};

/**
 * Advances only the lifecycle status (and the decided epoch) of an action,
 * leaving the frozen tally untouched. Used by the ratified -> enacted re-check,
 * which derives the new status from the shared proposal_list. It also nulls
 * votes_synced_at, which queues one more per-voter vote pull
 * (backfillFinalizedVotes): a ratified action stays open to votes until the end
 * of its tally epoch, so the pull at the first freeze can miss votes cast later
 * in that epoch. Those votes do not count for the tally (ccTallyPct), but
 * belong in the action's vote list.
 */
export async function updateGovernanceActionStatus(
  db: D1Database,
  u: { id: string; status: string; decidedEpoch: number | null; ratifiedEpoch: number | null; now: number },
): Promise<void> {
  await db
    .prepare(
      `UPDATE governance_actions
         SET status = ?, decided_epoch = ?, ratified_epoch = COALESCE(?, ratified_epoch), last_synced_at = ?,
             votes_synced_at = NULL
       WHERE id = ?`,
    )
    .bind(u.status, u.decidedEpoch, u.ratifiedEpoch, u.now, u.id)
    .run();
}

/**
 * Updates the tally columns, pct columns, status, and sync timestamps in place.
 * Freezing (any non-active status) also nulls votes_synced_at, which re-queues
 * the action for one final per-voter vote pull (backfillFinalizedVotes); votes
 * cast between the last hourly vote sync and the freeze would be lost otherwise.
 */
export async function updateGovernanceTallyAndStatus(
  db: D1Database,
  u: GovernanceTallyUpdate,
): Promise<void> {
  await db
    .prepare(
      `UPDATE governance_actions
         SET status = ?, drep_yes = ?, drep_no = ?, drep_abstain = ?,
             spo_yes = ?, spo_no = ?, spo_abstain = ?,
             cc_yes = ?, cc_no = ?, cc_abstain = ?,
             drep_yes_power = ?, drep_no_power = ?, drep_abstain_power = ?,
             spo_yes_power = ?, spo_no_power = ?, spo_abstain_power = ?, spo_eligible_power = ?,
             drep_always_abstain_power = ?, drep_always_no_confidence_power = ?,
             spo_always_abstain_power = ?, spo_always_no_confidence_power = ?,
             drep_no_side_power = ?, spo_no_side_power = ?,
             drep_yes_pct = ?, drep_no_pct = ?, spo_yes_pct = ?, spo_no_pct = ?,
             cc_yes_pct = ?, cc_no_pct = ?,
             drep_voted_power = ?,
             tally_epoch = ?, decided_epoch = ?, ratified_epoch = COALESCE(?, ratified_epoch), tally_synced_at = ?, last_synced_at = ?,
             thresholds_json = ?, thresholds_epoch = ?,
             votes_synced_at = CASE WHEN ? = 'active' THEN votes_synced_at ELSE NULL END
       WHERE id = ?`,
    )
    .bind(
      u.status,
      u.drepYes,
      u.drepNo,
      u.drepAbstain,
      u.spoYes,
      u.spoNo,
      u.spoAbstain,
      u.ccYes,
      u.ccNo,
      u.ccAbstain,
      u.drepYesPower ?? null,
      u.drepNoPower ?? null,
      u.drepAbstainPower ?? null,
      u.spoYesPower ?? null,
      u.spoNoPower ?? null,
      u.spoAbstainPower ?? null,
      u.spoEligiblePower ?? null,
      u.drepAlwaysAbstainPower ?? null,
      u.drepAlwaysNoConfidencePower ?? null,
      u.spoAlwaysAbstainPower ?? null,
      u.spoAlwaysNoConfidencePower ?? null,
      u.drepNoSidePower ?? null,
      u.spoNoSidePower ?? null,
      u.drepYesPct,
      u.drepNoPct,
      u.spoYesPct,
      u.spoNoPct,
      u.ccYesPct,
      u.ccNoPct,
      u.drepVotedPower,
      u.tallyEpoch,
      u.decidedEpoch,
      u.ratifiedEpoch,
      u.tallySyncedAt,
      u.now,
      u.thresholdsJson,
      u.thresholdsEpoch,
      u.status,
      u.id,
    )
    .run();
}

/**
 * Fills ratified_epoch for rows that never had it (pre-column history), from the
 * proposal_list read the tally sync already makes every run. Rows with a value
 * are left alone, so a later Koios flake cannot blank a known epoch. Returns the
 * number of rows updated. Bounded by the 100-bind D1 limit via chunking.
 */
export async function backfillRatifiedEpochs(db: D1Database, lifecycle: Map<string, ProposalListRow>): Promise<number> {
  const candidates = [...lifecycle.entries()].filter(([, p]) => p.ratified_epoch != null);
  if (candidates.length === 0) return 0;
  let updated = 0;
  for (const batch of chunked(candidates, 40)) {
    const stmts = batch.map(([id, p]) =>
      db.prepare('UPDATE governance_actions SET ratified_epoch = ? WHERE id = ? AND ratified_epoch IS NULL').bind(p.ratified_epoch, id),
    );
    const results = await db.batch(stmts);
    for (const r of results) updated += r.meta.changes ?? 0;
  }
  return updated;
}
