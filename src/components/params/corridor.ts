// The constitution's numeric limits of one parameter value as a corridor on
// the parameter page: the allowed zone, today's value, the open proposals and
// both ends translated into what they mean in ada. Pure, the page renders it.
import { EXAMPLE_OUTPUTS, minAdaLovelace } from '@/lib/governance/utxoImpact.js';
import type { ArchiveEntry } from '@/lib/params/archive.js';
import type { OpenProposal } from '@/lib/params/data.js';
import { adaText, isMultiField } from '@/lib/params/display.js';
import {
  approxAda,
  EXAMPLE_POOL_STAKE_ADA,
  pledgeBonusPercent,
  refScriptFeeLovelace,
  SIMPLE_TRANSFER_BYTES,
  saturationPointAda,
  treasuryPerEpochAda,
  txFeeLovelace,
  yearlyReturnAfterCostPer10kAda,
  yearlyReturnPer10kAda,
} from '@/lib/params/effects.js';
import { effectiveLimits, GUARDRAILS, type Guardrail } from '@/lib/params/guardrails.js';
import { rationalToNumber } from '@/lib/format/rational.js';

export interface CorridorModel {
  kind: 'interval' | 'halfLine' | 'none';
  min: number | null;
  max: number | null;
  noDecrease: boolean;
  /** Today's value, null when the log holds none. */
  current: number | null;
  proposed: number[];
  /** The rules that stay text under the corridor: (~), (x) and cross-parameter rules. */
  texts: Guardrail[];
  /** Both ends in effect units, null where there is no end or no effect to name. */
  endLabels: [string | null, string | null];
  /** The rule that sets the drawn minimum or maximum, for its ID on the bound. */
  minRule: Guardrail | null;
  maxRule: Guardrail | null;
  /**
   * The checked "not negative" rule when it is the only lower limit. The rail
   * starts at zero, and the lower end names the rule as "at least 0".
   */
  floorRule: Guardrail | null;
}

/** Whether a rule is drawn on the corridor (a checked limit) rather than listed as text. */
const isDrawn = (g: Guardrail): boolean =>
  g.binding === 'y' && (g.kind === 'min' || g.kind === 'max' || g.kind === 'notNegative' || g.kind === 'notZero');

/** The rules of exactly this sub-value (or of the whole parameter for null) that stay text. */
export function textRules(rails: readonly Guardrail[], subField: string | null): Guardrail[] {
  return rails.filter((g) => g.subField === subField && !isDrawn(g));
}

/**
 * Every rule once, for the full list. A rule with both a minimum and a maximum
 * (VT-GEN-01 and the threshold ranges) is stored as two entries with one text.
 */
