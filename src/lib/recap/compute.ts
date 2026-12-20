// Pure computation of the yearly DRep recap. No D1 and no fetch: the caller
// builds a RecapInput and stores the payloads. Two passes, because every
// printed share needs the raw values of the whole cohort first.

import { median } from '../analytics/median.js';
import { SPECIAL_DREP_IDS } from '../dreps/special.js';
import { strictShareBelow } from './rank.js';
import type {
  ArchetypeResult,
  RecapAction,
  RecapDrep,
  RecapInput,
  RecapPayload,
  RecapVoteEvent,
} from './types.js';
import { YEAR_END_MS, YEAR_START_MS } from './year.js';

const MIN_YEAR_VOTES = 10;
const MIN_ELIGIBLE = 5;
const MIN_SPEED_VOTES = 5;
const MIN_POSTS = 3;
const TREASURY_ROWS = 6;
const SUMMARY_MAX = 4;
const HOUR_MS = 3_600_000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// Filled by the archetype module in a later step.
const PLACEHOLDER_ARCHETYPE: ArchetypeResult = { id: 'ever-present', shareBelow: null, group: 'DReps' };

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

function shortDrepId(id: string): string {
  return id.length > 15 ? `${id.slice(0, 10)}…${id.slice(-4)}` : id;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function inYear(ms: number): boolean {
  return ms >= YEAR_START_MS && ms < YEAR_END_MS;
}

/** Usable speed gaps in hours (first cast minus submission), NULL and negative left out. */
function speedGaps(casts: FirstCast[], actions: Map<string, RecapAction>): { gaId: string; hours: number }[] {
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

type Growth = NonNullable<RecapPayload['growth']>;

function computeGrowth(rows: RecapInput['power'], input: RecapInput): Growth | null {
  const { start: startEpoch, end: endEpoch } = input.yearEpochs;
  const year = rows.filter((r) => r.epoch >= startEpoch && r.epoch <= endEpoch).sort((a, b) => a.epoch - b.epoch);
  if (year.length === 0) return null;
  const first = year[0];
  const last = year[year.length - 1];
  if (last.lovelace <= first.lovelace) return null;
  const sinceMonth =
    first.epoch === startEpoch ? null : MONTHS[new Date(input.epochStartMs(first.epoch)).getUTCMonth()];
  return {
    fromLovelace: first.lovelace.toString(),
    toLovelace: last.lovelace.toString(),
    growthPct: first.lovelace === 0n ? null : Number(((last.lovelace - first.lovelace) * 100n) / first.lovelace),
    series: year.map((r) => r.lovelace.toString()),
    sinceMonth,
    delegatorDelta: first.delegators !== null && last.delegators !== null ? last.delegators - first.delegators : null,
  };
}

/** Compact ada for the summary: "25M ada", "500 ada". */
function formatAdaShort(lovelace: bigint): string {
  const ada = Number(lovelace / 1_000_000n);
  return `${new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(ada)} ada`;
}

function formatHours(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}

/** Up to four stats in a fixed order, only from cards that are shown. */
function buildSummary(p: Omit<RecapPayload, 'summary'>): RecapPayload['summary'] {
  const stats: RecapPayload['summary'] = [{ key: 'votes', value: String(p.votes.total), label: 'votes cast' }];
  if (p.participation) {
    stats.push({
      key: 'participation',
      value: `${p.participation.voted} of ${p.participation.eligible}`,
      label: 'decided actions voted on',
    });
  }
  if (p.rationale) stats.push({ key: 'rationale', value: `${p.rationale.pct} %`, label: 'votes with a rationale' });
  if (p.speed) stats.push({ key: 'speed', value: formatHours(p.speed.medianHours), label: 'typical time to vote' });
  if (p.growth) {
    const value =
      p.growth.growthPct !== null
        ? `+${p.growth.growthPct} %`
        : `+${formatAdaShort(BigInt(p.growth.toLovelace) - BigInt(p.growth.fromLovelace))}`;
    stats.push({ key: 'growth', value, label: 'voting power growth' });
  }
  if (p.treasury) {
    stats.push({
      key: 'treasury',
      value: formatAdaShort(BigInt(p.treasury.rows[0].lovelace)),
      label: 'largest withdrawal voted on',
    });
  }
  if (p.community && p.community.posts > 0) {
    stats.push({ key: 'posts', value: String(p.community.posts), label: 'posts on DRepTalk' });
  }
  return stats.slice(0, SUMMARY_MAX);
}

export function computeRecaps(
  input: RecapInput,
  now: number,
): { cohort: string[]; payloads: Map<string, RecapPayload> } {
  const actions = new Map(input.actions.map((a) => [a.id, a]));
  const special = new Set<string>(SPECIAL_DREP_IDS);

  // All casts per voter (participation counts any cast time), and the 2026 ones.
  const allByVoter = new Map<string, FirstCast[]>();
  const yearByVoter = new Map<string, FirstCast[]>();
  for (const c of firstCasts(input.votes).values()) {
    const all = allByVoter.get(c.voterId) ?? [];
    all.push(c);
    allByVoter.set(c.voterId, all);
    if (!inYear(c.firstCastMs)) continue;
    const year = yearByVoter.get(c.voterId) ?? [];
    year.push(c);
    yearByVoter.set(c.voterId, year);
  }

  const cohortDreps: RecapDrep[] = input.dreps.filter(
    (d) => !special.has(d.drepId) && (yearByVoter.get(d.drepId)?.length ?? 0) >= MIN_YEAR_VOTES,
  );

  // Network speed median over every usable 2026 first cast, cohort or not.
  const networkGaps = [...yearByVoter.values()].flatMap((casts) => speedGaps(casts, actions).map((g) => g.hours));
  const networkMedian = median(networkGaps);

  const powerByDrep = new Map<string, RecapInput['power']>();
  for (const r of input.power) {
    const rows = powerByDrep.get(r.drepId) ?? [];
    rows.push(r);
    powerByDrep.set(r.drepId, rows);
  }

  const qualifying = input.qualifyingActions.filter(
    (q) => q.decidedEpoch >= input.yearEpochs.start && q.decidedEpoch <= input.yearEpochs.end,
  );

  // Pass 1: raw per DRep values.
  const raw = cohortDreps.map((d) => {
    const year = yearByVoter.get(d.drepId) ?? [];
    let participation: { voted: number; eligible: number } | null = null;
    if (d.registeredEpoch !== null) {
      const regEpoch = d.registeredEpoch;
      const eligibleIds = qualifying.filter((q) => q.decidedEpoch >= regEpoch).map((q) => q.id);
      if (eligibleIds.length >= MIN_ELIGIBLE) {
        const votedOn = new Set((allByVoter.get(d.drepId) ?? []).map((c) => c.gaId));
        participation = { voted: eligibleIds.filter((id) => votedOn.has(id)).length, eligible: eligibleIds.length };
      }
    }
    const withRationale = year.filter((c) => c.current.hasRationale).length;
    return { drep: d, year, participation, withRationale, rationaleRate: withRationale / year.length };
  });

  const participationValues = raw.flatMap((r) => (r.participation ? [r.participation.voted / r.participation.eligible] : []));
  const rationaleValues = raw.map((r) => r.rationaleRate);

  // Pass 2: gate the cards and print the strict shares.
  const payloads = new Map<string, RecapPayload>();
  for (const r of raw) {
    const { drep: d, year } = r;

    let participation: RecapPayload['participation'] = null;
    if (r.participation) {
      const share = strictShareBelow(participationValues, r.participation.voted / r.participation.eligible);
      if (share >= 50) participation = { ...r.participation, shareBelow: share };
    }

    let rationale: RecapPayload['rationale'] = null;
    if (r.withRationale * 2 >= year.length) {
      const all = r.withRationale === year.length;
      const share = strictShareBelow(rationaleValues, r.rationaleRate);
      rationale = {
        pct: Math.floor((r.withRationale * 100) / year.length),
        shareBelow: all || share < 50 ? null : share,
      };
    }

    let speed: RecapPayload['speed'] = null;
    const gaps = speedGaps(year, actions);
    const own = median(gaps.map((g) => g.hours));
    if (gaps.length >= MIN_SPEED_VOTES && own !== null && networkMedian !== null && own < networkMedian) {
      const fastest = gaps.reduce((a, b) => (b.hours < a.hours ? b : a));
      speed = {
        medianHours: round1(own),
        networkMedianHours: round1(networkMedian),
        fastest: { gaId: fastest.gaId, title: actions.get(fastest.gaId)?.title ?? null, hours: round1(fastest.hours) },
      };
    }

    // Withdrawals without a known amount are left out, an amount cannot be shown for them.
    const withdrawals = year
      .flatMap((c) => {
        const a = actions.get(c.gaId);
        return a?.type === 'TreasuryWithdrawals' && a.withdrawalLovelace !== null
          ? [{ cast: c, action: a, lovelace: a.withdrawalLovelace }]
          : [];
      })
      .sort((x, y) => (x.lovelace === y.lovelace ? x.action.id.localeCompare(y.action.id) : x.lovelace > y.lovelace ? -1 : 1))
      .slice(0, TREASURY_ROWS);
    const treasury: RecapPayload['treasury'] =
      withdrawals.length === 0
        ? null
        : {
            rows: withdrawals.map((w) => ({
              gaId: w.action.id,
              title: w.action.title,
              lovelace: w.lovelace.toString(),
              vote: w.cast.current.vote,
            })),
          };

    const posts = input.posts.get(d.drepId);
    const badges = input.badges.get(d.drepId) ?? [];
    let community: RecapPayload['community'] = null;
    if (posts && posts.posts >= MIN_POSTS) community = { posts: posts.posts, upvotes: posts.upvotes, badges };
    else if (badges.length > 0) community = { posts: 0, upvotes: 0, badges };

    const base: Omit<RecapPayload, 'summary'> = {
      drepId: d.drepId,
      name: d.name ?? shortDrepId(d.drepId),
      votes: {
        total: year.length,
        yes: year.filter((c) => c.current.vote === 'Yes').length,
        no: year.filter((c) => c.current.vote === 'No').length,
        abstain: year.filter((c) => c.current.vote === 'Abstain').length,
      },
      participation,
      rationale,
      speed,
      treasury,
      growth: computeGrowth(powerByDrep.get(d.drepId) ?? [], input),
      community,
      archetype: { ...PLACEHOLDER_ARCHETYPE },
      asOf: now,
    };
    payloads.set(d.drepId, { ...base, summary: buildSummary(base) });
  }

  return { cohort: cohortDreps.map((d) => d.drepId), payloads };
}
