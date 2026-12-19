import { describe, expect, test } from 'vitest';
import { EXAMPLE_OUTPUTS, minAdaLovelace } from '../governance/utxoImpact.js';
import type { EpochTotalsRow } from './epochTotals.js';
import type { HistoryEvent } from './history.js';
import {
  EXAMPLE_POOL_STAKE_ADA,
  pledgeBonusPercent,
  plainOutputMinLovelace,
  refScriptFeeLovelace,
  rewardSeries,
  saturationPointAda,
  stepSeries,
  treasuryPerEpochAda,
  txFeeLovelace,
  yearlyReturnAfterCostPer10kAda,
  yearlyReturnPer10kAda,
} from './effects.js';

// Mainnet epoch 674 pots and the parameters in force.
const T674 = { reservesAda: 5_942_481_878.66, supplyAda: 39_057_518_121.34 };
const P = { k: 500, a0: 0.3, rho: 0.003, tau: 0.2 };

const t = (epoch: number): EpochTotalsRow => ({ epoch, reservesAda: 13_286_160_713.03, treasuryAda: 0, supplyAda: 31_713_839_286.97 });

const ev = (epoch: number, after: string | null, retirement = false): HistoryEvent => ({
  epoch,
  era: 'Shelley',
  eraName: 'Shelley',
  changes: [{ field: 'x', before: null, after, rawBefore: null, rawAfter: after, rawUnit: null, rawUnitBefore: null }],
  decider: { kind: 'unlinked' },
  bootstrap: false,
  retirement,
});
const afterOf = (e: HistoryEvent) => (e.changes[0].after === null ? null : Number(e.changes[0].after));

describe('fees and deposits', () => {
  test('plain ada output at 4310 needs 0.99561 ada', () =>
    expect(minAdaLovelace(EXAMPLE_OUTPUTS.find((o) => o.id === 'plain')!.bytes, 4310n)).toBe(995_610n));
  test('a plain ada output per word in Alonzo and per byte since Babbage', () => {
    expect(plainOutputMinLovelace(34_482, true)).toBe(999_978);
    expect(plainOutputMinLovelace(4_310, false)).toBe(995_610);
  });
  test('simple transfer fee', () => expect(txFeeLovelace(44n, 155381n, 300)).toBe(168_581n));
  test('tiered reference script fee', () => {
    expect(refScriptFeeLovelace(15, 25_600)).toBe(384_000);
    expect(refScriptFeeLovelace(15, 51_200)).toBe(844_800);
  });
  test('reference script fee prices a partial tier at that tier rate', () => {
    expect(refScriptFeeLovelace(15, 0)).toBe(0);
    expect(refScriptFeeLovelace(15, 1000)).toBe(15_000);
    // 25,600 bytes at 15, 25,600 at 18, 10,000 at 21.6.
    expect(refScriptFeeLovelace(15, 61_200)).toBe(1_060_800);
  });
});

describe('staking', () => {
  test('saturation point epoch 674', () => expect(saturationPointAda(39_057_518_121.34, 500)).toBeCloseTo(78_115_036, 0));
  test('yearly return epoch 674', () => {
    expect(yearlyReturnPer10kAda(T674, P)).toBeCloseTo(205.05, 1);
  });
  test('min pool cost lowers the delegator return epoch 674', () => {
    expect(yearlyReturnAfterCostPer10kAda(T674, P, 170, EXAMPLE_POOL_STAKE_ADA)).toBeCloseTo(192.64, 1);
  });
  test('a pool that does not earn its fixed cost pays its delegators nothing', () => {
    expect(yearlyReturnAfterCostPer10kAda(T674, P, 170, 10_000)).toBe(0);
  });
  test('treasury per epoch', () => {
    expect(treasuryPerEpochAda(T674.reservesAda, 0.003, 0.2)).toBeCloseTo(3_565_489.13, 1);
  });
  test('pledge bonus is zero without pledge', () => {
    expect(pledgeBonusPercent({ supplyAda: 39_057_518_121.34 }, P, 10_000_000, 0)).toBe(0);
  });
  test('pledge bonus of 1M ada in a 10M pool epoch 674', () => {
    expect(pledgeBonusPercent({ supplyAda: 39_057_518_121.34 }, P, 10_000_000, 1_000_000)).toBeCloseTo(0.351, 3);
  });
});

describe('rewardSeries', () => {
  test('reward series skips epochs without parameters', () => {
    expect(rewardSeries([t(209), t(210)], (e) => (e === 209 ? null : P), 'return')).toHaveLength(1);
  });
  test('one point per epoch for each metric', () => {
    const rows = [{ epoch: 674, treasuryAda: 0, ...T674 }];
    expect(rewardSeries(rows, () => P, 'return')[0].value).toBeCloseTo(205.05, 1);
    expect(rewardSeries(rows, () => P, 'treasury')[0].value).toBeCloseTo(3_565_489.13, 1);
    expect(rewardSeries(rows, () => P, 'saturation')).toEqual([{ epoch: 674, value: T674.supplyAda / 500 }]);
  });
});

describe('stepSeries', () => {
  test('one point per change plus the value in force at the last epoch', () => {
    expect(stepSeries([ev(208, '44'), ev(300, '45')], afterOf, 600)).toEqual([
      { epoch: 208, value: 44 },
      { epoch: 300, value: 45 },
      { epoch: 600, value: 45 },
    ]);
  });
  test('skips events without a value', () => {
    expect(stepSeries([ev(208, '44'), ev(250, null), ev(300, '45')], afterOf, 600)).toEqual([
      { epoch: 208, value: 44 },
      { epoch: 300, value: 45 },
      { epoch: 600, value: 45 },
    ]);
  });
  test('a retired parameter ends at its retirement with the last value', () => {
    // min_utxo_value style: 1 ada from Shelley, logged as 0 at Alonzo, retired at 290.
    expect(stepSeries([ev(208, '1000000'), ev(290, null, true)], afterOf, 674)).toEqual([
      { epoch: 208, value: 1_000_000 },
      { epoch: 290, value: 1_000_000 },
    ]);
  });
  test('a parameter without retirement runs to the last epoch', () => {
    expect(stepSeries([ev(208, '1000000')], afterOf, 674)).toEqual([
      { epoch: 208, value: 1_000_000 },
      { epoch: 674, value: 1_000_000 },
    ]);
  });
  test('no second point when the last change is at the last epoch', () => {
    expect(stepSeries([ev(208, '44'), ev(600, '45')], afterOf, 600)).toEqual([
      { epoch: 208, value: 44 },
      { epoch: 600, value: 45 },
    ]);
  });
  test('ignores events after the last epoch and gives nothing without values', () => {
    expect(stepSeries([ev(208, '44'), ev(700, '45')], afterOf, 600)).toEqual([
      { epoch: 208, value: 44 },
      { epoch: 600, value: 44 },
    ]);
    expect(stepSeries([ev(300, null, true)], afterOf, 600)).toEqual([]);
  });
});
