import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { replaceRecaps, getRecap, getRecapMeta } from './recap.js';

describe('recap storage', () => {
  it('round-trips a payload and returns null for an unknown DRep', async () => {
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_a', payload: { votes: 12, nested: { a: [1, 2] } } }], 1000, false);
    expect(await getRecap(env.DB, 2026, 'drep_a')).toEqual({ votes: 12, nested: { a: [1, 2] } });
    expect(await getRecap(env.DB, 2026, 'drep_unknown')).toBeNull();
    expect(await getRecap(env.DB, 2025, 'drep_a')).toBeNull();
  });

  it('removes rows missing from a later run and keeps other years', async () => {
    await replaceRecaps(env.DB, 2025, [{ drepId: 'drep_old', payload: { y: 2025 } }], 5, false);
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_a', payload: { n: 1 } }, { drepId: 'drep_b', payload: { n: 2 } }], 10, false);
    await replaceRecaps(env.DB, 2026, [{ drepId: 'drep_b', payload: { n: 3 } }], 20, false);
    expect(await getRecap(env.DB, 2026, 'drep_a')).toBeNull();
    expect(await getRecap(env.DB, 2026, 'drep_b')).toEqual({ n: 3 });
    expect(await getRecap(env.DB, 2025, 'drep_old')).toEqual({ y: 2025 });
  });

  it('chunks inserts beyond the bound parameter limit', async () => {
    const rows = Array.from({ length: 75 }, (_, i) => ({ drepId: `drep_c${i}`, payload: { i } }));
    await replaceRecaps(env.DB, 2026, rows, 1, false);
    expect(await getRecap(env.DB, 2026, 'drep_c74')).toEqual({ i: 74 });
    expect(await getRecap(env.DB, 2026, 'drep_c0')).toEqual({ i: 0 });
  });

  it('sets finalizedAt only when finalizing and keeps it on later non-final runs', async () => {
    expect(await getRecapMeta(env.DB, 2030)).toBeNull();
    await replaceRecaps(env.DB, 2030, [], 100, false);
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 100, finalizedAt: null });
    await replaceRecaps(env.DB, 2030, [], 200, true);
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 200, finalizedAt: 200 });
    await replaceRecaps(env.DB, 2030, [], 300, false);
    expect(await getRecapMeta(env.DB, 2030)).toEqual({ computedAt: 300, finalizedAt: 200 });
  });
});
