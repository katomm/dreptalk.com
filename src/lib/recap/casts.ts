// Cast helpers shared by the recap computation and the archetypes.

import type { RecapAction, RecapInput, RecapVoteEvent } from './types.js';
import { YEAR_END_MS, YEAR_START_MS } from './year.js';

const HOUR_MS = 3_600_000;

export type FirstCast = RecapVoteEvent & { firstCastMs: number; current: RecapVoteEvent };

/**
 * One entry per action and voter, keyed `gaId|voterId`. The spread fields are
 * the first cast (minimum block time), `current` is the latest cast.
 */
export function firstCasts(votes: RecapVoteEvent[]): Map<string, FirstCast> {
  const out = new Map<string, FirstCast>();
  for (const v of votes) {
    const key = `${v.gaId}|${v.voterId}`;
    const prev = out.get(key);
    if (!prev) {
      out.set(key, { ...v, firstCastMs: v.blockTimeMs, current: v });
      continue;
    }
    const current = v.blockTimeMs >= prev.current.blockTimeMs ? v : prev.current;
    const first = v.blockTimeMs < prev.firstCastMs ? { ...v, firstCastMs: v.blockTimeMs } : prev;
    out.set(key, { ...first, current });
  }
  return out;
}

/** First casts grouped once per computation, shared by the recap and the archetypes. */
export type CastIndex = {
  actions: Map<string, RecapAction>;
  /** Every first cast, any voter and any time. */
  casts: FirstCast[];
  /** All first casts per voter, any cast time. */
  allByVoter: Map<string, FirstCast[]>;
  /** First casts per voter made in the recap year. */
  yearByVoter: Map<string, FirstCast[]>;
};

export function indexCasts(input: RecapInput): CastIndex {
  const actions = new Map(input.actions.map((a) => [a.id, a]));
  const casts = [...firstCasts(input.votes).values()];
  const allByVoter = new Map<string, FirstCast[]>();
  const yearByVoter = new Map<string, FirstCast[]>();
  for (const c of casts) {
    const all = allByVoter.get(c.voterId) ?? [];
    all.push(c);
    allByVoter.set(c.voterId, all);
    if (!inYear(c.firstCastMs)) continue;
    const year = yearByVoter.get(c.voterId) ?? [];
    year.push(c);
    yearByVoter.set(c.voterId, year);
  }
  return { actions, casts, allByVoter, yearByVoter };
}

export function inYear(ms: number): boolean {
  return ms >= YEAR_START_MS && ms < YEAR_END_MS;
}

/** Usable speed gaps in hours (first cast minus submission), NULL and negative left out. */
export function speedGaps(casts: FirstCast[], actions: Map<string, RecapAction>): { gaId: string; hours: number }[] {
  const out: { gaId: string; hours: number }[] = [];
  for (const c of casts) {
    const submitted = actions.get(c.gaId)?.submittedAtMs;
    if (submitted === null || submitted === undefined) continue;
    const gap = c.firstCastMs - submitted;
    if (gap < 0) continue;
    out.push({ gaId: c.gaId, hours: gap / HOUR_MS });
  }
  return out;
}
