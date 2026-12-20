// Governance archetypes for the yearly recap. Each DRep gets the dimension in
// which they differ most from the other DReps: the highest weighted mid-rank.
// Only the strict share within the dimension's qualifying group is printed.

import { median } from '../analytics/median.js';
import { firstCasts, inYear, speedGaps } from './casts.js';
import { midRank, strictShareBelow } from './rank.js';
import type { ArchetypeId, ArchetypeResult, RecapInput, RecapVote } from './types.js';
import { RECAP_YEAR } from './year.js';

export type { ArchetypeId, ArchetypeResult } from './types.js';

/** Fixed order, also the last tie-break. */
export const ARCHETYPE_IDS: readonly ArchetypeId[] = [
  'builder',
  'early-bird',
  'in-sync',
  'ever-present',
  'independent',
  'explainer',
  'treasury-guardian',
  'rethinker',
  'deliberator',
];

/** Tuning values. Yes is the common vote, so the Builder would take too many DReps unweighted. */
export const ARCHETYPE_WEIGHTS: Record<ArchetypeId, number> = {
  builder: 0.92,
  'early-bird': 1,
  'in-sync': 1,
  'ever-present': 1,
  independent: 1,
  explainer: 1,
  'treasury-guardian': 1,
  rethinker: 1,
  deliberator: 1,
};

const MIN_SPEED_VOTES = 5;
const MIN_IN_SYNC_VOTES = 10;
const MIN_INDEPENDENT_VOTES = 10;
const MIN_WITHDRAWAL_VOTES = 5;
const MIN_CHANGES = 2;
const MIN_RATIONALES = 5;

/** Every DRep with a recap is ranked within this group. */
export const COHORT_GROUP = `DReps with 10 or more votes in ${RECAP_YEAR}`;
/** The group the participation share is taken in. */
export const PARTICIPATION_GROUP = `DReps with 10 or more votes and 5 or more decided actions in ${RECAP_YEAR}`;

/** The group each dimension ranks within, named in the why line. Derived at render time, never stored. */
export const ARCHETYPE_GROUPS: Record<ArchetypeId, string> = {
  builder: COHORT_GROUP,
  'early-bird': `DReps with ${MIN_SPEED_VOTES} or more timed votes`,
  'in-sync': `DReps with ${MIN_IN_SYNC_VOTES} or more votes on passed or expired actions`,
  'ever-present': PARTICIPATION_GROUP,
  independent: `DReps with ${MIN_INDEPENDENT_VOTES} or more Yes or No votes on contested actions in ${RECAP_YEAR}`,
  explainer: COHORT_GROUP,
  'treasury-guardian': `DReps with ${MIN_WITHDRAWAL_VOTES} or more withdrawal votes`,
  rethinker: `DReps with ${MIN_CHANGES} or more vote changes`,
  // Rationale texts are only fetched for DReps above the rationale gate.
  deliberator: `DReps with ${MIN_RATIONALES} or more rationales on DRepTalk`,
};

type Copy = { name: string; line: string; why: (shareBelow: number | null, group: string) => string };

// Lines and why lines must hold for anyone who gets the type, so no absolute claims.
// Without a number the DRep may not stand out in the group, so the why line stays neutral.
function copy(name: string, line: string, ahead: string): Copy {
  return {
    name,
    line,
    why: (shareBelow, group) => (shareBelow === null ? 'The type that fits this year best.' : `${ahead} ${shareBelow} % of ${group}.`),
  };
}

