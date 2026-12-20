import { describe, expect, it } from 'vitest';
import { minAdaLovelace } from '@/lib/governance/utxoImpact.js';
import { archiveBySlug } from '@/lib/params/archive.js';
import { adaText } from '@/lib/params/display.js';
import { GUARDRAILS } from '@/lib/params/guardrails.js';
import { corridorModel, corridorScale, effectFormatter, entryCorridors, SUB_FIELD_LABELS, uniqueRules } from './corridor.js';

const entry = (slug: string) => {
  const e = archiveBySlug(slug);
  if (!e) throw new Error(slug);
  return e;
};

const none = () => null;

describe('corridorModel', () => {
  it('draws a half line with a minimum of 1 for maxCollateralInputs', () => {
    const m = corridorModel(GUARDRAILS.maxCollateralInputs ?? [], null, 3, [], none);
    expect(m.kind).toBe('halfLine');
    expect(m.min).toBe(1);
    expect(m.max).toBeNull();
    expect(m.minRule?.id).toBe('MCI-01');
  });

  it('draws 30 to 1000 for txFeePerByte with the bounding rule IDs', () => {
    const m = corridorModel(GUARDRAILS.txFeePerByte ?? [], null, 44, [], none);
    expect(m.kind).toBe('interval');
    expect(m.min).toBe(30);
    expect(m.max).toBe(1000);
    expect(m.minRule?.id).toBe('TFPB-01');
    expect(m.maxRule?.id).toBe('TFPB-02');
    expect(m.current).toBe(44);
    // The (x) rules stay text, the drawn (y) bounds do not repeat there.
    expect(m.texts.map((g) => g.id)).toEqual(['TFGEN-01', 'TFGEN-02']);
  });

  it('has no corridor for costModels and keeps every rule as text', () => {
    const m = corridorModel(GUARDRAILS.costModels ?? [], null, 0, [], none);
    expect(m.kind).toBe('none');
    expect(m.min).toBeNull();
    expect(m.max).toBeNull();
    expect(m.texts.map((g) => g.id)).toEqual(['PCM-01', 'PCM-02', 'PCM-03a', 'PCM-04']);
  });

  it('keeps "not negative" alone out of the minimum and names it as the floor', () => {
    const m = corridorModel(GUARDRAILS.minPoolCost ?? [], null, 170_000_000, [], none);
    expect(m.kind).toBe('halfLine');
    expect(m.min).toBeNull();
    expect(m.max).toBe(500_000_000);
    expect(m.floorRule?.id).toBe('MPC-01');
  });

  it('gives a parameter whose only limit is "not negative" a corridor with its floor', () => {
    const m = corridorModel(GUARDRAILS.poolRetireMaxEpoch ?? [], null, 18, [], none);
    expect(m.kind).toBe('halfLine');
    expect(m.min).toBeNull();
    expect(m.max).toBeNull();
    expect(m.floorRule?.id).toBe('PRME-01');
  });

  it('names the floor of each sub-value by its own rule', () => {
    expect(corridorModel(GUARDRAILS.maxTxExecutionUnits ?? [], 'max_tx_ex_steps', 1, [], none).floorRule?.id).toBe('MTEU-S-02');
  });

  it('has no floor where a real minimum is drawn', () => {
    expect(corridorModel(GUARDRAILS.txFeePerByte ?? [], null, 44, [], none).floorRule).toBeNull();
  });

  it('keeps "should" rules that bound a value as text, not as drawn limits', () => {
    const m = corridorModel(GUARDRAILS.govActionLifetime ?? [], null, 6, [], none);
    expect(m.min).toBe(1);
    expect(m.max).toBe(15);
    expect(m.texts.map((g) => g.id)).toEqual(['GAL-03', 'GAL-04', 'GAL-05']);
  });

  it('flags "must not decrease" on the rail', () => {
    const m = corridorModel(GUARDRAILS.maxValueSize ?? [], null, 5000, [], none);
    expect(m.noDecrease).toBe(true);
    expect(m.max).toBe(12_288);
  });

  it('passes the proposed values and translates both ends', () => {
    const m = corridorModel(GUARDRAILS.txFeePerByte ?? [], null, 44, [50, 40], (v) => `${v} x`);
    expect(m.proposed).toEqual([50, 40]);
    expect(m.endLabels).toEqual(['30 x', '1000 x']);
  });

  it('gives the 10 token output at the utxoCostPerByte maximum in ada', () => {
    const e = entry('utxo-cost-per-byte');
    const toEffect = effectFormatter(e, 'coins_per_utxo_size', { inForce: { coins_per_utxo_size: '4310' }, totals: null });
    const m = corridorModel(GUARDRAILS.utxoCostPerByte ?? [], null, 4310, [], toEffect);
    expect(m.endLabels[1]).toContain(adaText(String(minAdaLovelace(224, 6500n))));
    expect(m.endLabels[0]).toContain(adaText(String(minAdaLovelace(224, 3000n))));
  });
});

