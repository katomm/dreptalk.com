// Pure display models for the OG cards: map a governance action / DRep plus its
// pre-computed stats into the exact strings, colours and tally the templates
// render. No I/O and no network config (the caller passes expiry-in-ms and the
// avatar data URL), so this is unit-testable in isolation.

import { epochCountdown, headlineComposition, readableType, statusBadge } from '../governance/view.js';
import type { RowVotingInput } from '../governance/view.js';
import { excerptFromHtml, truncateIdMiddle } from '../forum/view.js';
import { excerptFromMarkdown } from '../forum/excerpt.js';
import { computeVotingPowerDelta, formatTrendDelta } from '../dreps/votingPowerTrend.js';
import { formatAda, formatAdaCompact } from '../format/ada.js';
import { isoDate } from '../format/date.js';
import { getCategory } from '../../../config/categories.js';
import { RECENT_VOTING_WINDOW_EPOCHS } from '../analytics/epochStatsContract.js';
import type { NclStatus } from '../governance/ncl.js';
import { offDutyLabel } from '../delegation/delegationView.js';
import { voteDisplay } from '../governance/voteStatement.js';
import { accentForType, BRAND_ACCENT, statusColor, tint, TALLY, MUTED } from './theme.js';
import { sparklinePaths } from './sparkline.js';

/** Hard character caps so a long title/name can never overflow the fixed canvas.
    When it has to cut, it prefers the last word boundary within the limit so the
    ellipsis never lands mid-word (falls back to a hard cut if the only space is
    far from the limit). */
function clamp(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const slice = t.slice(0, max - 1).trimEnd();
  const space = slice.lastIndexOf(' ');
  const cut = space > max * 0.6 ? slice.slice(0, space) : slice;
  return `${cut.trimEnd()}…`;
}

export interface GovCardInput extends RowVotingInput {
  status: string;
  title: string | null;
  abstract: string | null;
  expiryEpoch: number | null;
}

export interface GovCardModel {
  accent: string;
  typeLabel: string;
  title: string;
  subtitle: string | null;
  status: { label: string; color: string; tint: string };
  meta: string;
  // Number-led headline: the leading body's yes share of the counted stake. Denominator-independent
  // (the stored ratification pct), so no non-voting stake is ever mislabeled as No.
  tally: { yesPct: number; role: string } | null;
}

export function govCardModel(
  a: GovCardInput,
  opts: { expiryUnixMs: number | null; now: number; proposerName?: string | null },
): GovCardModel {
  const badge = statusBadge(a.status);
  const tone = statusColor(badge.tone);
  const countdown = epochCountdown(a.expiryEpoch, opts.expiryUnixMs, a.status, opts.now);
  const meta = [countdown, opts.proposerName ? `by ${opts.proposerName}` : null]
    .filter(Boolean)
    .join(', ');
  const t = headlineComposition(a);

  return {
    accent: accentForType(a.type),
    typeLabel: readableType(a.type),
    title: clamp(a.title?.trim() || readableType(a.type), 96),
    // The metadata abstract as a subtitle under the title, mirroring the DRep bio.
    subtitle: a.abstract ? excerptFromMarkdown(a.abstract, 140) : null,
    status: { label: badge.label, color: tone, tint: tint(tone) },
    meta,
    tally: t ? { yesPct: t.yesPct, role: t.role } : null,
  };
}

// One added/removed committee member: the resolved self-declared name (null when
// unknown) and the shortened cold-key label the detail page shows as a fallback.
export interface CommitteeCardInput extends GovCardInput {
  addedCount: number;
  removedCount: number;
}

// One voting body's yes share of the counted stake on a committee action. Committee changes
// are decided by DReps and SPOs; the committee itself does not vote on them.
export interface CommitteeBar {
  label: string;
  yesPct: number;
}
export interface CommitteeCardModel {
  accent: string;
  typeLabel: string;
  title: string;
  status: { label: string; color: string; tint: string };
  meta: string;
  addedCount: number;
  removedCount: number;
  bars: CommitteeBar[];
}

