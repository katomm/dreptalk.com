/// <reference types="@cloudflare/workers-types" />
// D1 access for the yearly DRep recap. replaceRecaps swaps one year's rows
// atomically (DELETE plus chunked INSERTs plus the meta upsert in ONE
// db.batch), so a reader never sees a half-written year.

import type { RecapPayload } from '../recap/types.js';

// D1 caps bound params at 100 per statement. Each row binds 3 values
// (year, drep_id, payload), so 30 rows per INSERT keeps binds at 90.
const REPLACE_CHUNK = 30;

export async function replaceRecaps(
  db: D1Database,
  year: number,
  rows: { drepId: string; payload: RecapPayload }[],
  computedAt: number,
  finalize: boolean,
): Promise<void> {
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM drep_recap WHERE year = ?').bind(year)];
  for (let i = 0; i < rows.length; i += REPLACE_CHUNK) {
    const chunk = rows.slice(i, i + REPLACE_CHUNK);
    const values = chunk.map(() => '(?, ?, ?)').join(', ');
    const binds = chunk.flatMap((r) => [year, r.drepId, JSON.stringify(r.payload)]);
    stmts.push(
      db.prepare(`INSERT INTO drep_recap (year, drep_id, payload) VALUES ${values}`).bind(...binds),
    );
  }
  // A non-final run keeps an existing finalized_at untouched.
  stmts.push(
    db
      .prepare(
        `INSERT INTO drep_recap_meta (year, computed_at, finalized_at) VALUES (?, ?, ?)
         ON CONFLICT(year) DO UPDATE SET
           computed_at = excluded.computed_at,
           finalized_at = COALESCE(excluded.finalized_at, drep_recap_meta.finalized_at)`,
      )
      .bind(year, computedAt, finalize ? computedAt : null),
  );
  await db.batch(stmts);
}

export async function getRecap(db: D1Database, year: number, drepId: string): Promise<RecapPayload | null> {
  const row = await db
    .prepare('SELECT payload FROM drep_recap WHERE year = ? AND drep_id = ?')
    .bind(year, drepId)
    .first<{ payload: string }>();
  return row ? (JSON.parse(row.payload) as RecapPayload) : null;
}

export async function getRecapMeta(
  db: D1Database,
  year: number,
): Promise<{ computedAt: number; finalizedAt: number | null } | null> {
  const row = await db
    .prepare('SELECT computed_at, finalized_at FROM drep_recap_meta WHERE year = ?')
    .bind(year)
    .first<{ computed_at: number; finalized_at: number | null }>();
  return row ? { computedAt: row.computed_at, finalizedAt: row.finalized_at } : null;
}