export const ARCHETYPE_COPY: Record<ArchetypeId, Copy> = {
  builder: copy(
    'The Builder',
    'Backing proposals that move Cardano forward.',
    'Voted Yes more often than',
  ),
  'early-bird': copy(
    'The Early Bird',
    'Quick to vote when a new action goes on chain.',
    'Faster to vote than',
  ),
  'in-sync': copy(
    'In Sync',
    'Votes that matched how the actions turned out.',
    'Matched the outcome more often than',
  ),
  'ever-present': copy(
    'The Ever-Present',
    'Shows up to vote on governance actions.',
    'Voted on a larger share of decided actions than',
  ),
  independent: copy(
    'The Independent',
    'Not afraid to vote against the majority.',
    'Voted against the DRep majority more often than',
  ),
  explainer: copy(
    'The Explainer',
    'Votes that come with a reason.',
    'Added a rationale more often than',
  ),
  'treasury-guardian': copy(
    'The Treasury Guardian',
    'Careful with the treasury.',
    'Voted No on treasury withdrawals more often than',
  ),
  rethinker: copy(
    'The Rethinker',
    'Open to changing a vote.',
    'Changed votes more often than',
  ),
  deliberator: copy(
    'The Deliberator',
    'Rationales written at length.',
    'Wrote longer rationales than',
  ),
};

const PASSED = new Set(['ratified', 'enacted']);

function share(n: number, of: number): number {
  return of === 0 ? 0 : n / of;
}

/**
 * Raw dimension values for the cohort, only for DReps that meet the minimum
 * data of a dimension. The Ever-Present map is left out: its value is the
 * participation from the recap computation, which the caller adds.
 */
export function dimensionValues(input: RecapInput, cohort: string[]): Map<ArchetypeId, Map<string, number>> {
  const actions = new Map(input.actions.map((a) => [a.id, a]));
  const casts = [...firstCasts(input.votes).values()];
  const members = new Set(cohort);

  // Head-count majority per action over every DRep's current vote, ties left out.
  const tally = new Map<string, { yes: number; no: number }>();
  for (const c of casts) {
    const t = tally.get(c.gaId) ?? { yes: 0, no: 0 };
    if (c.current.vote === 'Yes') t.yes++;
    else if (c.current.vote === 'No') t.no++;
    tally.set(c.gaId, t);
  }
  const majority = new Map<string, RecapVote>();
  for (const [gaId, t] of tally) if (t.yes !== t.no) majority.set(gaId, t.yes > t.no ? 'Yes' : 'No');

  const yearByVoter = new Map<string, typeof casts>();
  for (const c of casts) {
    if (!members.has(c.voterId) || !inYear(c.firstCastMs)) continue;
    const list = yearByVoter.get(c.voterId) ?? [];
    list.push(c);
    yearByVoter.set(c.voterId, list);
  }

  // Vote changes: consecutive casts on one action with a different option, dated by the later cast.
  const castsByPair = new Map<string, RecapInput['votes']>();
  for (const v of input.votes) {
    if (!members.has(v.voterId)) continue;
    const key = `${v.gaId}|${v.voterId}`;
    const list = castsByPair.get(key) ?? [];
    list.push(v);
    castsByPair.set(key, list);
  }
  const changes = new Map<string, number>();
  for (const list of castsByPair.values()) {
    // Casts in the same block have no known order, the vote option keeps the result stable.
    list.sort((a, b) => a.blockTimeMs - b.blockTimeMs || a.vote.localeCompare(b.vote));
    for (let i = 1; i < list.length; i++) {
      if (list[i].vote !== list[i - 1].vote && inYear(list[i].blockTimeMs)) {
        changes.set(list[i].voterId, (changes.get(list[i].voterId) ?? 0) + 1);
      }
    }
  }

  const out = new Map<ArchetypeId, Map<string, number>>(
    ARCHETYPE_IDS.filter((id) => id !== 'ever-present').map((id) => [id, new Map<string, number>()]),
  );
  const set = (id: ArchetypeId, drepId: string, value: number) => out.get(id)?.set(drepId, value);

  for (const drepId of cohort) {
    const year = yearByVoter.get(drepId) ?? [];
    if (year.length > 0) {
      set('builder', drepId, share(year.filter((c) => c.current.vote === 'Yes').length, year.length));
      set('explainer', drepId, share(year.filter((c) => c.current.hasRationale).length, year.length));
    }

    const gaps = speedGaps(year, actions).map((g) => g.hours);
    const own = median(gaps);
    if (gaps.length >= MIN_SPEED_VOTES && own !== null) set('early-bird', drepId, -own);

    const yesNo = year.filter((c) => c.current.vote !== 'Abstain');

    const decided = yesNo.filter((c) => {
      const a = actions.get(c.gaId);
      return a !== undefined && a.type !== 'InfoAction' && (PASSED.has(a.status) || a.status === 'expired');
    });
    if (decided.length >= MIN_IN_SYNC_VOTES) {
      const matched = decided.filter((c) => (c.current.vote === 'Yes') === PASSED.has(actions.get(c.gaId)?.status ?? ''));
      set('in-sync', drepId, share(matched.length, decided.length));
    }

    const contested = yesNo.filter((c) => majority.has(c.gaId));
    if (contested.length >= MIN_INDEPENDENT_VOTES) {
      const against = contested.filter((c) => c.current.vote !== majority.get(c.gaId));
      set('independent', drepId, share(against.length, contested.length));
    }

    const withdrawals = year.filter((c) => actions.get(c.gaId)?.type === 'TreasuryWithdrawals');
    if (withdrawals.length >= MIN_WITHDRAWAL_VOTES) {
      set('treasury-guardian', drepId, share(withdrawals.filter((c) => c.current.vote === 'No').length, withdrawals.length));
    }

    const changed = changes.get(drepId) ?? 0;
    if (changed >= MIN_CHANGES) set('rethinker', drepId, changed);

    const words = input.rationaleWords.get(drepId);
    if (words && words.count >= MIN_RATIONALES) set('deliberator', drepId, words.words / words.count);
  }
  return out;
}

