// Pure computation of the yearly DRep recap. No D1 and no fetch: the caller
// builds a RecapInput and stores the payloads. Two passes, because every
// printed share needs the raw values of the whole cohort first.

import { median } from '../analytics/median.js';
import { SPECIAL_DREP_IDS } from '../dreps/special.js';
import { truncateIdMiddle } from '../forum/view.js';
import { assignArchetypes, dimensionValues } from './archetype.js';
import { type FirstCast, firstCasts, inYear, speedGaps } from './casts.js';
import { strictShareBelow } from './rank.js';
import type { RecapDrep, RecapInput, RecapPayload } from './types.js';

export { firstCasts } from './casts.js';

const MIN_YEAR_VOTES = 10;
const MIN_ELIGIBLE = 5;
const MIN_SPEED_VOTES = 5;
const MIN_POSTS = 3;
const TREASURY_ROWS = 6;
const SUMMARY_MAX = 4;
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

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Below this start the percent says little, so the card shows the gain in ada. */
const GROWTH_PCT_MIN_START = 1_000n * 1_000_000n;
/** Growth smaller than this is not shown at all. */
const GROWTH_MIN_GAIN = 1_000_000n;
const GROWTH_MIN_PCT = 1;

type Growth = NonNullable<RecapPayload['growth']>;

function computeGrowth(rows: RecapInput['power'], input: RecapInput): Growth | null {
  const { start: startEpoch, end: endEpoch } = input.yearEpochs;
  const year = rows.filter((r) => r.epoch >= startEpoch && r.epoch <= endEpoch).sort((a, b) => a.epoch - b.epoch);
  if (year.length === 0) return null;
  const first = year[0];
  const last = year[year.length - 1];
  const gain = last.lovelace - first.lovelace;
  if (gain < GROWTH_MIN_GAIN) return null;
  const growthPct = first.lovelace < GROWTH_PCT_MIN_START ? null : Number((gain * 100n) / first.lovelace);
  if (growthPct !== null && growthPct < GROWTH_MIN_PCT) return null;
  const month = (epoch: number) => MONTHS[new Date(input.epochStartMs(epoch)).getUTCMonth()];
  return {
    fromLovelace: first.lovelace.toString(),
    toLovelace: last.lovelace.toString(),
    growthPct,
    series: year.map((r) => r.lovelace.toString()),
    sinceMonth: first.epoch === startEpoch ? null : month(first.epoch),
    endMonth: month(last.epoch),
    delegatorDelta: first.delegators !== null && last.delegators !== null ? last.delegators - first.delegators : null,
  };
}

/** Up to four stats in a fixed order, only from cards that are shown. Raw values, the page formats them. */
function buildSummary(p: Omit<RecapPayload, 'summary'>): RecapPayload['summary'] {
  const stats: RecapPayload['summary'] = [{ key: 'votes', value: p.votes.total }];
  if (p.participation) stats.push({ key: 'participation', value: p.participation.voted });
  if (p.rationale) stats.push({ key: 'rationale', value: p.rationale.pct });
  if (p.speed) stats.push({ key: 'speed', value: p.speed.medianHours });
  if (p.growth) {
    const g = p.growth;
    stats.push({ key: 'growth', value: g.growthPct ?? (BigInt(g.toLovelace) - BigInt(g.fromLovelace)).toString() });
  }
  if (p.treasury) stats.push({ key: 'treasury', value: p.treasury.rows[0].lovelace });
  if (p.community && p.community.posts > 0) stats.push({ key: 'posts', value: p.community.posts });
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

  const cohort = cohortDreps.map((d) => d.drepId);
  const dimensions = dimensionValues(input, cohort);
  dimensions.set(
    'ever-present',
    new Map(raw.flatMap((r) => (r.participation ? [[r.drep.drepId, r.participation.voted / r.participation.eligible]] : []))),
  );
  const archetypes = assignArchetypes(dimensions);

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
        fastest: { gaId: fastest.gaId, title: actions.get(fastest.gaId)?.title ?? null, hours: round3(fastest.hours) },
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

    // A DRep left in no dimension (every value zero or below a minimum) gets
    // the Ever-Present type with the neutral why line, no number.
    const archetype = archetypes.get(d.drepId) ?? { id: 'ever-present', shareBelow: null };

    const base: Omit<RecapPayload, 'summary'> = {
      drepId: d.drepId,
      name: d.name ?? truncateIdMiddle(d.drepId),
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
      archetype,
      asOf: now,
    };
    payloads.set(d.drepId, { ...base, summary: buildSummary(base) });
  }

  return { cohort, payloads };
}
