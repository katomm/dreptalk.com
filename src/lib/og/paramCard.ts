// Open Graph card models for the protocol parameter archive: one card for the
// /protocol-parameters/ overview and one per parameter page. Shared by the
// /og/protocol-parameters routes (render them), the card list the sync warms
// (version them) and the pages (version their og:image URL), so the URL and
// the stored object change whenever the card would.
import type { CardanoNetwork } from '../config/network.js';
import type { Overview, ParamPage } from '../params/data.js';
import { shortValueText, valueText } from '../params/display.js';
import type { SeriesPoint } from '../params/effects.js';
import { stepSeries } from '../params/effects.js';
import { ogCardVersion } from './version.js';

// Bump when the layout of these two cards changes. Stored cards never expire,
// so a new revision is the only way a changed template reaches a shared URL.
const PARAM_CARD_REVISION = 1;

/** Samples of the mini history line, evenly spread over its epochs. */
export const SPARK_POINTS = 60;

export interface ParamCardModel {
  ledgerKey: string;
  plainName: string;
  /** Today's value, or the last one of a retired parameter. Cost models only ever get their summary. */
  value: string;
  /** The mini history line, empty when the parameter has nothing numeric to draw. */
  spark: number[];
  /** The era that removed a retired parameter, null while it is in use. */
  retiredSince: string | null;
}

// Metrics drawn from the per epoch totals: a new totals epoch moves the line.
const REWARD_METRICS = new Set(['yearlyReturnPer10k', 'treasuryPerEpoch', 'saturationPointAda']);

/**
 * The value in force at evenly spaced epochs from the first point to the last,
 * so a step series keeps its time shape on a line with no axis. Empty for fewer
 * than two points.
 */
export function sampleSteps(points: readonly SeriesPoint[], n: number): number[] {
  if (points.length < 2 || n < 2) return [];
  const first = points[0].epoch;
  const span = points[points.length - 1].epoch - first;
  const out: number[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    const epoch = first + (span * i) / (n - 1);
    while (at + 1 < points.length && points[at + 1].epoch <= epoch) at++;
    out.push(points[at].value);
  }
  return out;
}

/** The card's line: the page's effect series, else the value steps of a single numeric field. */
function sparkPoints(page: ParamPage): SeriesPoint[] {
  if (page.series && page.series.length >= 2) return page.series;
  const { entry, events, freshness } = page;
  if (entry.koiosFields.length !== 1 || entry.ledgerKey === 'costModels') return [];
  const field = entry.koiosFields[0];
  const end = freshness.asOfEpoch ?? events.at(-1)?.epoch ?? 0;
  return stepSeries(
    events,
    (e) => {
      const after = e.changes.find((c) => c.field === field)?.after;
      const n = after == null ? Number.NaN : Number(after);
      return Number.isFinite(n) ? n : null;
    },
    end,
  );
}

/** The value as the page header shows it. */
function cardValue(page: ParamPage): string | null {
  const { entry, current, events } = page;
  if (entry.ledgerKey === 'costModels') return events.length > 0 ? shortValueText(entry, current.values) : null;
  const composite = entry.koiosFields.length > 1 && entry.ledgerKey !== 'protocolVersion';
  return composite ? shortValueText(entry, current.values) : valueText(entry, current.values);
}

export function paramCardModel(page: ParamPage, plainName: string): ParamCardModel {
  return {
    ledgerKey: page.entry.ledgerKey,
    plainName,
    value: cardValue(page) ?? 'No value logged yet',
    spark: sampleSteps(sparkPoints(page), SPARK_POINTS),
    retiredSince: page.current.retiredSince,
  };
}

/**
 * The card's content version: the parameter, its plain name, its last change,
 * today's values and what its line is drawn from. A reward line moves with
 * every new totals epoch, a step line only with its change points (the fee
 * line also steps when the sibling fee field changes). The epoch the log has
 * reached is left out, so the version does not turn over every epoch.
 */
export function paramCardVersion(page: ParamPage, plainName: string): string {
  const { entry, current, events, series, seriesMetric, latestTotals } = page;
  const reward = seriesMetric !== null && REWARD_METRICS.has(seriesMetric) && (series?.length ?? 0) > 0;
  const steps = !reward && series ? series.slice(0, -1).map((p) => `${p.epoch}:${p.value}`).join(',') : '';
  return ogCardVersion([
    'param',
    PARAM_CARD_REVISION,
    entry.slug,
    plainName,
    events.at(-1)?.epoch,
    ...entry.koiosFields.map((f) => (Object.hasOwn(current.values, f) ? current.values[f] : '')),
    current.retiredSince,
    reward ? latestTotals?.epoch : '',
    steps,
  ]);
}

/** The R2 key of a stored card. The overview card uses the slug null. */
export function paramCardKey(network: CardanoNetwork, slug: string | null, version: string): string {
  return `og-cards/${network}/protocol-parameters/${slug ?? 'overview'}-${version}.png`;
}

/** The versioned image path the pages put in og:image. The overview card uses the slug null. */
export function paramCardPath(slug: string | null, version: string): string {
  return slug === null ? `/og/protocol-parameters.png?v=${version}` : `/og/protocol-parameters/${slug}.png?v=${version}`;
}

export interface ParamsIndexCardModel {
  stats: { value: string; label: string }[];
}

export function paramsIndexCardModel(overview: Overview): ParamsIndexCardModel {
  const inUse = overview.rows.filter((r) => r.current.retiredSince === null).length;
  const changes = overview.rows.reduce((sum, r) => sum + r.changeCount, 0);
  const stats = [
    { value: String(inUse), label: 'parameters in use' },
    { value: changes.toLocaleString('en-US'), label: overview.firstYear === null ? 'changes' : `changes since ${overview.firstYear}` },
  ];
  const p = overview.protocol;
  if (p) stats.push({ value: `${p.major}.${p.minor}`, label: `protocol version, ${p.name}` });
  return { stats };
}

export function paramsIndexCardVersion(overview: Overview): string {
  const m = paramsIndexCardModel(overview);
  return ogCardVersion(['params-index', PARAM_CARD_REVISION, ...m.stats.flatMap((s) => [s.value, s.label])]);
}
