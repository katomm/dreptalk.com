// Resolves vote references (a DRep, an SPO or a committee seat on one action)
// to the live vote behind them, for the vote reply write path, the reference
// card and the composer. Names, rationale bodies and the committee's winning
// ballot come from the same sources as the Votes tab, so a reply never names a
// voter or quotes a rationale differently from the list it was started from.
import type { VoteRefRole } from '../forum/voteReply.js';
import { voterDescriptor } from '../forum/author.js';
import { chunked, D1_MAX_BINDS, sqlPlaceholders } from '../db/sql.js';
import { liveVoteSql, type ActionVoterRow } from '../db/drepVotes.js';
import { getDrepsByIds } from '../db/dreps.js';
import { getPoolsByIds } from '../db/pools.js';
import { getUserByCcColdHex, getUserByDrepId, getUserByPoolId, type User } from '../db/users.js';
import type { GovernanceAction } from '../db/governance.js';
import { loadCcPositions } from './ccPositions.js';
import { positionsVoterAnchor, voteStatementPath } from './voteStatement.js';

export interface VoteRef {
  role: VoteRefRole;
  /** DRep id, pool id, or committee cold key hex. */
  key: string;
}

export interface VoteReplyTarget {
  role: VoteRefRole;
  key: string;
  /** drep_votes.voter_id of the vote, the hot credential for a committee ballot. */
  voterId: string;
  displayName: string;
  vote: string;
  metaHash: string | null;
  /** The rendered rationale, null when none is loaded. */
  bodyHtml: string | null;
  /** On chain, not a vote cast here that still waits for confirmation. */
  confirmed: boolean;
  /** False for a committee ballot the action's boundary does not count. Always true for DReps and SPOs. */
  counted: boolean;
  readHref: string;
}

export function voteRefKey(ref: VoteRef): string {
  return `${ref.role}:${ref.key}`;
}

/** Only a confirmed, counted vote with a loaded rationale can take a reply. */
export function isReplyable(t: VoteReplyTarget): boolean {
  return t.confirmed && t.bodyHtml !== null && t.counted;
}

interface VoteDbRow {
  voter_id: string;
  voter_role: string;
  voter_hex: string | null;
  vote: string;
  meta_hash: string | null;
  local_status: string | null;
  body_html: string | null;
}

// Votes plus their rationale bodies, the body source the Votes tab uses. Failed
// casts are left out, the Votes tab does not show them either. Like the tab, an
// empty body counts as no rationale (see drepSpoTargets).
async function readVotes(db: D1Database, gaId: string, voterIds: string[]): Promise<Map<string, VoteDbRow>> {
  const out = new Map<string, VoteDbRow>();
  for (const ids of chunked([...new Set(voterIds)], D1_MAX_BINDS - 1)) {
    const res = await db
      .prepare(
        `SELECT v.voter_id, v.voter_role, v.voter_hex, v.vote, v.meta_hash, v.local_status, r.body_html
           FROM drep_votes v
           LEFT JOIN action_rationale r ON r.ga_id = v.ga_id AND r.voter_id = v.voter_id
          WHERE v.ga_id = ? AND v.voter_id IN (${sqlPlaceholders(ids)}) AND ${liveVoteSql('v')}`,
      )
      .bind(gaId, ...ids)
      .all<VoteDbRow>();
    for (const r of res.results ?? []) out.set(r.voter_id, r);
  }
  return out;
}

const VOTER_ROLE: Record<'drep' | 'spo', string> = { drep: 'DRep', spo: 'SPO' };

async function drepSpoTargets(db: D1Database, ga: GovernanceAction, topicSlug: string, refs: VoteRef[]): Promise<VoteReplyTarget[]> {
  if (refs.length === 0) return [];
  const drepIds = refs.filter((r) => r.role === 'drep').map((r) => r.key);
  const poolIds = refs.filter((r) => r.role === 'spo').map((r) => r.key);
  const [votes, dreps, pools] = await Promise.all([
    readVotes(db, ga.id, refs.map((r) => r.key)),
    drepIds.length > 0 ? getDrepsByIds(db, drepIds) : Promise.resolve(new Map()),
    poolIds.length > 0 ? getPoolsByIds(db, poolIds) : Promise.resolve(new Map()),
  ]);
  const out: VoteReplyTarget[] = [];
  for (const ref of refs) {
    const role = ref.role as 'drep' | 'spo';
    const v = votes.get(ref.key);
    if (!v || v.voter_role !== VOTER_ROLE[role]) continue;
    const row: ActionVoterRow = {
      voter_id: v.voter_id, vote: v.vote, voting_power: null, hex: null, voter_hex: v.voter_hex, image_url: null, block_time: null,
    };
    const descriptor = role === 'spo' ? voterDescriptor(row, dreps, pools) : voterDescriptor(row, dreps);
    const slug = role === 'spo' ? pools.get(v.voter_id)?.slug : dreps.get(v.voter_id)?.slug;
    out.push({
      role, key: ref.key, voterId: v.voter_id, displayName: descriptor.displayName, vote: v.vote,
      metaHash: v.meta_hash, bodyHtml: v.body_html || null, confirmed: v.local_status == null, counted: true,
      readHref: voteStatementPath(role, slug ?? v.voter_id, topicSlug),
    });
  }
  return out;
}

