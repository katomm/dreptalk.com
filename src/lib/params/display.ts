// Display helpers for the protocol parameter archive pages: a parameter's
// plain name, its value with a unit, the filled "for you" sentence and the
// numeric limits as positions on a small rail. Values come in as the
// normalised decimal strings of the param_changes log (Koios epoch_params
// units: lovelace, bytes, epochs, ratios as decimals).
import { compareRational, formatRationalDecimal, formatRationalPercent, parseDecimal, type Rational, rationalToNumber } from '../format/rational.js';
import type { ArchiveEntry } from './archive.js';
import { GUARDRAILS, effectiveLimits } from './guardrails.js';

/** Plain names by archive slug, from the parameters content collection. */
export type PlainNames = Readonly<Record<string, string>>;

/**
 * The parameter's plain name, shown under its ledger name. The content test
 * guarantees a file per slug, the ledger key only stands in for a missing one.
 */
export function plainName(entry: Pick<ArchiveEntry, 'slug' | 'ledgerKey'>, names: PlainNames): string {
  return Object.hasOwn(names, entry.slug) ? names[entry.slug] : entry.ledgerKey;
}

type Unit = 'ada' | 'lovelacePerByte' | 'lovelace' | 'percent' | 'wholePercent' | 'bytes' | 'epochs' | 'decimal' | 'count';

// The display unit of each epoch_params field. Fields not listed show as plain numbers.
const UNITS: Readonly<Record<string, Unit>> = {
  min_fee_a: 'lovelacePerByte',
  min_fee_b: 'ada',
  min_fee_ref_script_cost_per_byte: 'lovelacePerByte',
  coins_per_utxo_size: 'lovelacePerByte',
  min_utxo_value: 'ada',
  key_deposit: 'ada',
  pool_deposit: 'ada',
  drep_deposit: 'ada',
  gov_action_deposit: 'ada',
  min_pool_cost: 'ada',
  monetary_expand_rate: 'percent',
  treasury_growth_rate: 'percent',
  influence: 'decimal',
  decentralisation: 'decimal',
  collateral_percent: 'wholePercent',
  max_block_size: 'bytes',
  max_tx_size: 'bytes',
  max_bh_size: 'bytes',
  max_val_size: 'bytes',
  max_epoch: 'epochs',
  gov_action_lifetime: 'epochs',
  drep_activity: 'epochs',
  committee_max_term_length: 'epochs',
  price_mem: 'lovelace',
  price_step: 'lovelace',
};

// Voting thresholds are ratios: dvt_ for DReps, pvt_ and the security group's pvtpp_ for pools.
const isThreshold = (field: string): boolean => field.startsWith('dvt_') || field.startsWith('pvt_') || field.startsWith('pvtpp_');

const unitOf = (field: string): Unit => (Object.hasOwn(UNITS, field) ? UNITS[field] : isThreshold(field) ? 'percent' : 'count');

function toRational(value: string): Rational | null {
  const r = parseDecimal(value, 40);
  return r.ok ? r.value : null;
}

/** A decimal with thousands separators in its whole part. */
export function grouped(decimal: string): string {
  const [whole, frac] = decimal.split('.');
  const g = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? g : `${g}.${frac}`;
}

/** A lovelace amount (a decimal string) as ada, every significant digit kept: "170 ada", "0.000044 ada". */
export function adaText(lovelace: string): string {
  const q = toRational(lovelace);
  if (!q) return `${lovelace} lovelace`;
  return `${grouped(formatRationalDecimal({ n: q.n, d: q.d * 1_000_000n }))} ada`;
}

/** One field's value with its unit. Unreadable values are shown as they are. */
export function fieldText(field: string, value: string): string {
  const q = toRational(value);
  if (!q) return value;
  const plain = grouped(formatRationalDecimal(q));
  switch (unitOf(field)) {
    case 'ada':
      return adaText(value);
    case 'lovelacePerByte':
      return `${plain} lovelace per byte`;
    case 'lovelace':
      return `${plain} lovelace`;
    case 'percent':
      return formatRationalPercent(q);
    case 'wholePercent':
      return `${plain}%`;
    case 'bytes':
      return `${plain} bytes`;
    case 'epochs':
      return `${plain} ${value === '1' ? 'epoch' : 'epochs'}`;
    default:
      return plain;
  }
}

