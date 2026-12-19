/// <reference types="@cloudflare/workers-types" />
import { describe, it, expect, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { EPOCH_TOTALS_BATCH, loadEpochTotals, syncEpochTotals } from './epochTotals.js';
import { epochStartUnix } from '../config/network.js';

type KoiosRow = { epochNo: number; reservesLovelace: string; treasuryLovelace: string; supplyLovelace: string | null };

const cfg = { network: 'preprod', networkId: 0, epochAnchor: { epoch: 300, unixSeconds: 1_790_000_000 } } as never;
// One hour into the given epoch on the stub network, in unix ms.
const nowIn = (epoch: number) => (epochStartUnix(epoch, cfg) + 3600) * 1000;

const row = (epochNo: number, over: Partial<KoiosRow> = {}): KoiosRow => ({
  epochNo,
  reservesLovelace: `${13_000_000_000_000_000n - BigInt(epochNo)}`,
  treasuryLovelace: `${1_000_000_000_000_000n + BigInt(epochNo)}`,
  supplyLovelace: `${32_000_000_000_000_000n + BigInt(epochNo)}`,
  ...over,
});

function stub(answer: KoiosRow[] | Error) {
  const calls: { afterEpoch: number; limit: number }[] = [];
  return {
    calls,
    totalsAfter: async (afterEpoch: number, limit: number) => {
      calls.push({ afterEpoch, limit });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

const stored = async () =>
  (await env.DB.prepare('SELECT epoch, reserves, treasury, supply, computed_at FROM epoch_totals ORDER BY epoch').all<{
    epoch: number;
    reserves: string;
    treasury: string;
    supply: string;
    computed_at: number;
  }>()).results;

describe('syncEpochTotals', () => {
  it('fills an empty table from the first epoch Koios has', async () => {
    const k = stub([row(209), row(210), row(211)]);
    const r = await syncEpochTotals({ db: env.DB, koios: k, cfg, now: nowIn(400) });
    expect(k.calls).toEqual([{ afterEpoch: -1, limit: EPOCH_TOTALS_BATCH }]);
    expect(r).toEqual({ inserted: 3, toEpoch: 211 });
    const rows = await stored();
    expect(rows.map((x) => x.epoch)).toEqual([209, 210, 211]);
    expect(rows[0]).toEqual({
      epoch: 209,
      reserves: '12999999999999791',
      treasury: '1000000000000209',
      supply: '32000000000000209',
      computed_at: Math.floor(nowIn(400) / 1000),
    });
  });

  it('makes no Koios call once the table holds the clock epoch', async () => {
    await syncEpochTotals({ db: env.DB, koios: stub([row(209), row(210), row(211)]), cfg, now: nowIn(211) });
    const k = stub([row(212)]);
    const r = await syncEpochTotals({ db: env.DB, koios: k, cfg, now: nowIn(211) });
    expect(k.calls).toEqual([]);
    expect(r).toEqual({ inserted: 0, toEpoch: null });
  });

  it('reads after the stored maximum and fills the newer epochs', async () => {
    await syncEpochTotals({ db: env.DB, koios: stub([row(209)]), cfg, now: nowIn(400) });
    const k = stub([row(210), row(211)]);
    const r = await syncEpochTotals({ db: env.DB, koios: k, cfg, now: nowIn(400) });
    expect(k.calls).toEqual([{ afterEpoch: 209, limit: EPOCH_TOTALS_BATCH }]);
    expect(r).toEqual({ inserted: 2, toEpoch: 211 });
    expect((await stored()).map((x) => x.epoch)).toEqual([209, 210, 211]);
  });

  it('stops at a gap in the answer and asks after the run end next time', async () => {
    const r = await syncEpochTotals({ db: env.DB, koios: stub([row(209), row(211)]), cfg, now: nowIn(400) });
    expect(r).toEqual({ inserted: 1, toEpoch: 209 });
    expect((await stored()).map((x) => x.epoch)).toEqual([209]);
    const k = stub([row(210), row(211)]);
    await syncEpochTotals({ db: env.DB, koios: k, cfg, now: nowIn(400) });
    expect(k.calls[0].afterEpoch).toBe(209);
    expect((await stored()).map((x) => x.epoch)).toEqual([209, 210, 211]);
  });

  it('warns and stores nothing when the answer does not continue the stored epochs', async () => {
    await syncEpochTotals({ db: env.DB, koios: stub([row(209)]), cfg, now: nowIn(400) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = await syncEpochTotals({ db: env.DB, koios: stub([row(211)]), cfg, now: nowIn(400) });
      expect(r).toEqual({ inserted: 0, toEpoch: null });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
    expect((await stored()).map((x) => x.epoch)).toEqual([209]);
  });

  it('derives a missing supply from the reserves against the 45 billion ada cap', async () => {
    await syncEpochTotals({
      db: env.DB,
      koios: stub([row(209, { reservesLovelace: '13000000000000000', supplyLovelace: null })]),
      cfg,
      now: nowIn(400),
    });
    expect((await stored())[0].supply).toBe('32000000000000000');
  });

  it('leaves the table untouched when Koios rejects', async () => {
    await syncEpochTotals({ db: env.DB, koios: stub([row(209)]), cfg, now: nowIn(400) });
    await expect(syncEpochTotals({ db: env.DB, koios: stub(new Error('koios 503')), cfg, now: nowIn(400) })).rejects.toThrow('koios 503');
    expect((await stored()).map((x) => x.epoch)).toEqual([209]);
  });
});

describe('loadEpochTotals', () => {
  it('returns the pots in ada, ordered by epoch', async () => {
    await syncEpochTotals({
      db: env.DB,
      koios: stub([
        row(209, { reservesLovelace: '13000000000000000', treasuryLovelace: '1500000', supplyLovelace: '32000000000000000' }),
        row(210, { reservesLovelace: '12000000000000000', treasuryLovelace: '2500000', supplyLovelace: '33000000000000000' }),
      ]),
      cfg,
      now: nowIn(400),
    });
    expect(await loadEpochTotals(env.DB)).toEqual([
      { epoch: 209, reservesAda: 13_000_000_000, treasuryAda: 1.5, supplyAda: 32_000_000_000 },
      { epoch: 210, reservesAda: 12_000_000_000, treasuryAda: 2.5, supplyAda: 33_000_000_000 },
    ]);
  });

  it('returns no rows when the table does not exist yet', async () => {
    const { results } = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'epoch_totals'").all<{ sql: string }>();
    await env.DB.prepare('DROP TABLE epoch_totals').run();
    try {
      expect(await loadEpochTotals(env.DB)).toEqual([]);
    } finally {
      // The per-test reset clears every table it captured, so the table comes back.
      await env.DB.prepare(results[0].sql).run();
    }
  });
});