// Committee membership change as a share card: a joining/leaving count summary
// over the DRep and SPO yes-of-counted bars (the two bodies that vote on a
// committee action). Deliberately no per-member names: incoming seats are not yet
// seated, so their key has no hot-to-cold mapping and would render as a raw hash.
export function committeeCardModel(
  a: CommitteeCardInput,
  opts: { expiryUnixMs: number | null; now: number; proposerName?: string | null },
): CommitteeCardModel {
  const badge = statusBadge(a.status);
  const tone = statusColor(badge.tone);
  const countdown = epochCountdown(a.expiryEpoch, opts.expiryUnixMs, a.status, opts.now);
  const meta = [countdown, opts.proposerName ? `by ${opts.proposerName}` : null].filter(Boolean).join(', ');
  const bars: CommitteeBar[] = [];
  if (a.drepYesPct != null) bars.push({ label: 'DReps', yesPct: a.drepYesPct });
  if (a.spoYesPct != null) bars.push({ label: 'SPOs', yesPct: a.spoYesPct });
  return {
    accent: accentForType(a.type),
    typeLabel: readableType(a.type),
    title: clamp(a.title?.trim() || readableType(a.type), 72),
    status: { label: badge.label, color: tone, tint: tint(tone) },
    meta,
    addedCount: a.addedCount,
    removedCount: a.removedCount,
    bars,
  };
}

export interface DrepCardInput {
  drepId: string;
  name: string | null;
  bio: string | null;
  votingPower: number | string | null;
  active: boolean;
  status: string;
  registeredEpoch: number | null;
  /** The DRep's live drep.link handle, shown in place of the truncated id. */
  handle?: string | null;
}

export type DrepStatIcon = 'power' | 'votes' | 'participation' | 'epoch' | 'members' | 'mode';

export interface DrepStat {
  value: string;
  label: string;
  icon: DrepStatIcon;
}

export interface DrepCardModel {
  accent: string;
  name: string;
  idShort: string | null;
  /** drep.link handle for the sub-line. When set it replaces the truncated id there. */
  handle: string | null;
  bio: string | null;
  avatarDataUrl: string;
  stats: DrepStat[];
}

export function drepCardModel(
  d: DrepCardInput,
  opts: {
    avatarDataUrl: string;
    influencePct: number | null;
    votesCast: number;
    participation: { eligible: number; voted: number } | null;
  },
): DrepCardModel {
  const hasName = !!d.name?.trim();
  const idShort = truncateIdMiddle(d.drepId);
  const statusLabel = offDutyLabel(d) ?? 'Active DRep';

  const stats: DrepStat[] = [
    {
      // The ada sign (U+20B3) renders via the bundled single-glyph fallback font
      // (see fonts.ts), since it is absent from the Plus Jakarta Sans subset.
      value: formatAdaCompact(d.votingPower) ?? '0 ₳',
      label: opts.influencePct != null ? `voting power (${opts.influencePct.toFixed(2)}%)` : 'voting power',
      icon: 'power',
    },
    { value: String(opts.votesCast), label: 'votes cast', icon: 'votes' },
  ];
  if (opts.participation && opts.participation.eligible > 0) {
    const pct = Math.round((opts.participation.voted / opts.participation.eligible) * 100);
    stats.push({ value: `${pct}%`, label: 'participation', icon: 'participation' });
  }
  stats.push(
    d.registeredEpoch != null
      ? { value: `Epoch ${d.registeredEpoch}`, label: statusLabel, icon: 'epoch' }
      : { value: statusLabel, label: '', icon: 'epoch' },
  );

  return {
    accent: BRAND_ACCENT,
    name: hasName ? clamp(d.name as string, 40) : idShort,
    idShort: hasName ? idShort : null,
    handle: d.handle ?? null,
    bio: d.bio ? excerptFromHtml(d.bio, 120) : null,
    avatarDataUrl: opts.avatarDataUrl,
    stats,
  };
}

export interface DiscussionCardInput {
  title: string;
  categorySlug: string;
  postCount: number;
  openingPostHtml: string | null;
}