const EPSILON = 1e-12;

/**
 * A zero in these dimensions never wins them: an abstain-only DRep without
 * rationales is not the Builder, Explainer or Treasury Guardian. Zeros stay in
 * the ranking lists, so every printed share is still taken over the whole group.
 */
const ZERO_NEVER_WINS = new Set<ArchetypeId>(['builder', 'explainer', 'independent', 'treasury-guardian']);

/**
 * Highest weighted mid-rank wins. A tie goes to the archetype with fewer DReps
 * among those without a tie, then to the fixed order. A DRep without any
 * candidate dimension is left out, the caller gives it the Ever-Present type
 * without a number.
 */
export function assignArchetypes(values: Map<ArchetypeId, Map<string, number>>): Map<string, ArchetypeResult> {
  const lists = new Map<ArchetypeId, number[]>();
  for (const [id, m] of values) lists.set(id, [...m.values()]);

  const best = new Map<string, ArchetypeId[]>();
  const bestScore = new Map<string, number>();
  for (const id of ARCHETYPE_IDS) {
    const m = values.get(id);
    if (!m) continue;
    const list = lists.get(id) ?? [];
    for (const [drepId, v] of m) {
      if (v === 0 && ZERO_NEVER_WINS.has(id)) continue;
      const score = midRank(list, v) * ARCHETYPE_WEIGHTS[id];
      const top = bestScore.get(drepId);
      if (top === undefined || score > top + EPSILON) {
        bestScore.set(drepId, score);
        best.set(drepId, [id]);
      } else if (Math.abs(score - top) <= EPSILON) {
        best.get(drepId)?.push(id);
      }
    }
  }

  const counts = new Map<ArchetypeId, number>();
  for (const ids of best.values()) if (ids.length === 1) counts.set(ids[0], (counts.get(ids[0]) ?? 0) + 1);

  const out = new Map<string, ArchetypeResult>();
  for (const [drepId, ids] of best) {
    // `ids` is already in the fixed order, so the first of the least assigned wins.
    const id = ids.reduce((a, b) => ((counts.get(b) ?? 0) < (counts.get(a) ?? 0) ? b : a));
    const v = values.get(id)?.get(drepId) ?? 0;
    const shareBelow = strictShareBelow(lists.get(id) ?? [], v);
    out.set(drepId, { id, shareBelow: shareBelow >= 50 ? shareBelow : null });
  }
  return out;
}
