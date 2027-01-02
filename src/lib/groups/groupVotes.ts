// How the members of a DRep group voted: who counts for an action and the head counts of their
// votes. A group casts no vote of its own, so nothing here is weighted or called a group position.
import { epochStartUnix, type NetworkConfig } from '../config/network.js';
import { CONCLUDED_STATUSES, OPEN_STATUSES, voteBucket } from '../governance/view.js';
import { classificationEndEpoch } from '../governance/voteTrendAssembly.js';

/** One stay of a DRep in a group. Times are unix seconds, null when unknown or, for `to`, not ended. */
export interface Membership {
  drepId: string;
  from: number | null;
  to: number | null;
  /** The DRep is an active member now. */
  open: boolean;
}

export interface VotedAction {
  id: string;
  status: string;
  ratifiedEpoch: number | null;
  decidedEpoch: number | null;
  expiryEpoch: number | null;
}

export interface MemberVote {
  drepId: string;
  /** The recorded vote, null for a member without one. */
  vote: string | null;
  /** Cast after ratification, so it did not count in the tally. */
  late: boolean;
}

export interface VoteCounts {
  yes: number;
  no: number;
  abstain: number;
  late: number;
  notVoted: number;
  members: number;
  /** Members whose vote counted in time. */
  voted: number;
}

export const isOpenAction = (a: Pick<VotedAction, 'status'>): boolean => (OPEN_STATUSES as readonly string[]).includes(a.status);

/** The epoch at whose start voting on a concluded action ended. Null for an open or a dropped action. */
export function concludedEndEpoch(a: VotedAction): number | null {
  if (!(CONCLUDED_STATUSES as readonly string[]).includes(a.status)) return null;
  return classificationEndEpoch(a);
}

/**
 * The DReps that count for an action, each once: the members of now while it is open, the members
 * right before voting ended once it is concluded. A dropped action counts nobody, its window was cut short.
 */
export function countingMembers(memberships: Membership[], action: VotedAction, cfg: NetworkConfig): string[] {
  let counts: (m: Membership) => boolean;
  if (isOpenAction(action)) {
    counts = (m) => m.open;
  } else {
    const epoch = concludedEndEpoch(action);
    if (epoch === null) return [];
    const end = epochStartUnix(epoch, cfg);
    counts = (m) => m.from !== null && m.from < end && (m.to === null ? m.open : m.to >= end);
  }
  return [...new Set(memberships.filter(counts).map((m) => m.drepId))];
}

export function memberVotes(drepIds: string[], votes: ReadonlyMap<string, { vote: string }>, late: ReadonlySet<string>): MemberVote[] {
  return drepIds.map((drepId) => {
    const vote = votes.get(drepId)?.vote ?? null;
    return { drepId, vote, late: vote !== null && late.has(drepId) };
  });
}

export function countVotes(rows: MemberVote[]): VoteCounts {
  const c: VoteCounts = { yes: 0, no: 0, abstain: 0, late: 0, notVoted: 0, members: rows.length, voted: 0 };
  for (const r of rows) {
    if (r.vote === null) c.notVoted++;
    else if (r.late) c.late++;
    else {
      c.voted++;
      c[voteBucket(r.vote)]++;
    }
  }
  return c;
}

/** "4 Yes, 1 No, 2 not voted", parts without a member left out. */
export function countWords(c: VoteCounts): string {
  const parts: Array<[number, string]> = [
    [c.yes, 'Yes'],
    [c.no, 'No'],
    [c.abstain, 'Abstain'],
    [c.late, 'not counted'],
    [c.notVoted, 'not voted'],
  ];
  return parts.flatMap(([n, word]) => (n > 0 ? [`${n} ${word}`] : [])).join(', ');
}

/** At least two members count, all of them voted in time and all chose the same. */
export function sameVote(rows: MemberVote[]): boolean {
  return rows.length >= 2 && rows.every((r) => r.vote !== null && !r.late && r.vote === rows[0].vote);
}