export interface DiscussionCardModel {
  accent: string;
  category: string;
  title: string;
  subtitle: string | null;
  authorName: string | null;
  avatarDataUrl: string | null;
  meta: string;
}

export function discussionCardModel(
  t: DiscussionCardInput,
  opts: { authorName: string | null; avatarDataUrl: string | null },
): DiscussionCardModel {
  const replies = Math.max(0, t.postCount - 1);
  return {
    accent: BRAND_ACCENT,
    category: getCategory(t.categorySlug)?.name ?? 'Discussion',
    title: clamp(t.title, 96),
    // The opening post as a subtitle under the title, mirroring the action abstract.
    subtitle: t.openingPostHtml ? excerptFromHtml(t.openingPostHtml, 140) : null,
    authorName: opts.authorName,
    avatarDataUrl: opts.avatarDataUrl,
    meta: `${replies} ${replies === 1 ? 'reply' : 'replies'}`,
  };
}

export interface ReviewCardModel {
  eyebrow: string;
  title: string;
  figureValue: string;
  figureLabel: string;
  accent: string;
}

export function reviewCardModel(d: {
  epochFrom: number;
  epochTo: number;
  title: string;
  ogFigure: { value: string; label: string };
}): ReviewCardModel {
  return {
    eyebrow: `Governance Review · Epochs ${d.epochFrom} to ${d.epochTo}`,
    title: clamp(d.title, 96),
    figureValue: d.ogFigure.value,
    figureLabel: d.ogFigure.label,
    accent: BRAND_ACCENT,
  };
}

export interface ReviewIndexCardModel {
  eyebrow: string;
  /** Headline of the newest edition, the freshest thing the hub has to show. */
  title: string;
  stats: { value: string; label: string }[];
  accent: string;
}

// The Governance Review hub card. It leads with the newest edition's headline
// rather than the section name (the pill already carries that) and closes on
// two counters, so a share preview shows what the hub currently holds.
export function reviewIndexCardModel(d: {
  latestTitle: string;
  editionCount: number;
  epochFrom: number;
  epochTo: number;
}): ReviewIndexCardModel {
  return {
    eyebrow: 'Governance Review',
    title: clamp(d.latestTitle, 96),
    stats: [
      { value: String(d.editionCount), label: d.editionCount === 1 ? 'edition published' : 'editions published' },
      { value: `${d.epochFrom} to ${d.epochTo}`, label: 'epochs covered' },
    ],
    accent: BRAND_ACCENT,
  };
}

export interface HelpCardInput {
  title: string;
  description: string;
  category: string;
  updated?: Date;
}

// A help guide renders on the discussion card layout: the hub category as the
// pill, the frontmatter description as the subtitle, no author row, and the
// last-updated date (when the guide has one) in the meta line.
export function helpCardModel(g: HelpCardInput): DiscussionCardModel {
  return {
    accent: BRAND_ACCENT,
    category: g.category,
    // Tighter than the other cards: the illustration takes the right third, so
    // the title wraps in a ~720px column and a long one would run past three or
    // four lines into the description.
    title: clamp(g.title, 62),
    subtitle: excerptFromHtml(g.description, 140),
    authorName: null,
    avatarDataUrl: null,
    meta: g.updated ? `Help guide · Updated ${isoDate(g.updated)}` : 'Help guide',
  };
}

export interface TreasuryCardModel {
  accent: string;
  label: string;
  epochRange: string;
  pct: number;
  gaugeColor: string;
  headline: string;
  amounts: string;
}

// Brand purple used for the gauge fill (the light-mode value of --accent;
// satori cannot read CSS custom properties, so the hex is duplicated here).
const GAUGE_COLOR = '#6d28d9';

