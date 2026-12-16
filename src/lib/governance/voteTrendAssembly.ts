// Shared pure assembly of the voting-trend window and per-body inputs, used by both
// the History-tab full chart (VotingTrendChart.astro) and the sidebar teaser
// sparkline (t/[slug].astro miniChart). Kept in one place so the two never diverge:
// each caller layers its own thresholdPct/finalLabel on top of the returned inputs
// (the full chart adds threshold lines and percent/"N of M" labels, the teaser adds
// neither).
import type { GovernanceAction } from '@/lib/db/governance.js';
import type { TrendVoteRow } from '@/lib/db/drepVotes.js';
import type { CcVote } from '@/lib/koios/corrections.js';
import { ccFinalVotesByMember } from '@/lib/koios/corrections.js';
import type { CommitteeMemberTerm } from '@/lib/koios/committeeTimeline.js';
import { activeCommitteeSizeAtBoundary, committeeBoundaryForAction } from '@/lib/koios/committeeTimeline.js';
import { epochStartUnix, type NetworkConfig } from '@/lib/config/network.js';
import type { TrendBodyInput, TrendVote } from '@/lib/governance/voteTrend.js';
import { ratificationNoPct } from '@/lib/governance/fullStakeView.js';

/** The tally buckets the explicit no share is derived from. Optional: without them
    the no share falls back to the ratio of the voters' own powers. */
type TallyBuckets = Partial<
  Pick<
    GovernanceAction,
    'type' | 'drepYesPower' | 'drepNoPower' | 'drepNoSidePower' | 'spoYesPower' | 'spoNoPower' | 'spoNoSidePower'
  >
>;

export interface TrendAssemblyInputs {
  action: Pick<
    GovernanceAction,
    'status' | 'submittedEpoch' | 'expiryEpoch' | 'decidedEpoch' | 'ratifiedEpoch' | 'drepYesPct' | 'spoYesPct' | 'ccYesPct'
  > & TallyBuckets;
  trendRows: TrendVoteRow[];
  ccVotes: CcVote[];
  committee: { members: CommitteeMemberTerm[]; hotToCold: Map<string, string> };
  cfg: NetworkConfig;
  /** Current time in unix seconds. When set, an action still in its voting window
      stops at now instead of running flat to its future expiry epoch. Omit to not cap. */
  nowSec?: number;
  /** The current epoch, whose next transition is the committee reference for an action still open. */
  currentEpoch?: number | null;
}

export interface TrendAssemblyResult {
  /** Full voting window, for the chart x-axis domain (start to expiry/decision epoch). */
  window: { start: number; end: number };
  /** Where the line stops: min(window.end, now). Equals window.end for terminal actions. */
  lineEnd: number;
  ccSize: number;
  /** thresholdPct is left null and finalLabel left '' here; callers layer both on top. */
  inputs: TrendBodyInput[];
}

/**
 * The epoch at whose start voting on a terminal action ended: the decision epoch,
 * clamped to the expiry epoch. An enacted action's decision epoch can be its
 * enactment epoch, one past the expiry, but voting still ended at the start of the
 * expiry epoch. Shared by the chart window and the compare picker's end labels so
 * both always name the same epoch.
 */
export function votingEndEpoch(decidedEpoch: number | null, expiryEpoch: number | null): number | null {
  const decided = decidedEpoch ?? expiryEpoch;
  return decided != null && expiryEpoch != null ? Math.min(decided, expiryEpoch) : decided;
}

/**
 * Same window-end computation as votingEndEpoch, but status-aware: an
 * 'enacted' action's decidedEpoch is the ENACTMENT epoch, always one past the
 * ratification epoch, and votes stop mattering at the start of the
 * ratification epoch. ratified_epoch gives it exactly; only a row synced before
 * migration 0093 still falls back to the decidedEpoch - 1 approximation, which
 * assumes enactment follows ratification by exactly one epoch. Matches the SQL
 * in getWindowThirds, used to classify a DRep's own votes on the private record
 * page against the same ratification-epoch boundary the public thirds read uses.
 *
 * votingEndEpoch itself is left unchanged on purpose: the trend chart and the
 * compare picker key their axis and labels off the plain decided/expiry min,
 * and every existing caller of votingEndEpoch depends on that.
 */
export function classificationEndEpoch(row: {
  status: string;
  decidedEpoch: number | null;
  ratifiedEpoch?: number | null;
  expiryEpoch: number | null;
}): number | null {
  const decidedEpoch =
    row.ratifiedEpoch ??
    (row.status === 'enacted' && row.decidedEpoch != null ? row.decidedEpoch - 1 : row.decidedEpoch);
  return votingEndEpoch(decidedEpoch, row.expiryEpoch);
}

/**
 * The explicit no share of one stake body, on the same scale as its stored yes pct
 * (see ratificationNoPct): votes cast against the action, never silence. Without
 * usable buckets it falls back to yesPct scaled by the voters' no/yes power ratio,
 * which is the same quantity whenever both sides were captured in one snapshot.
 */