describe('entryCorridors', () => {
  it('gives one corridor per dRepVotingThresholds sub-value', () => {
    const e = entry('drep-voting-thresholds');
    const values = Object.fromEntries(e.koiosFields.map((f) => [f, '0.67']));
    const list = entryCorridors(e, values, [], { inForce: {}, totals: null });
    expect(list.map((c) => c.field)).toEqual([...e.koiosFields]);
    expect(list.every((c) => c.model.kind === 'interval')).toBe(true);
    const gov = list.find((c) => c.field === 'dvt_p_p_gov_group');
    expect(gov?.model.min).toBe(0.75);
    expect(gov?.model.max).toBe(0.9);
    // Only VT-GEN-01 bounds the treasury withdrawal threshold.
    const tw = list.find((c) => c.field === 'dvt_treasury_withdrawal');
    expect(tw?.model.min).toBe(0.5);
    expect(tw?.model.minRule?.id).toBe('VT-GEN-01');
  });

  it('places each open proposal on the sub-value it changes', () => {
    const e = entry('drep-voting-thresholds');
    const values = Object.fromEntries(e.koiosFields.map((f) => [f, '0.67']));
    const open = [{ id: `${'a'.repeat(64)}#0`, title: 'Raise', status: 'active', values: { dvt_p_p_gov_group: 0.8 } }];
    const list = entryCorridors(e, values, open, { inForce: {}, totals: null });
    expect(list.find((c) => c.field === 'dvt_p_p_gov_group')?.proposals).toEqual([{ id: open[0].id, title: 'Raise', value: 0.8 }]);
    expect(list.find((c) => c.field === 'dvt_treasury_withdrawal')?.proposals).toEqual([]);
  });

  it('has no corridor for a retired parameter or the protocol version', () => {
    expect(entryCorridors(entry('min-utxo-value'), { min_utxo_value: '1000000' }, [], { inForce: {}, totals: null })).toEqual([]);
    expect(entryCorridors(entry('protocol-version'), { protocol_major: '10' }, [], { inForce: {}, totals: null })).toEqual([]);
  });
});

describe('corridorScale', () => {
  it('puts the zone, today and the proposals on one scale', () => {
    const m = corridorModel(GUARDRAILS.txFeePerByte ?? [], null, 44, [1200], none);
    const s = corridorScale(m);
    expect(s.zoneFrom).toBeGreaterThan(0);
    expect(s.zoneTo).toBeLessThan(100);
    expect(s.current).toBeGreaterThan(s.zoneFrom);
    // A proposal outside the limits sits outside the zone, never clipped into it.
    expect(s.proposed[0]).toBeGreaterThan(s.zoneTo);
  });

  it('starts the zone at today when the value must not decrease', () => {
    const s = corridorScale(corridorModel(GUARDRAILS.maxTxSize ?? [], null, 16_384, [8_192], none));
    expect(s.zoneFrom).toBeCloseTo(s.current ?? -1, 5);
    expect(s.proposed[0]).toBeLessThan(s.zoneFrom);
  });

  it('runs a half line to the end of the rail', () => {
    const s = corridorScale(corridorModel(GUARDRAILS.maxCollateralInputs ?? [], null, 3, [], none));
    expect(s.zoneTo).toBe(100);
  });
});

describe('uniqueRules', () => {
  it('lists a rule with a minimum and a maximum once per sub-value', () => {
    const list = uniqueRules(GUARDRAILS.dRepVotingThresholds ?? []);
    const keys = list.map((g) => `${g.id} ${g.subField}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(list.filter((g) => g.id === 'VT-GEN-01')).toHaveLength(10);
  });
});

describe('SUB_FIELD_LABELS', () => {
  it('labels every sub-value a guardrail names', () => {
    const fields = Object.values(GUARDRAILS).flatMap((rails) => (rails ?? []).flatMap((g) => (g.subField === null ? [] : [g.subField])));
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter((f) => !Object.hasOwn(SUB_FIELD_LABELS, f))).toEqual([]);
  });
});
