// What a protocol parameter value means in ada, for the archive's calculators
// and effect charts. The staking figures reuse the impact model of
// paramImpact.ts (full block production, no fees in the pot) with the stake
// basis of epoch_totals (supply). Pure, no I/O.
import { type ModelParams, maxPool, pot } from '../governance/paramImpact.js';
import { EXAMPLE_OUTPUTS, UTXO_OVERHEAD_BYTES } from '../governance/utxoImpact.js';
import { EPOCHS_PER_YEAR } from '../treasury/runwayProjection.js';
import type { EpochTotalsRow } from './epochTotals.js';
import type { HistoryEvent } from './history.js';

/** A simple ada transfer: one input, two outputs, one signature. */
export const SIMPLE_TRANSFER_BYTES = 300;

/** An estimated ada amount, rounded to what an estimate can claim. */
export function approxAda(ada: number): string {
  const digits = ada >= 100 ? 0 : ada >= 1 ? 2 : 4;
  return `${ada.toLocaleString('en-US', { maximumFractionDigits: digits })} ada`;
}

/** The ledger's linear fee: a per byte plus b fixed, in lovelace. */
export function txFeeLovelace(a: bigint, b: bigint, sizeBytes: number): bigint {
  return a * BigInt(sizeBytes) + b;
}

/**
 * The Alonzo size of a plain ada output in words: utxoEntrySizeWithoutVal (27) plus 2 for an
 * ada-only value. Alonzo priced this size per word, Babbage prices the serialized bytes.
 */
export const ALONZO_PLAIN_OUTPUT_WORDS = 29;

const PLAIN_OUTPUT_BYTES = EXAMPLE_OUTPUTS.find((o) => o.id === 'plain')?.bytes ?? 0;

/**
 * The minimum lovelace of a plain ada output at a UTxO cost. Per word (Alonzo) it is 29 words
 * times the cost, per byte (Babbage and later) it is (160 + 71 bytes) times the cost.
 */
export function plainOutputMinLovelace(rate: number, perWord: boolean): number {
  return perWord ? ALONZO_PLAIN_OUTPUT_WORDS * rate : (UTXO_OVERHEAD_BYTES + PLAIN_OUTPUT_BYTES) * rate;
}

export const REF_SCRIPT_TIER_BYTES = 25_600;
export const REF_SCRIPT_MULTIPLIER = 1.2;

/**
 * The Conway reference script fee: every started tier of 25,600 bytes costs 1.2 times the tier
 * before it per byte, floored to whole lovelace at the end like the ledger does.
 */
export function refScriptFeeLovelace(costPerByte: number, scriptBytes: number): number {
  let total = 0;
  let price = costPerByte;
  let left = scriptBytes;
  while (left > 0) {
    const bytes = Math.min(left, REF_SCRIPT_TIER_BYTES);
    total += bytes * price;
    left -= bytes;
    price *= REF_SCRIPT_MULTIPLIER;
  }
  // Round away the float drift of the repeated 1.2 (21.599999... per byte) before flooring,
  // assuming no real fee has a fraction below 1e-6 lovelace.
  return Math.floor(Math.round(total * 1e6) / 1e6);
}

/** The stake at which a pool saturates: supply / k. */
export function saturationPointAda(supplyAda: number, k: number): number {
  return supplyAda / k;
}

/**
 * Yearly reward of 10,000 ada delegated to an unsaturated pool with zero pledge and full
 * performance, before pool fees.
 */
export function yearlyReturnPer10kAda(t: { reservesAda: number; supplyAda: number }, p: ModelParams): number {
  const share = maxPool(10_000, 0, p.k, p.a0, t.supplyAda);
  return share * pot(t, p) * EPOCHS_PER_YEAR;
}

/**
 * The ada the treasury takes from the reserves per epoch (rho times tau of the reserves). Only the
 * reserves share: transaction fees are left out and block production is full (eta 1).
 */
export function treasuryPerEpochAda(reservesAda: number, rho: number, tau: number): number {
  return reservesAda * rho * tau;
}