/** Plain labels of the sub-values of the composite parameters, by Koios field. */
export const SUB_FIELD_LABELS: Readonly<Record<string, string>> = {
  max_tx_ex_mem: 'Memory',
  max_tx_ex_steps: 'Steps',
  max_block_ex_mem: 'Memory',
  max_block_ex_steps: 'Steps',
  price_mem: 'Price per memory unit',
  price_step: 'Price per step',
  dvt_motion_no_confidence: 'Motion of no confidence',
  dvt_committee_normal: 'Committee update, normal state',
  dvt_committee_no_confidence: 'Committee update, state of no confidence',
  dvt_update_to_constitution: 'New constitution',
  dvt_hard_fork_initiation: 'Hard fork initiation',
  dvt_p_p_network_group: 'Network parameter changes',
  dvt_p_p_economic_group: 'Economic parameter changes',
  dvt_p_p_technical_group: 'Technical parameter changes',
  dvt_p_p_gov_group: 'Governance parameter changes',
  dvt_treasury_withdrawal: 'Treasury withdrawal',
  pvt_motion_no_confidence: 'Motion of no confidence',
  pvt_committee_normal: 'Committee update, normal state',
  pvt_committee_no_confidence: 'Committee update, state of no confidence',
  pvt_hard_fork_initiation: 'Hard fork initiation',
  pvtpp_security_group: 'Security relevant parameter changes',
  protocol_major: 'Major version',
  protocol_minor: 'Minor version',
};

/** A sub-value's plain label, the Koios field itself when it has none. */
export const subFieldLabel = (field: string): string => (Object.hasOwn(SUB_FIELD_LABELS, field) ? SUB_FIELD_LABELS[field] : field);

/** Whether the parameter spans several epoch_params fields. */
export function isMultiField(entry: Pick<ArchiveEntry, 'koiosFields'>): boolean {
  return entry.koiosFields.length > 1;
}

/** Whether the page lists the parameter's fields as labelled sub-values (the protocol version reads as one value). */
export function hasSubValues(entry: Pick<ArchiveEntry, 'koiosFields' | 'ledgerKey'>): boolean {
  return isMultiField(entry) && entry.ledgerKey !== 'protocolVersion';
}

/** Whether the parameter is shown as a short summary on the overview and opened on its own page for the values. */
export function isComposite(entry: ArchiveEntry): boolean {
  return isMultiField(entry) || entry.ledgerKey === 'costModels';
}

const EXEC_UNITS = new Set(['maxTxExecutionUnits', 'maxBlockExecutionUnits']);

/** The full value with its units, null when the log holds none. */
export function valueText(entry: ArchiveEntry, values: Readonly<Record<string, string>>): string | null {
  const v = (f: string | undefined) => (f !== undefined && Object.hasOwn(values, f) ? values[f] : undefined);
  const [a, b] = entry.koiosFields;
  if (entry.ledgerKey === 'costModels') return null;
  if (entry.ledgerKey === 'protocolVersion') {
    const major = v(a);
    return major === undefined ? null : `${major}.${v(b) ?? '0'}`;
  }
  if (EXEC_UNITS.has(entry.ledgerKey)) {
    const mem = v(a);
    const steps = v(b);
    return mem === undefined || steps === undefined ? null : `${fieldText(a, mem)} memory units and ${fieldText(b, steps)} steps`;
  }
  if (entry.ledgerKey === 'executionUnitPrices') {
    const mem = v(a);
    const step = v(b);
    return mem === undefined || step === undefined ? null : `${fieldText(a, mem)} per memory unit and ${fieldText(b, step)} per step`;
  }
  if (entry.koiosFields.length > 1) {
    const n = entry.koiosFields.filter((f) => v(f) !== undefined).length;
    return n === 0 ? null : `${n} thresholds`;
  }
  const one = v(a);
  return one === undefined ? null : fieldText(a, one);
}

/**
 * The value as the overview table shows it: composites as a short summary,
 * null when none of the entry's fields has a value. Cost models never carry
 * a value here, so their summary is shown whenever the caller has a logged row.
 */
export function shortValueText(entry: ArchiveEntry, values: Readonly<Record<string, string>>): string | null {
  if (entry.ledgerKey === 'costModels') return 'one table per Plutus version';
  if (!entry.koiosFields.some((f) => Object.hasOwn(values, f))) return null;
  if (EXEC_UNITS.has(entry.ledgerKey)) return 'memory and steps';
  if (entry.ledgerKey === 'executionUnitPrices') return 'memory and step prices';
  return valueText(entry, values);
}