// The Votes tab's fallback label for a committee seat without a known name.
function shortKey(seed: string): string {
  return `${seed.slice(0, 8)}…${seed.slice(-4)}`;
}

async function ccTargets(db: D1Database, ga: GovernanceAction, topicSlug: string, refs: VoteRef[]): Promise<VoteReplyTarget[]> {
  if (refs.length === 0) return [];
  const { ccRows, ccUncounted } = await loadCcPositions(db, ga);
  // Keyed by cold key. A rotated hot key still resolves to the seat's winning ballot.
  const ballots = new Map<string, { voterId: string; seed: string; displayName: string | null; vote: string; bodyHtml: string | null; counted: boolean }>();
  for (const r of ccRows) {
    if (r.voterId == null || r.vote == null) continue;
    ballots.set(r.coldKeyHex, { voterId: r.voterId, seed: r.hotKeyHex ?? r.coldKeyHex, displayName: r.displayName, vote: r.vote, bodyHtml: r.bodyHtml, counted: true });
  }
  for (const r of ccUncounted) {
    if (r.coldKeyHex == null || ballots.has(r.coldKeyHex)) continue;
    ballots.set(r.coldKeyHex, { voterId: r.voterId, seed: r.hotKeyHex, displayName: r.displayName, vote: r.vote, bodyHtml: r.bodyHtml, counted: false });
  }
  const wanted = refs.filter((r) => ballots.has(r.key));
  if (wanted.length === 0) return [];
  const votes = await readVotes(db, ga.id, wanted.map((r) => ballots.get(r.key)!.voterId));
  const out: VoteReplyTarget[] = [];
  for (const ref of wanted) {
    const b = ballots.get(ref.key)!;
    const v = votes.get(b.voterId);
    if (!v) continue;
    out.push({
      role: 'cc', key: ref.key, voterId: b.voterId, displayName: b.displayName ?? shortKey(b.seed), vote: b.vote,
      metaHash: v.meta_hash, bodyHtml: b.bodyHtml, confirmed: v.local_status == null, counted: b.counted,
      readHref: `/t/${topicSlug}/${positionsVoterAnchor(b.voterId, 'cc')}`,
    });
  }
  return out;
}

/**
 * The live votes behind these references, keyed by `${role}:${key}`. A
 * reference without a vote on the action is missing from the map. A vote
 * without a rationale body, one still pending and a committee ballot that does
 * not count are all returned, the caller decides from the fields.
 */
export async function getVoteReplyTargets(
  db: D1Database,
  ga: GovernanceAction,
  topicSlug: string,
  refs: VoteRef[],
): Promise<Map<string, VoteReplyTarget>> {
  const [drepSpo, cc] = await Promise.all([
    drepSpoTargets(db, ga, topicSlug, refs.filter((r) => r.role !== 'cc')),
    ccTargets(db, ga, topicSlug, refs.filter((r) => r.role === 'cc')),
  ]);
  return new Map([...drepSpo, ...cc].map((t) => [voteRefKey(t), t]));
}

export async function getVoteReplyTarget(
  db: D1Database,
  ga: GovernanceAction,
  topicSlug: string,
  ref: VoteRef,
): Promise<VoteReplyTarget | null> {
  return (await getVoteReplyTargets(db, ga, topicSlug, [ref])).get(voteRefKey(ref)) ?? null;
}

/** The account behind a voter, if the voter signed in here. */
export function findVoterUser(db: D1Database, role: VoteRefRole, key: string): Promise<User | null> {
  if (role === 'drep') return getUserByDrepId(db, key);
  if (role === 'spo') return getUserByPoolId(db, key);
  return getUserByCcColdHex(db, key);
}