// Gauge fill clamps at 100% (an over-budget period cannot push the bar past
// its track). Always the brand accent color, matching the in-app NclPanel gauge.
export function treasuryCardModel(status: NclStatus): TreasuryCardModel {
  const { period } = status;
  const pct = Math.min(100, status.consumedPct);
  const consumed = formatAda(String(status.consumedLovelace)) ?? '0 ₳';
  const ceiling = formatAda(String(period.ceilingLovelace)) ?? '';
  const remaining = formatAda(String(status.remainingLovelace)) ?? '0 ₳';

  return {
    accent: accentForType('TreasuryWithdrawals'),
    label: period.label,
    epochRange: `Epochs ${period.startEpoch} to ${period.endEpoch}`,
    pct,
    gaugeColor: GAUGE_COLOR,
    headline: `${status.consumedPct}% consumed`,
    amounts: `${consumed} of ${ceiling}, ${remaining} remaining`,
  };
}

/** One DRep the endpoint has resolved to a display name plus its two snapshots. */
export interface MoverInput {
  name: string;
  snapshot: string | null;
  prev: string | null;
}

export interface MoverRow {
  name: string;
  /** Unsigned percent change, or null when the previous snapshot was zero. */
  pct: string | null;
  /** Absolute ada change, compact (e.g. "2.7M ₳"). */
  ada: string;
}

export interface MoversCardModel {
  accent: string;
  /** Pill label, e.g. "Epoch 643". */
  epochLabel: string;
  subtitle: string;
  gainers: MoverRow[];
  losers: MoverRow[];
}

// The delta strings come straight from the same trend helpers the directory chip
// uses, so the card and the page always agree. Name is clamped because each column
// gets roughly half the canvas beside the figure.
function moverRow(m: MoverInput): MoverRow {
  const display = formatTrendDelta(computeVotingPowerDelta(m.snapshot, m.prev));
  return {
    name: clamp(m.name, 22),
    pct: display?.pct ?? null,
    ada: display?.ada ?? '',
  };
}

export function moversCardModel(input: {
  epoch: number | null;
  gainers: MoverInput[];
  losers: MoverInput[];
}): MoversCardModel {
  return {
    accent: BRAND_ACCENT,
    epochLabel: input.epoch != null ? `Epoch ${input.epoch}` : 'Latest epoch',
    subtitle:
      input.epoch != null
        ? `The biggest DRep voting-power shifts in epoch ${input.epoch}`
        : 'The biggest DRep voting-power shifts this epoch',
    gainers: input.gainers.map(moverRow),
    losers: input.losers.map(moverRow),
  };
}

export interface AnalyticsCardStat {
  value: string;
  label: string;
}

export interface AnalyticsCardChart {
  line: string;
  area: string;
  end: { x: number; y: number };
  fromLabel: string;
  toLabel: string;
}

export interface AnalyticsCardModel {
  accent: string;
  /** e.g. "Epoch 652". */
  epochLabel: string;
  /** Compact total delegated voting power, e.g. "15.6B ₳". */
  totalPowerLabel: string;
  /** e.g. "delegated to 705 DReps". */
  poweredLine: string;
  /** Delegated power over the contiguous epoch series, null while fewer than two epochs are on record. */
  chart: AnalyticsCardChart | null;
  /** Up to three headline facts under the chart. */
  stats: AnalyticsCardStat[];
}

export const ANALYTICS_CHART_WIDTH = 1104;
export const ANALYTICS_CHART_HEIGHT = 170;
/** Horizontal inset so the stroke and the end marker are not clipped at the image edges. */
export const ANALYTICS_CHART_INSET = 8;

/** Lovelace string to whole ada as a number (well inside Number range after the division). */
function lovelaceToAda(lovelace: string): number {
  return Number(BigInt(lovelace) / 1_000_000n);
}

