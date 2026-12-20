/// <reference types="@cloudflare/workers-types" />
// D1 access for the yearly DRep recap. replaceRecaps swaps one year's rows
// atomically (DELETE plus chunked INSERTs plus the meta upsert in ONE
// db.batch), so a reader never sees a half-written year. Every statement of
// the batch is guarded on the year not being finalized, so a run that started
// before another run froze the year changes nothing.

import type { ArchetypeId, RecapPayload } from '../recap/types.js';
import { chunked, D1_MAX_BINDS } from './sql.js';

// Each row binds 3 values (year, drep_id, payload), plus one bind per INSERT
// for the finalized guard.
const REPLACE_CHUNK = Math.floor((D1_MAX_BINDS - 1) / 3);

const NOT_FINALIZED = 'NOT EXISTS (SELECT 1 FROM drep_recap_meta WHERE year = ? AND finalized_at IS NOT NULL)';

/**
 * Swaps the year's rows. A no-op when the year is already finalized
 * (`written` false). An empty result is never finalized, the year stays open.
 */
export async function replaceRecaps(
  db: D1Database,
  year: number,
  rows: { drepId: string; payload: RecapPayload }[],
  computedAt: number,
  finalize: boolean,
): Promise<{ written: boolean; finalized: boolean }> {
  const final = finalize && rows.length > 0;
  const stmts: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM drep_recap WHERE year = ? AND ${NOT_FINALIZED}`).bind(year, year),
  ];
  for (const chunk of chunked(rows, REPLACE_CHUNK)) {
    const values = chunk.map(() => '(?, ?, ?)').join(', ');
    const binds = chunk.flatMap((r) => [year, r.drepId, JSON.stringify(r.payload)]);
    stmts.push(
      db
        .prepare(
          `INSERT INTO drep_recap (year, drep_id, payload)
           SELECT column1, column2, column3 FROM (VALUES ${values}) WHERE ${NOT_FINALIZED}`,
        )
        .bind(...binds, year),
    );
  }
  // Last in the batch, so the guards above still see the old meta row. Its
  // change count tells whether the year was open.
  stmts.push(
    db
      .prepare(
        `INSERT INTO drep_recap_meta (year, computed_at, finalized_at) VALUES (?, ?, ?)
         ON CONFLICT(year) DO UPDATE SET
           computed_at = excluded.computed_at,
           finalized_at = excluded.finalized_at
         WHERE drep_recap_meta.finalized_at IS NULL`,
      )
      .bind(year, computedAt, final ? computedAt : null),
  );
  const results = await db.batch(stmts);
  const written = (results[results.length - 1].meta.changes ?? 0) > 0;
  return { written, finalized: written && final };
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

/**
 * The archetype of one DRep's recap, without parsing the whole payload: the
 * profile and My DRep teasers only need to know a recap exists and its type.
 */
export async function getRecapArchetype(db: D1Database, year: number, drepId: string): Promise<ArchetypeId | null> {
  const row = await db
    .prepare("SELECT json_extract(payload, '$.archetype.id') AS id FROM drep_recap WHERE year = ? AND drep_id = ?")
    .bind(year, drepId)
    .first<{ id: string | null }>();
  return (row?.id as ArchetypeId | null | undefined) ?? null;
}