/** The logged sub-values of a parameter as labelled lines, in the order of the given fields. */
export function subValueLines(
  values: Readonly<Record<string, string>>,
  fields: readonly string[],
): { label: string; value: string }[] {
  return fields.filter((f) => Object.hasOwn(values, f)).map((f) => ({ label: subFieldLabel(f), value: fieldText(f, values[f]) }));
}

/**
 * The overview's value lines: the script limits and prices show their two
 * numbers so they can be compared at a glance, every other parameter keeps
 * its one-line value. Null when a value is missing.
 */
export function overviewLines(entry: ArchiveEntry, values: Readonly<Record<string, string>>): { label: string; value: string }[] | null {
  if (!EXEC_UNITS.has(entry.ledgerKey) && entry.ledgerKey !== 'executionUnitPrices') return null;
  const lines = subValueLines(values, entry.koiosFields);
  return lines.length === entry.koiosFields.length ? lines : null;
}

/**
 * The value a page header, a share card and the overview show: the short
 * summary of a composite, the full value otherwise. Cost models only show
 * their summary once the log has a row for them.
 */
export function headlineValue(entry: ArchiveEntry, values: Readonly<Record<string, string>>, hasEvents: boolean): string | null {
  return entry.ledgerKey === 'costModels' && !hasEvents ? null : shortValueText(entry, values);
}

/** The entry's "for you" sentence with today's value filled in, null when a needed value is missing. */
export function forYouText(entry: ArchiveEntry, values: Readonly<Record<string, string>>): string | null {
  let out = entry.forYou;
  if (out.includes('{value}')) {
    const v = valueText(entry, values);
    if (v === null) return null;
    out = out.replaceAll('{value}', v);
  }
  if (out.includes('{valueAda}')) {
    const field = entry.koiosFields[0];
    if (!Object.hasOwn(values, field)) return null;
    out = out.replaceAll('{valueAda}', adaText(values[field]));
  }
  return out;
}

export interface RailModel {
  /** Left edge and width of the allowed zone, in percent of the rail. */
  zoneFrom: number;
  zoneWidth: number;
  /** Today's value in percent of the rail, clamped to it. */
  dot: number;
  /** The limits in words, e.g. "30 lovelace per byte to 1,000 lovelace per byte" or "at least 1". */
  text: string;
}

/**
 * Today's value on the constitution's numeric limits, null when the parameter
 * has no numeric limit (or is a composite, retired, or has no value).
 */
export function railModel(entry: ArchiveEntry, values: Readonly<Record<string, string>>): RailModel | null {
  if (isComposite(entry) || entry.retiredSinceMajor !== null) return null;
  if (!Object.hasOwn(GUARDRAILS, entry.ledgerKey)) return null;
  const field = entry.koiosFields[0];
  const q = Object.hasOwn(values, field) ? toRational(values[field]) : null;
  if (!q) return null;
  const limits = effectiveLimits(GUARDRAILS[entry.ledgerKey]);
  // "Not negative" alone is a minimum of zero: the rail starts there, and the text names it.
  const min = limits.min && limits.min.n > 0n ? limits.min : null;
  const floor = !min && limits.min && limits.min.n === 0n ? limits.min : null;
  const max = limits.max;
  if (!min && !max && !floor) return null;
  const value = rationalToNumber(q);
  // A parameter that must not be decreased can only go up from today's value.
  const fromToday = limits.noDecrease && (!min || compareRational(q, min) > 0);
  const lo = fromToday ? value : min ? rationalToNumber(min) : 0;
  const hiLimit = max ? rationalToNumber(max) : null;
  // A limit with no maximum is drawn up to twice the larger of value and minimum.
  const hi = hiLimit ?? Math.max(value, lo, 1) * 2;
  // Below a minimum of zero the rail starts at zero, otherwise a little below the minimum.
  const start = lo > 0 ? lo - (hi - lo) * 0.1 : 0;
  const end = hiLimit !== null ? hi + (hi - lo) * 0.1 : hi;
  const pct = (x: number) => Math.min(100, Math.max(0, ((x - start) / (end - start)) * 100));
  const zoneFrom = pct(lo);
  const zoneTo = hiLimit !== null ? pct(hiLimit) : 100;
  const bound = (r: Rational) => fieldText(field, formatRationalDecimal(r));
  const low = fromToday ? q : (min ?? floor);
  const range = low && max ? `${bound(low)} to ${bound(max)}` : low ? `at least ${bound(low)}` : `at most ${bound(max as Rational)}`;
  const text = fromToday ? `${range}, no decrease` : range;
  return { zoneFrom, zoneWidth: zoneTo - zoneFrom, dot: pct(value), text };
}