export function uniqueRules(rails: readonly Guardrail[]): Guardrail[] {
  const seen = new Set<string>();
  return rails.filter((g) => {
    const key = `${g.id} ${g.subField ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The checked rule whose bound equals the limit, preferring the sub-value's own rule. */
function boundingRule(rails: readonly Guardrail[], subField: string | null, kind: 'min' | 'max', value: number): Guardrail | null {
  const candidates = rails.filter(
    (g) => g.kind === kind && g.binding === 'y' && g.bound && (g.subField === null || g.subField === subField) && rationalToNumber(g.bound) === value,
  );
  // The specific range rule (VT-GEN-02a) names the bound better than the general one (VT-GEN-01).
  return candidates.at(-1) ?? null;
}

/** The checked "not negative" rule of exactly this sub-value or of the whole parameter. */
function notNegativeRule(rails: readonly Guardrail[], subField: string | null): Guardrail | null {
  return rails.find((g) => g.kind === 'notNegative' && g.binding === 'y' && (g.subField === null || g.subField === subField)) ?? null;
}

/**
 * The numeric limits of one value: the intersection of the checked rules. A
 * minimum of zero from "not negative" alone stays out of min, so the rail
 * starts at zero. The rule is kept as the floor, and the lower end names it.
 */
export function corridorModel(
  rails: readonly Guardrail[],
  subField: string | null,
  current: number | null,
  proposed: number[],
  toEffect: (v: number) => string | null,
): CorridorModel {
  const limits = effectiveLimits(rails, subField);
  const min = limits.min && limits.min.n > 0n ? rationalToNumber(limits.min) : null;
  const max = limits.max ? rationalToNumber(limits.max) : null;
  const floorRule = min === null && limits.min && limits.min.n === 0n ? notNegativeRule(rails, subField) : null;
  const kind = min !== null && max !== null ? 'interval' : min !== null || max !== null || floorRule ? 'halfLine' : 'none';
  return {
    kind,
    min,
    max,
    noDecrease: limits.noDecrease,
    current: current !== null && Number.isFinite(current) ? current : null,
    proposed,
    texts: textRules(rails, subField),
    endLabels: [min === null ? null : toEffect(min), max === null ? null : toEffect(max)],
    minRule: min === null ? null : boundingRule(rails, subField, 'min', min),
    maxRule: max === null ? null : boundingRule(rails, subField, 'max', max),
    floorRule,
  };
}

export interface CorridorScale {
  /** Positions in percent of the rail. */
  zoneFrom: number;
  zoneTo: number;
  current: number | null;
  proposed: number[];
}

/** The positions of the zone, today's value and the proposals on one rail. */
export function corridorScale(m: CorridorModel): CorridorScale {
  const values = [m.current, ...m.proposed].filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = m.min ?? 0;
  // Without a maximum the rail runs to twice the largest value it has to show.
  const hi = m.max ?? Math.max(lo, ...values, 1) * 2;
  const span = hi - lo || 1;
  let start = m.min !== null ? Math.max(0, lo - span * 0.1) : 0;
  let end = m.max !== null ? hi + span * 0.1 : hi;
  for (const v of values) {
    if (v < start) start = v;
    if (v > end) end = v + span * 0.05;
  }
  const pct = (x: number) => Math.min(100, Math.max(0, ((x - start) / (end - start || 1)) * 100));
  return {
    zoneFrom: m.min !== null ? pct(m.min) : 0,
    zoneTo: m.max !== null ? pct(m.max) : 100,
    current: m.current === null ? null : pct(m.current),
    proposed: m.proposed.map(pct),
  };
}

/** The inputs an effect needs beside the value itself. */
export interface EffectContext {
  /** Values in force at the end of the log (normalised decimal strings). */
  inForce: Readonly<Record<string, string>>;
  /** The pots of the newest epoch, for the reward effects. */
  totals: { reservesAda: number; supplyAda: number } | null;
}

const DAYS_PER_EPOCH = 5;
/** The example pledge of the pledge influence effect. */
export const EXAMPLE_PLEDGE_ADA = 100_000;
/** The example output of the minimum ada effect on the corridor. */
export const CORRIDOR_OUTPUT = EXAMPLE_OUTPUTS.find((o) => o.id === 'tokens10') ?? EXAMPLE_OUTPUTS[0];

/** A value in force as a number, null when it is missing or not a number. */
export function inForceNumber(inForce: Readonly<Record<string, string>>, field: string): number | null {
  const v = Object.hasOwn(inForce, field) ? Number(inForce[field]) : Number.NaN;
  return Number.isFinite(v) ? v : null;
}

const num = (ctx: EffectContext, field: string): number | null => inForceNumber(ctx.inForce, field);

/** What a rule's binding means, in words. */
export const BINDING_LABELS: Readonly<Record<Guardrail['binding'], string>> = {
  y: 'checked by the guardrails script',
  '~': 'not checked by the guardrails script',
  x: 'not checkable on chain',
};

/** The reward model parameters in force, with one of them replaced by the value under test. */
function modelWith(ctx: EffectContext, field: string, v: number) {
  const get = (f: string) => (f === field ? v : num(ctx, f));
  const k = get('optimal_pool_count');
  const a0 = get('influence');
  const rho = get('monetary_expand_rate');
  const tau = get('treasury_growth_rate');
  return k === null || a0 === null || rho === null || tau === null ? null : { k, a0, rho, tau };
}

/**
 * What a value of the field means in ada (or days), as a short phrase, for the
 * corridor's ends. Null for fields without such an effect or with inputs missing.
 */
export function effectFormatter(entry: ArchiveEntry, field: string, ctx: EffectContext): (v: number) => string | null {
  switch (field) {
    case 'min_fee_a':
    case 'min_fee_b':
      return (v) => {
        const a = field === 'min_fee_a' ? v : num(ctx, 'min_fee_a');
        const b = field === 'min_fee_b' ? v : num(ctx, 'min_fee_b');
        if (a === null || b === null) return null;
        const fee = txFeeLovelace(BigInt(Math.round(a)), BigInt(Math.round(b)), SIMPLE_TRANSFER_BYTES);
        return `a simple transfer of ${SIMPLE_TRANSFER_BYTES} bytes pays ${adaText(String(fee))}`;
      };
    case 'min_fee_ref_script_cost_per_byte':
      return (v) => `a 10,000 byte reference script adds ${adaText(String(refScriptFeeLovelace(v, 10_000)))}`;
    case 'coins_per_utxo_size':
      return (v) => `${CORRIDOR_OUTPUT.phrase} locks ${adaText(String(minAdaLovelace(CORRIDOR_OUTPUT.bytes, BigInt(Math.round(v)))))}`;
    case 'optimal_pool_count':
      return (v) => (ctx.totals && v > 0 ? `pools saturate at about ${approxAda(saturationPointAda(ctx.totals.supplyAda, v))}` : null);
    case 'monetary_expand_rate':
      return (v) => {
        const p = modelWith(ctx, field, v);
        if (!p || !ctx.totals) return null;
        return `10,000 ada earn about ${approxAda(yearlyReturnPer10kAda(ctx.totals, p))} a year`;
      };
    case 'treasury_growth_rate':
      return (v) => {
        const rho = num(ctx, 'monetary_expand_rate');
        if (rho === null || !ctx.totals) return null;
        return `the treasury gets about ${approxAda(treasuryPerEpochAda(ctx.totals.reservesAda, rho, v))} per epoch`;
      };
    case 'min_pool_cost':
      return (v) => {
        const p = modelWith(ctx, field, v);
        if (!p || !ctx.totals) return null;
        const yearly = yearlyReturnAfterCostPer10kAda(ctx.totals, p, v / 1e6, EXAMPLE_POOL_STAKE_ADA);
        return `10,000 ada in a pool of 10 million ada earn about ${approxAda(yearly)} a year`;
      };
    case 'influence':
      return (v) => {
        const p = modelWith(ctx, field, v);
        if (!p || !ctx.totals) return null;
        const bonus = pledgeBonusPercent(ctx.totals, p, EXAMPLE_POOL_STAKE_ADA, EXAMPLE_PLEDGE_ADA);
        return `a pledge of 100,000 ada adds about ${bonus.toLocaleString('en-US', { maximumFractionDigits: 2 })}% to a pool of 10 million ada`;
      };
    default:
      if (entry.effect === 'epochs') return (v) => `about ${(v * DAYS_PER_EPOCH).toLocaleString('en-US')} days`;
      return () => null;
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

export interface EntryCorridor {
  field: string;
  /** The sub-value's label, null for a single value parameter. */
  label: string | null;
  model: CorridorModel;
  proposals: { id: string; title: string; value: number }[];
}

/**
 * One corridor per value of the parameter: one for a single value, one per
 * sub-value of a composite. Empty for a parameter without guardrails (retired
 * parameters, the protocol version).
 */
export function entryCorridors(
  entry: ArchiveEntry,
  values: Readonly<Record<string, string>>,
  open: readonly OpenProposal[],
  ctx: EffectContext,
): EntryCorridor[] {
  const rails = Object.hasOwn(GUARDRAILS, entry.ledgerKey) ? GUARDRAILS[entry.ledgerKey] : undefined;
  if (!rails || entry.retiredSinceMajor !== null) return [];
  const composite = isMultiField(entry);
  return entry.koiosFields.map((field) => {
    const raw = Object.hasOwn(values, field) ? Number(values[field]) : Number.NaN;
    const proposals = open.flatMap((p) => {
      const v = Object.hasOwn(p.values, field) ? p.values[field] : undefined;
      return typeof v === 'number' && Number.isFinite(v) ? [{ id: p.id, title: p.title, value: v }] : [];
    });
    return {
      field,
      label: composite ? subFieldLabel(field) : null,
      model: corridorModel(
        rails,
        composite ? field : null,
        Number.isFinite(raw) ? raw : null,
        proposals.map((p) => p.value),
        effectFormatter(entry, field, ctx),
      ),
      proposals,
    };
  });
}
