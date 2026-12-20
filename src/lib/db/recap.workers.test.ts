import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { replaceRecaps, getRecap, getRecapMeta, getRecapHomeCard, listRecapOverview } from './recap.js';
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

describe('recap overview', () => {
  it('lists allowed recaps by voting power with the live name and the archetype', async () => {
    const insert = (id: string, status: string, name: string | null, power: string, doNotList = 0) =>
      env.DB.prepare(
        `INSERT INTO dreps (drep_id, status, active, name, voting_power, do_not_list, last_synced_at, created_at)
         VALUES (?, ?, 1, ?, ?, ?, 0, 0)`,
      )
        .bind(id, status, name, power, doNotList)
        .run();
    await insert('drep_ov_small', 'registered', 'Small', '5000000');
    await insert('drep_ov_big', 'registered', '  ', '90000000000');
    await insert('drep_ov_hidden', 'registered', 'Hidden', '7000000', 1);
    await insert('drep_ov_retired', 'retired', 'Gone', '8000000');
    const big = { ...payload(1), name: 'Stored Big', archetype: { id: 'explainer' as const, shareBelow: 80 } };
    await replaceRecaps(
      env.DB,
      2031,
      [
        { drepId: 'drep_ov_small', payload: payload(1) },
        { drepId: 'drep_ov_big', payload: big },
        { drepId: 'drep_ov_hidden', payload: payload(1) },
        { drepId: 'drep_ov_retired', payload: payload(1) },
      ],
      1,
      false,
    );
    const rows = await listRecapOverview(env.DB, 2031);
    expect(rows.map((r) => [r.drepId, r.name, r.archetype])).toEqual([
      ['drep_ov_big', 'Stored Big', 'explainer'],
      ['drep_ov_small', 'Small', 'ever-present'],
    ]);
    expect(await listRecapOverview(env.DB, 2032)).toEqual([]);
    const card = await getRecapHomeCard(env.DB, 2031, 1);
    expect(card.count).toBe(2);
    expect(card.faces.map((f) => f.drepId)).toEqual(['drep_ov_big']);
    expect(await getRecapHomeCard(env.DB, 2032, 5)).toEqual({ count: 0, faces: [] });
  });
});