/** The example pool size of the minimum pool cost and pledge calculators. */
export const EXAMPLE_POOL_STAKE_ADA = 10_000_000;

/**
 * Yearly reward of 10,000 ada delegated to a pool of poolStakeAda with zero pledge and zero
 * margin, after the pool takes its fixed cost. Zero when the pool does not earn its cost.
 */
export function yearlyReturnAfterCostPer10kAda(
  t: { reservesAda: number; supplyAda: number },
  p: ModelParams,
  minPoolCostAda: number,
  poolStakeAda: number,
): number {
  const poolReward = maxPool(poolStakeAda, 0, p.k, p.a0, t.supplyAda) * pot(t, p);
  const forMembers = Math.max(0, poolReward - minPoolCostAda);
  return (forMembers * 10_000 * EPOCHS_PER_YEAR) / poolStakeAda;
}

/**
 * How much more a pool of poolStakeAda earns with pledgeAda pledged than with none, in percent.
 * The pledge counts at most up to the pool's stake.
 */
export function pledgeBonusPercent(t: { supplyAda: number }, p: ModelParams, poolStakeAda: number, pledgeAda: number): number {
  const pledge = Math.min(pledgeAda, poolStakeAda);
  const withPledge = maxPool(poolStakeAda, pledge, p.k, p.a0, t.supplyAda);
  const without = maxPool(poolStakeAda, 0, p.k, p.a0, t.supplyAda);
  return (withPledge / without - 1) * 100;
}

// Effect metrics computed for every epoch from that epoch's totals, so they
// move with the reserves even while the parameter stays the same.
const PER_EPOCH_METRICS: ReadonlySet<string> = new Set(['yearlyReturnPer10k', 'treasuryPerEpoch', 'saturationPointAda']);

/** Whether a series metric is drawn from the per epoch totals rather than stepping with the parameter. */
export const isPerEpochMetric = (metric: string | null): boolean => metric !== null && PER_EPOCH_METRICS.has(metric);

export interface SeriesPoint {
  epoch: number;
  value: number;
}

/** The value of one field in an event, null when the event does not change it. */
export function changedValue(event: HistoryEvent, field: string): number | null {
  const after = event.changes.find((c) => c.field === field)?.after;
  return after == null ? null : Number(after);
}

/**
 * A step series of the value in force: one point per change epoch up to lastEpoch, and a last
 * point at lastEpoch with the value then in force. Events without a value are skipped. A
 * retirement event ends the series instead: its last point is at the retirement epoch with the
 * last value, and lastEpoch is ignored. For a composite parameter, toValue must return null when
 * its own sub-field is not in e.changes, so changes of sibling fields add no points.
 */
export function stepSeries(events: readonly HistoryEvent[], toValue: (e: HistoryEvent) => number | null, lastEpoch: number): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  let end = lastEpoch;
  for (const event of events) {
    if (event.retirement) {
      end = event.epoch;
      break;
    }
    if (event.epoch > lastEpoch) continue;
    const value = toValue(event);
    if (value === null) continue;
    points.push({ epoch: event.epoch, value });
  }
  const last = points.at(-1);
  if (last && last.epoch < end) points.push({ epoch: end, value: last.value });
  return points;
}

/**
 * One point per epoch from that epoch's pots and the parameters in force: the yearly return per
 * 10,000 ada, the ada sent to the treasury, or the saturation point. Epochs without parameters
 * are skipped.
 */
export function rewardSeries(
  totals: readonly EpochTotalsRow[],
  paramsAt: (epoch: number) => ModelParams | null,
  metric: 'return' | 'treasury' | 'saturation',
): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const row of totals) {
    const p = paramsAt(row.epoch);
    if (!p) continue;
    const value =
      metric === 'return'
        ? yearlyReturnPer10kAda(row, p)
        : metric === 'treasury'
          ? treasuryPerEpochAda(row.reservesAda, p.rho, p.tau)
          : saturationPointAda(row.supplyAda, p.k);
    points.push({ epoch: row.epoch, value });
  }
  return points;
}
