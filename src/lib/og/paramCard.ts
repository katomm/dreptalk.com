// Open Graph card models for the protocol parameter archive: one card for the
// /protocol-parameters/ overview and one per parameter page. Shared by the
// /og/protocol-parameters routes (render them), the card list the sync warms
// (version them) and the pages (version their og:image URL), so the URL and
// the stored object change whenever the card would.
import type { CardanoNetwork } from '../config/network.js';
import type { Overview, ParamPage } from '../params/data.js';
import { fieldText, hasSubValues, headlineValue, subFieldLabel } from '../params/display.js';
import { changedValue, type SeriesPoint, stepSeries } from '../params/effects.js';
import { ogCardVersion } from './version.js';

// Bump when the layout of these two cards changes. Stored cards never expire,
// so a new revision is the only way a changed template reaches a shared URL.
const PARAM_CARD_REVISION = 2;

/** Samples of the mini history line, evenly spread over its epochs. */
export const SPARK_POINTS = 60;

export interface ParamCardModel {
  ledgerKey: string;
  plainName: string;
  /** Today's value, or the last one of a retired parameter. Cost models only ever get their summary. */
  value: string;
  /** The mini history line of the parameter's own value, empty when it has nothing numeric to draw. */
  spark: number[];
  /** Key sub-values of a composite with their page labels, listed where a single value card draws its line. */
  subValues: { label: string; value: string }[];
  /** The era that removed a retired parameter, null while it is in use. */
  retiredSince: string | null;
}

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

/**
 * The card's line: the value steps of a single numeric field. The page chart
 * may draw an effect instead (the reward a rate pays, which falls with the
 * reserves), but next to today's value the card line has to show the value.
 */
function sparkPoints(page: ParamPage): SeriesPoint[] {
  const { entry, events, freshness } = page;
  if (entry.koiosFields.length !== 1 || entry.ledgerKey === 'costModels') return [];
  const field = entry.koiosFields[0];
  const end = freshness.asOfEpoch ?? events.at(-1)?.epoch ?? 0;
  return stepSeries(
    events,
    (e) => {
      const n = changedValue(e, field);
      return n !== null && Number.isFinite(n) ? n : null;
    },
    end,
  );
}

// The sub-values a card lists, most consequential first. Each label has to
// fit the right half of the card, so the longest committee labels are left out.
const CARD_SUB_FIELDS: Readonly<Record<string, readonly string[]>> = {
  dRepVotingThresholds: ['dvt_motion_no_confidence', 'dvt_hard_fork_initiation', 'dvt_treasury_withdrawal', 'dvt_update_to_constitution'],
  poolVotingThresholds: ['pvt_motion_no_confidence', 'pvt_hard_fork_initiation', 'pvtpp_security_group'],
};

// The Plutus versions the ledger has cost models for in each era. A later era
// is left unnamed until it is listed here.
const PLUTUS_VERSIONS: Readonly<Record<string, string>> = {
  Alonzo: 'V1',
  Babbage: 'V1, V2',
  Conway: 'V1, V2, V3',
};

function subValues(page: ParamPage): ParamCardModel['subValues'] {
  const { entry, current, events } = page;
  if (entry.ledgerKey === 'costModels') {
    // Only the era and the epoch of the last change, never a value of the tables.
    const last = events.at(-1);
    if (!last) return [];
    const out: ParamCardModel['subValues'] = [];
    if (Object.hasOwn(PLUTUS_VERSIONS, last.era)) out.push({ label: 'Plutus versions', value: PLUTUS_VERSIONS[last.era] });
    out.push({ label: 'Last change', value: `Epoch ${last.epoch}` });
    return out;
  }
  if (!hasSubValues(entry)) return [];
  const fields: readonly string[] = Object.hasOwn(CARD_SUB_FIELDS, entry.ledgerKey) ? CARD_SUB_FIELDS[entry.ledgerKey] : entry.koiosFields;
  return fields
    .filter((f) => Object.hasOwn(current.values, f))
    .map((f) => ({ label: subFieldLabel(f), value: fieldText(f, current.values[f]) }));
}

export function paramCardModel(page: ParamPage, plainName: string): ParamCardModel {
  return {
    ledgerKey: page.entry.ledgerKey,
    plainName,
    value: headlineValue(page.entry, page.current.values, page.events.length > 0) ?? 'No value logged yet',
    spark: sampleSteps(sparkPoints(page), SPARK_POINTS),
    subValues: subValues(page),
    retiredSince: page.current.retiredSince,
  };
}

/**
 * The card's content version: the parameter, its plain name, its last change,
 * today's values and the change points of its line. The line's last point is
 * the epoch the log has reached, which is left out so the version does not
 * turn over every epoch. Sub-values come from today's values and, for cost
 * models, from the last change.
 */
export function paramCardVersion(page: ParamPage, plainName: string): string {
  const { entry, current, events } = page;
  const steps = sparkPoints(page)
    .slice(0, -1)
    .map((p) => `${p.epoch}:${p.value}`)
    .join(',');
  return ogCardVersion([
    'param',
    PARAM_CARD_REVISION,
    entry.slug,
    plainName,
    events.at(-1)?.epoch,
    events.at(-1)?.era,
    ...entry.koiosFields.map((f) => (Object.hasOwn(current.values, f) ? current.values[f] : '')),
    current.retiredSince,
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
