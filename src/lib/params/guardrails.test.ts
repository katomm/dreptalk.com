import { describe, expect, test } from 'vitest';
import { GUARDRAILS, effectiveLimits } from './guardrails.js';
import { PARAM_REGISTRY } from '../governance/onchain.js';
import { PARAM_DEFS } from '../governance/paramDefs.js';
import { ARCHIVE } from './archive.js';

describe('guardrails', () => {
  test('effective limits intersect the (y) rules', () => {
    expect(effectiveLimits(GUARDRAILS.treasuryCut).max).toEqual({ n: 3n, d: 10n });
    expect(effectiveLimits(GUARDRAILS.txFeePerByte)).toMatchObject({ min: { n: 30n, d: 1n }, max: { n: 1000n, d: 1n } });
    expect(effectiveLimits(GUARDRAILS.txFeeFixed)).toMatchObject({ min: { n: 100000n, d: 1n }, max: { n: 10000000n, d: 1n } });
    expect(effectiveLimits(GUARDRAILS.maxBlockBodySize).max).toEqual({ n: 122880n, d: 1n });
    expect(effectiveLimits(GUARDRAILS.maxCollateralInputs)).toMatchObject({ min: { n: 1n, d: 1n }, max: null });
    expect(effectiveLimits(GUARDRAILS.maxValueSize).noDecrease).toBe(true);
    expect(effectiveLimits(GUARDRAILS.stakeAddressDeposit)).toMatchObject({ min: { n: 1000000n, d: 1n }, max: { n: 5000000n, d: 1n } });
  });

  test('should rules stay out of the limits', () => {
    // GAL-03 (x) asks for at least 2 epochs, the (y) minimum is 1.
    expect(effectiveLimits(GUARDRAILS.govActionLifetime)).toMatchObject({ min: { n: 1n, d: 1n }, max: { n: 15n, d: 1n } });
    expect(effectiveLimits(GUARDRAILS.committeeMaxTermLength).max).toEqual({ n: 293n, d: 1n });
    expect(effectiveLimits(GUARDRAILS.poolRetireMaxEpoch)).toMatchObject({ min: { n: 0n, d: 1n }, max: null });
    expect(effectiveLimits(GUARDRAILS.maxBlockBodySize).noDecrease).toBe(false);
  });

  test('sub-field limits', () => {
    const steps = effectiveLimits(GUARDRAILS.executionUnitPrices, 'price_step');
    expect(steps).toMatchObject({ min: { n: 500n, d: 10000000n }, max: { n: 2000n, d: 10000000n } });
    expect(effectiveLimits(GUARDRAILS.maxTxExecutionUnits, 'max_tx_ex_mem')).toMatchObject({ max: { n: 40000000n, d: 1n }, noDecrease: true });
    expect(effectiveLimits(GUARDRAILS.maxBlockExecutionUnits, 'max_block_ex_steps').max).toEqual({ n: 40000000000n, d: 1n });
    expect(effectiveLimits(GUARDRAILS.dRepVotingThresholds, 'dvt_p_p_gov_group')).toMatchObject({ min: { n: 75n, d: 100n }, max: { n: 90n, d: 100n } });
    expect(effectiveLimits(GUARDRAILS.dRepVotingThresholds, 'dvt_update_to_constitution')).toMatchObject({ min: { n: 65n, d: 100n }, max: { n: 90n, d: 100n } });
    expect(effectiveLimits(GUARDRAILS.poolVotingThresholds, 'pvt_hard_fork_initiation')).toMatchObject({ min: { n: 51n, d: 100n }, max: { n: 80n, d: 100n } });
    // Only VT-GEN-01 binds these two in the deployed guardrails script.
    expect(effectiveLimits(GUARDRAILS.dRepVotingThresholds, 'dvt_treasury_withdrawal')).toMatchObject({ min: { n: 50n, d: 100n }, max: { n: 100n, d: 100n } });
    expect(effectiveLimits(GUARDRAILS.poolVotingThresholds, 'pvtpp_security_group')).toMatchObject({ min: { n: 50n, d: 100n }, max: { n: 100n, d: 100n } });
    // Without a sub-field a composite parameter has no single corridor.
    expect(effectiveLimits(GUARDRAILS.dRepVotingThresholds)).toEqual({ min: null, max: null, noDecrease: false });
  });

  test('every threshold sub-field has a corridor', () => {
    const fields = new Set(GUARDRAILS.dRepVotingThresholds!.map((g) => g.subField));
    expect(fields.size).toBe(10);
    for (const f of fields) expect(effectiveLimits(GUARDRAILS.dRepVotingThresholds, f).max).not.toBeNull();
    expect(new Set(GUARDRAILS.poolVotingThresholds!.map((g) => g.subField)).size).toBe(5);
  });

  test('cross-parameter rules stay text', () => {
    expect(GUARDRAILS.treasuryCut!.find((g) => g.id === 'TC-05')!.kind).toBe('text');
    expect(GUARDRAILS.govActionLifetime!.find((g) => g.id === 'GAL-05')!.kind).toBe('text');
    expect(GUARDRAILS.dRepActivity!.find((g) => g.id === 'DRA-04')!.kind).toBe('text');
    expect(GUARDRAILS.maxBlockBodySize!.find((g) => g.id === 'MBBS-04')!.kind).toBe('text');
    for (const rails of Object.values(GUARDRAILS)) {
      for (const g of rails ?? []) expect(g.bound === null).toBe(g.kind === 'text' || g.kind === 'notZero' || g.kind === 'notNegative' || g.kind === 'noDecrease');
    }
  });

  test('every guardrail is listed once and every current registry key has an entry', () => {
    for (const key of Object.keys(PARAM_REGISTRY)) expect(GUARDRAILS[key]).toBeDefined();
    for (const [key, rails] of Object.entries(GUARDRAILS)) {
      const ids = (rails ?? []).map((g) => `${key}|${g.id}|${g.subField}|${g.kind}`);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  test('guardrail texts follow the writing rules', () => {
    for (const rails of Object.values(GUARDRAILS)) {
      for (const g of rails ?? []) expect(g.text).not.toMatch(/[;\u2013\u2014\u2015\u201c\u201d\u2018\u2019]/);
    }
  });

  test('effectiveLimits works for every archive entry', () => {
    for (const e of ARCHIVE) expect(() => effectiveLimits(GUARDRAILS[e.ledgerKey])).not.toThrow();
    expect(GUARDRAILS.protocolVersion).toBeUndefined();
    expect(effectiveLimits(GUARDRAILS.minUTxOValue)).toEqual({ min: null, max: null, noDecrease: false });
  });

  test('paramDefs bounds come from the guardrails', () => {
    for (const def of Object.values(PARAM_DEFS)) {
      const l = effectiveLimits(GUARDRAILS[def.ledgerKey]);
      expect(def.min).toEqual(l.min);
      expect(def.max).toEqual(l.max);
    }
  });
});
