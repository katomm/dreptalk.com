import { describe, expect, it } from 'vitest';
import { evaluateInstance, FLOW_ASSETS, parseSnapshot, parseSource, type ChainFacts, type SourceInstance } from './contractFlows.js';
import { C1, C2, DEFI, facts, instance, rawSource, snap } from './fixtures/flows.js';

const USDM = FLOW_ASSETS.find((a) => a.key === 'usdm')?.assetId as string;
const run = (id: string, change: (i: SourceInstance, f: ChainFacts) => void) => {
  const i = instance(id);
  const f = facts(id);
  change(i, f);
  return evaluateInstance(i, f);
};
const shift = (v: string, by: bigint) => String(BigInt(v) + by);
const sweepOf = (i: SourceInstance) => i.treasuryHistory.outflows.find((o) => o.kind === 'Sweep') as SourceInstance['treasuryHistory']['outflows'][number];
const rawInstance = (id: string) => {
  const raw = rawSource();
  return { raw, inst: raw.data.instances.find((i) => i.identifier === id) as (typeof raw.data.instances)[number] };
};

describe('evaluateInstance', () => {
  it('accepts all three recorded contracts', () => {
    for (const id of [C1, C2, DEFI]) expect(evaluateInstance(instance(id), facts(id)).ok).toBe(true);
  });

  it('keeps the recorded amounts of contract 2', () => {
    expect(snap(C2).received).toEqual({ ada: '204639280079660', usdcx: '26126855123800', usdm: '4822213880000' });
    expect(snap(C2).held).toEqual({ ada: '1773897107490', usdcx: '14200', usdm: '5000400' });
  });

  it('links the three payments between the contracts', () => {
    expect(snap(C1).payments.filter((p) => p.toInstance === C2)).toHaveLength(3);
  });

  it('accepts a balance at the tolerance and rejects one lovelace more', () => {
    const limit = 1_000_000_000n;
    for (const sign of [1n, -1n]) {
      expect(run(DEFI, (_i, f) => { f.utxo = shift(f.utxo, sign * limit); }).ok).toBe(true);
      expect(run(DEFI, (_i, f) => { f.utxo = shift(f.utxo, sign * (limit + 1n)); })).toMatchObject({ ok: false, reason: expect.stringContaining('balance') });
    }
  });

  it('rejects a stablecoin balance beyond the tolerance', () => {
    expect(run(C2, (_i, f) => f.assets.set(USDM, '3000000000000')).ok).toBe(false);
  });

  it('rejects a known stablecoin on chain that was never received', () => {
    expect(run(DEFI, (_i, f) => f.assets.set(USDM, '2000000000')).ok).toBe(false);
  });

  it('sums two sweeps of one transaction before comparing', () => {
    const split = (donation: string) => run(C1, (i, f) => {
      const s = sweepOf(i);
      const total = BigInt(s.value[0].quantity);
      s.value[0].quantity = String(total - 5n);
      i.treasuryHistory.outflows.push({ ...s, value: [{ ...s.value[0], quantity: '5' }] });
      f.donations.set(s.transaction, donation === 'same' ? String(total) : String(total - 5n));
    });
    expect(split('same').ok).toBe(true);
    expect(split('partial').ok).toBe(false);
  });

  const breaks: Record<string, (i: SourceInstance, f: ChainFacts) => void> = {
    'donation differs': (i, f) => f.donations.set(sweepOf(i).transaction, '1'),
    'sweep absent from donations': (i, f) => f.donations.delete(sweepOf(i).transaction),
    'unresolved outflow': (i) => { i.treasuryHistory.outflows[0].kind = 'Unresolved'; },
    'outflow without a time': (i) => { i.treasuryHistory.outflows[0].at = null; },
    'unknown milestone status': (i) => { i.projects[0].milestones[0].status = 'Exploded'; },
    'withdrawn without a transaction': (i) => {
      const m = i.projects.flatMap((p) => p.milestones).find((x) => x.status === 'Withdrawn');
      if (m) m.withdrawnTransaction = null;
    },
  };
  it.each(Object.keys(breaks))('rejects: %s', (name) => {
    expect(run(C1, breaks[name]).ok).toBe(false);
  });

  it('rejects a negative expected balance inside the tolerance', () => {
    const r = run(DEFI, (i, f) => {
      i.totalReceived[0].quantity = '100';
      i.treasuryHistory.outflows = [{ ...i.treasuryHistory.outflows[0], value: [{ assetId: 'ada.lovelace', quantity: '101' }] }];
      f.utxo = '0';
    });
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('negative') });
  });

  it('keeps two milestones with the same identifier', () => {
    const count = (ms: { milestones: unknown[] }[]) => ms.reduce((n, p) => n + p.milestones.length, 0);
    expect(count(snap(C1).projects)).toBe(398);
    expect(count(snap(C2).projects)).toBe(187);
  });

  it('flags an unknown asset without an amount', () => {
    const r = run(DEFI, (i) => i.treasuryHistory.outflows[0].value.push({ assetId: 'abc.def', quantity: '7' }));
    if (!r.ok) throw new Error(r.reason);
    expect(r.snapshot.otherAssets).toBe(true);
    const flagged = r.snapshot.payments.filter((p) => p.otherAssets);
    expect(flagged).toHaveLength(1);
    expect(Object.keys(flagged[0].amounts)).toEqual(['ada']);
  });
});

describe('parseSource', () => {
  it('reads an empty withdrawal transaction as null', () => {
    const open = instance(C2).projects.flatMap((p) => p.milestones).filter((m) => m.status === 'Active');
    expect(open.length).toBe(118);
    expect(open.every((m) => m.withdrawnTransaction === null)).toBe(true);
  });

  it('throws on a malformed hash, a negative quantity and an errors array', () => {
    const hash = rawInstance(C1);
    hash.inst.treasuryHistory.outflows[0].transaction = '../x';
    expect(() => parseSource(hash.raw)).toThrow();
    const amount = rawInstance(C1);
    amount.inst.totalReceived[0].quantity = '-1';
    expect(() => parseSource(amount.raw)).toThrow();
    expect(() => parseSource({ ...rawSource(), errors: [{ message: 'no' }] })).toThrow();
  });
});

describe('parseSnapshot', () => {
  it('returns null for broken JSON, another version and null', () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot('{')).toBeNull();
    expect(parseSnapshot(JSON.stringify({ ...snap(DEFI), version: 2 }))).toBeNull();
  });

  it('round-trips a snapshot through JSON', () => {
    expect(parseSnapshot(JSON.stringify(snap(C2)))).toEqual(snap(C2));
  });
});