export function explicitNoPct(
  action: TallyBuckets & Pick<GovernanceAction, 'drepYesPct' | 'spoYesPct'>,
  body: 'DRep' | 'SPO',
  yesVotes: TrendVote[],
  noVotes: TrendVote[],
): number | null {
  const drep = body === 'DRep';
  const fromBuckets = ratificationNoPct({
    actionType: action.type ?? '',
    body,
    yesPower: (drep ? action.drepYesPower : action.spoYesPower) ?? null,
    noPower: (drep ? action.drepNoPower : action.spoNoPower) ?? null,
    noSidePower: (drep ? action.drepNoSidePower : action.spoNoSidePower) ?? null,
  });
  if (fromBuckets != null) return fromBuckets;
  const yesPct = drep ? action.drepYesPct : action.spoYesPct;
  const yesSum = yesVotes.reduce((sum, v) => sum + v.weight, 0);
  const noSum = noVotes.reduce((sum, v) => sum + v.weight, 0);
  if (yesPct == null || yesPct <= 0 || yesSum <= 0) return null;
  return (yesPct * noSum) / yesSum;
}

/**
 * Builds the voting window and per-body TrendBodyInput[] shared by every voting-trend
 * chart. DRep/SPO are power-weighted yes votes (voted_power); CC is the committee-
 * timeline-deduped final vote per active member, weighted 1 each.
 */
export function assembleTrendInputs(a: TrendAssemblyInputs): TrendAssemblyResult {
  const { action, trendRows, ccVotes, committee, cfg } = a;

  // Voting window in unix seconds: from the submit epoch start to the decision (or
  // expiry) epoch start. Falls back to the span of observed votes when epochs are absent.
  // Clamped to expiry (see votingEndEpoch): unclamped, a compared action drew one
  // epoch of window that never existed and pushed the shared compare axis past
  // every real deadline.
  const windowEndEpoch = votingEndEpoch(action.decidedEpoch, action.expiryEpoch);
  const windowStart = action.submittedEpoch != null ? epochStartUnix(action.submittedEpoch, cfg) : null;
  const windowEnd = windowEndEpoch != null ? epochStartUnix(windowEndEpoch, cfg) : null;
  const voteTimes = [...trendRows.map((r) => r.block_time), ...ccVotes.map((v) => v.blockTime ?? 0)].filter((t) => t > 0);
  const start = windowStart ?? (voteTimes.length ? Math.min(...voteTimes) : 0);
  // The x-axis spans the whole voting window (up to the expiry/decision epoch), so the
  // deadline stays visible on the right.
  const end = windowEnd && windowEnd > start ? windowEnd : (voteTimes.length ? Math.max(...voteTimes) : start + 1);
  // The line itself stops at "now": while an action is still in its voting window the
  // end epoch is in the future, and running the line flat to that future edge reads as
  // if voting were done. Capping the series (not the axis) leaves the remaining window
  // empty on the right instead. Terminal actions are unaffected (end is already past).
  const lineEnd = a.nowSec != null ? Math.max(start + 1, Math.min(end, a.nowSec)) : end;

  // DRep + SPO votes weighted by voted_power.
  const votesByRole = (role: string, vote: 'Yes' | 'No') =>
    trendRows.filter((r) => r.voter_role === role && r.vote === vote && r.voted_power != null)
      .map((r) => ({ blockTime: r.block_time, weight: r.voted_power as number }));
  const drepYes = votesByRole('DRep', 'Yes');
  const drepNo = votesByRole('DRep', 'No');
  const spoYes = votesByRole('SPO', 'Yes');
  const spoNo = votesByRole('SPO', 'No');

  // CC yes votes: dedup to one final vote per active member, weight 1 each.
  // The committee is the one that judges the action (committeeBoundaryForAction):
  // at its decision boundary once decided, at the next transition while open.
  const ccBoundary = committeeBoundaryForAction(action, a.currentEpoch ?? null);
  const ccFinal = ccBoundary != null ? ccFinalVotesByMember(ccVotes, committee.members, committee.hotToCold, ccBoundary) : [];
  const ccYes = ccFinal.filter((m) => m.vote === 'Yes').map((m) => ({ blockTime: m.blockTime, weight: 1 }));
  const ccNo = ccFinal.filter((m) => m.vote === 'No').map((m) => ({ blockTime: m.blockTime, weight: 1 }));
  const ccAbstain = ccFinal.filter((m) => m.vote === 'Abstain').length;
  const ccSize = ccBoundary != null ? activeCommitteeSizeAtBoundary(committee.members, ccBoundary) : 0;
  // CC: the ledger counts seats, abstainers leave the denominator, so an explicit no
  // is one seat of the members who did not abstain.
  const ccCounted = ccSize - ccAbstain;
  const ccNoPct = ccCounted > 0 ? (100 * ccNo.length) / ccCounted : null;

  const stakeBody = (key: 'DRep' | 'SPO', yesVotes: TrendVote[], noVotes: TrendVote[]): TrendBodyInput => ({
    key, yesVotes, noVotes, thresholdPct: null, finalLabel: '',
    finalPct: key === 'DRep' ? action.drepYesPct : action.spoYesPct,
    noFinalPct: explicitNoPct(action, key, yesVotes, noVotes),
  });
  const inputs: TrendBodyInput[] = [
    stakeBody('DRep', drepYes, drepNo),
    stakeBody('SPO', spoYes, spoNo),
    { key: 'CC', yesVotes: ccYes, finalPct: action.ccYesPct, thresholdPct: null, finalLabel: '', noVotes: ccNo, noFinalPct: ccNoPct },
  ];

  return { window: { start, end }, lineEnd, ccSize, inputs };
}
