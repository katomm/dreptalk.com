/// <reference types="@cloudflare/workers-types" />
// Per epoch ada pots (reserves, treasury, supply) for the archive's reward
// history charts. The gov-sync cron extends the table from Koios /totals, the
// pages read it from D1 only.
import { epochFromUnix, type NetworkConfig } from '../config/network.js';
import { chunked } from '../db/sql.js';
import type { createKoiosClient } from '../koios/client.js';

type KoiosClient = ReturnType<typeof createKoiosClient>;

export interface EpochTotalsKoios {
  totalsAfter: KoiosClient['totalsAfter'];
}

/** Epochs read from Koios per run. Mainnet history since Shelley fits in one read. */
export const EPOCH_TOTALS_BATCH = 1000;

// The maximum ada supply in lovelace. Supply for an epoch Koios has none for is
// everything that has left the reserves, the same stake basis the impact model uses.
const MAX_SUPPLY_LOVELACE = 45_000_000_000_000_000n;

// D1 allows 100 bound parameters per statement, an insert binds 5.
const INSERT_SQL = 'INSERT OR IGNORE INTO epoch_totals (epoch, reserves, treasury, supply, computed_at) VALUES (?, ?, ?, ?, ?)';

type TotalsRow = Awaited<ReturnType<EpochTotalsKoios['totalsAfter']>>[number];

/**
 * The rows that continue `after` without a gap, or null when the epochs are not
 * ascending. A gap ends the run, so the missing epoch is asked for again next time.
 */
function contiguousRun(rows: TotalsRow[], after: number): TotalsRow[] | null {
  const run: TotalsRow[] = [];
  let prev = -Infinity;
  let expected = after >= 0 ? after + 1 : null;
  let ended = false;
  for (const row of rows) {
    if (!Number.isInteger(row.epochNo) || row.epochNo <= prev) return null;
    prev = row.epochNo;
    if (!ended && (expected === null || row.epochNo === expected)) {
      run.push(row);
      expected = row.epochNo + 1;
    } else {
      ended = true;
    }
  }
  return run;
}

/**
 * Extends epoch_totals by the epochs Koios has beyond the stored maximum. One Koios
 * read per call, none when the table already holds the clock's epoch.
 */
export async function syncEpochTotals(args: {
  db: D1Database;
  koios: EpochTotalsKoios;
  cfg: NetworkConfig;
  now: number;
}): Promise<{ inserted: number; toEpoch: number | null }> {
  const { db, koios, cfg, now } = args;
  const top = await db.prepare('SELECT MAX(epoch) AS e FROM epoch_totals').first<{ e: number | null }>();
  const stored = top?.e ?? null;
  const nowSeconds = Math.floor(now / 1000);
  if (stored !== null && stored === epochFromUnix(nowSeconds, cfg)) return { inserted: 0, toEpoch: null };

  const after = stored ?? -1;
  const run = contiguousRun(await koios.totalsAfter(after, EPOCH_TOTALS_BATCH), after);
  if (!run || run.length === 0) return { inserted: 0, toEpoch: null };

  const stmts = run.map((r) =>
    db
      .prepare(INSERT_SQL)
      .bind(
        r.epochNo,
        r.reservesLovelace,
        r.treasuryLovelace,
        r.supplyLovelace ?? (MAX_SUPPLY_LOVELACE - BigInt(r.reservesLovelace)).toString(),
        nowSeconds,
      ),
  );
  let inserted = 0;
  for (const batch of chunked(stmts, 50)) {
    for (const res of await db.batch(batch)) inserted += res.meta.changes ?? 0;
  }
  return { inserted, toEpoch: run[run.length - 1].epochNo };
}

export interface EpochTotalsRow {
  epoch: number;
  reservesAda: number;
  treasuryAda: number;
  supplyAda: number;
}

/** Every stored epoch in ada, oldest first. Empty while the table is not migrated yet. */
export async function loadEpochTotals(db: D1Database): Promise<EpochTotalsRow[]> {
  try {
    const { results } = await db
      .prepare('SELECT epoch, reserves, treasury, supply FROM epoch_totals ORDER BY epoch')
      .all<{ epoch: number; reserves: string; treasury: string; supply: string }>();
    return results.map((r) => ({
      epoch: r.epoch,
      reservesAda: Number(r.reserves) / 1e6,
      treasuryAda: Number(r.treasury) / 1e6,
      supplyAda: Number(r.supply) / 1e6,
    }));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes('no such table')) throw err;
    return [];
  }
}
