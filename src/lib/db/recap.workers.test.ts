import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { replaceRecaps, getRecap, getRecapMeta } from './recap.js';
import type { RecapPayload } from '../recap/types.js';

// A minimal typed payload, `asOf` marks which write a row came from.
function payload(asOf: number): RecapPayload {
  return {
    drepId: 'drep_x',
    name: 'X',
    votes: { total: 12, yes: 10, no: 1, abstain: 1 },
    participation: null,
    rationale: null,
    speed: null,
    treasury: null,
    growth: {
      fromLovelace: '1',
      toLovelace: '2',
      growthPct: 100,
      series: ['1', '2'],
      sinceMonth: null,
      endMonth: 'December',
      delegatorDelta: null,
    },
    community: null,
    archetype: { id: 'ever-present', shareBelow: null },
    summary: [{ key: 'votes', value: 12 }],
    asOf,
  };
}

describe('recap storage', () => {
  it('round-trips a payload and returns null for an unknown DRep', async () => {
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_a', payload: payload(1) }], 1000, false);
    expect(await getRecap(env.DB, 2026, 'drep_a')).toEqual(payload(1));
    expect(await getRecap(env.DB, 2026, 'drep_unknown')).toBeNull();
    expect(await getRecap(env.DB, 2025, 'drep_a')).toBeNull();
  });

  it('removes rows missing from a later run and keeps other years', async () => {
    await replaceRecaps(env.DB, 2025, [{ drepId: 'drep_old', payload: payload(2025) }], 5, false);
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_a', payload: payload(1) }, { drepId: 'drep_b', payload: payload(2) }], 10, false);
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_b', payload: payload(3) }], 20, false);
    expect(await getRecap(env.DB, 2026, 'drep_a')).toBeNull();
    expect(await getRecap(env.DB, 2026, 'drep_b')).toEqual(payload(3));
    expect(await getRecap(env.DB, 2025, 'drep_old')).toEqual(payload(2025));
  });

  it('chunks inserts beyond the bound parameter limit', async () => {
    const rows = Array.from({ length: 75 }, (_, i) => ({ drepId: `drep_c${i}`, payload: payload(i) }));
    await replaceRecaps(env.DB, 2026, rows, 1, false);
    expect(await getRecap(env.DB, 2026, 'drep_c74')).toEqual(payload(74));
    expect(await getRecap(env.DB, 2026, 'drep_c0')).toEqual(payload(0));
  });

  it('sets finalizedAt only when finalizing and then leaves the year untouched', async () => {
    const one = [{ drepId: 'drep_f', payload: payload(1) }];
    expect(await getRecapMeta(env.DB, 2030)).toBeNull();
    expect(await replaceRecaps(env.DB, 2030, one, 100, false)).toEqual({ written: true, finalized: false });
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 100, finalizedAt: null });
    expect(await replaceRecaps(env.DB, 2030, one, 200, true)).toEqual({ written: true, finalized: true });
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 200, finalizedAt: 200 });
    // A run that started before the freeze changes nothing, rows and meta included.
    const later = [{ drepId: 'drep_g', payload: payload(3) }];
    expect(await replaceRecaps(env.DB, 2030, later, 300, false)).toEqual({ written: false, finalized: false });
    expect(await replaceRecaps(env.DB, 2030, later, 400, true)).toEqual({ written: false, finalized: false });
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 200, finalizedAt: 200 });
    expect(await getRecap(env.DB, 2030, 'drep_f')).toEqual(payload(1));
    expect(await getRecap(env.DB, 2030, 'drep_g')).toBeNull();
  });

  it('never finalizes an empty result', async () => {
    expect(await replaceRecaps(env.DB, 2031, [], 100, true)).toEqual({ written: true, finalized: false });
    expect(await getRecapMeta(env.DB, 2031)).toEqual({ computedAt: 100, finalizedAt: null });
  });
});