export function analyticsCardModel(input: {
  epoch: number;
  powered: number;
  recentlyVoting: number;
  totalPowerLovelace: string;
  abstainLovelace: string | null;
  /** Fewest DReps whose combined power reaches half of the delegated total, null when unknown. */
  halfCount: number | null;
  circulationLovelace: string | null;
  /** Contiguous epoch series, oldest first, ending in the current epoch. */
  series: { epoch: number; totalDrepPower: string }[];
}): AnalyticsCardModel {
  const paths = sparklinePaths(
    input.series.map((r) => lovelaceToAda(r.totalDrepPower)),
    ANALYTICS_CHART_WIDTH - 2 * ANALYTICS_CHART_INSET,
    ANALYTICS_CHART_HEIGHT - ANALYTICS_CHART_INSET,
  );
  const chart =
    paths && input.series.length >= 2
      ? {
          ...paths,
          fromLabel: `Epoch ${input.series[0].epoch}`,
          toLabel: `Epoch ${input.series[input.series.length - 1].epoch}`,
        }
      : null;
  const stats: AnalyticsCardStat[] = [
    { value: input.recentlyVoting.toLocaleString('en-US'), label: `voted in the last ${RECENT_VOTING_WINDOW_EPOCHS} epochs` },
  ];
  if (input.halfCount != null && input.halfCount > 0) {
    stats.push({ value: input.halfCount.toLocaleString('en-US'), label: 'DReps hold half of the power' });
  }
  const share = circulationShare(input.totalPowerLovelace, input.circulationLovelace);
  if (share != null) {
    stats.push({ value: `${share}%`, label: 'of circulating ada delegated' });
  } else if (input.abstainLovelace != null) {
    stats.push({ value: formatAdaCompact(input.abstainLovelace) ?? '', label: 'held by always abstain' });
  }
  return {
    accent: BRAND_ACCENT,
    epochLabel: `Epoch ${input.epoch}`,
    totalPowerLabel: formatAdaCompact(input.totalPowerLovelace) ?? '',
    poweredLine: `delegated to ${input.powered.toLocaleString('en-US')} DReps`,
    chart,
    stats: stats.slice(0, 3),
  };
}

/** Whole-percent share of the circulating supply, null when the supply is unknown or zero. */
function circulationShare(totalPowerLovelace: string, circulationLovelace: string | null): number | null {
  if (circulationLovelace == null) return null;
  const circ = BigInt(circulationLovelace);
  if (circ <= 0n) return null;
  return Number((BigInt(totalPowerLovelace) * 1000n) / circ) / 10;
}

export interface VoteCardInput {
  name: string | null;
  voterId: string;
  vote: string;
  rationaleText: string;
  actionTitle: string;
  role: 'DRep' | 'SPO';
  /** The DRep's live drep.link handle. Pools have none. */
  handle?: string | null;
}

export interface VoteCardModel {
  name: string;
  idShort: string | null;
  /** drep.link handle for the sub-line. When set it replaces the truncated id there. */
  handle: string | null;
  avatarDataUrl: string;
  /** Reads as a sentence after the name, e.g. "voted No" or "abstained". */
  votePhrase: string;
  voteColor: string;
  actionTitle: string;
  rationaleExcerpt: string;
  roleLabel: 'DRep' | 'SPO';
}

export function voteCardModel(v: VoteCardInput, opts: { avatarDataUrl: string }): VoteCardModel {
  const hasName = !!v.name?.trim();
  const idShort = truncateIdMiddle(v.voterId);
  const { tone } = voteDisplay(v.vote);
  const voteColor = tone === 'yes' ? TALLY.yes : tone === 'no' ? TALLY.no : MUTED;
  // Phrased to follow the name as a sentence: "<Name> voted No". Case-insensitive
  // because an optimistic just-cast vote is stored lowercase ("yes") while synced
  // votes are capitalized ("Yes"); both must read the same on the card.
  const vv = v.vote.trim().toLowerCase();
  const votePhrase = vv === 'yes' ? 'voted Yes' : vv === 'no' ? 'voted No' : vv === 'abstain' ? 'abstained' : 'voted';
  return {
    name: hasName ? clamp(v.name as string, 40) : idShort,
    idShort: hasName ? idShort : null,
    handle: v.handle ?? null,
    avatarDataUrl: opts.avatarDataUrl,
    votePhrase,
    voteColor,
    actionTitle: clamp(v.actionTitle, 90),
    rationaleExcerpt: clamp(v.rationaleText, 200),
    roleLabel: v.role,
  };
}
