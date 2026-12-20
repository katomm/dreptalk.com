/// <reference types="@cloudflare/workers-types" />
// D1 access for the yearly DRep recap. replaceRecaps swaps one year's rows
// atomically (DELETE plus chunked INSERTs plus the meta upsert in ONE
// db.batch), so a reader never sees a half-written year. Every statement of
// the batch is guarded on the year not being finalized, so a run that started
// before another run froze the year changes nothing.

import type { ArchetypeId, RecapPayload } from '../recap/types.js';
import { SPECIAL_DREP_IDS } from '../dreps/special.js';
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

// Recaps whose page exists: the SQL twin of recapPageAllowed in recap/gate.ts,
// keep both in step. Binds the year, then SPECIAL_DREP_IDS.
const ALLOWED_RECAPS = `FROM drep_recap r
       JOIN dreps d ON d.drep_id = r.drep_id
       WHERE r.year = ? AND d.status = 'registered' AND d.do_not_list = 0
         AND d.drep_id NOT IN (${SPECIAL_DREP_IDS.map(() => '?').join(', ')})`;
// The expression of idx_dreps_voting_power_int. A NULL sorts last in DESC.
const BY_POWER = `CAST(d.voting_power AS INTEGER) DESC, r.drep_id`;

export type RecapOverviewRow = {
  drepId: string;
  slug: string | null;
  /** The live DRep name, else the one stored in the recap. */
  name: string;
  hex: string | null;
  imageContentHash: string | null;
  archetype: ArchetypeId;
};

/**
 * Every recap of the year whose page exists (registered, listed, not one of
 * the special options; the same rule as recapPageAllowed), largest voting
 * power first. Reads only the archetype and name out of each payload.
 */
export async function listRecapOverview(db: D1Database, year: number): Promise<RecapOverviewRow[]> {
  const { results } = await db
    .prepare(
      `SELECT r.drep_id, d.slug, d.hex, d.image_content_hash,
              -- recapDisplayName: the live name, else the stored one.
              COALESCE(NULLIF(TRIM(d.name), ''), json_extract(r.payload, '$.name')) AS name,
              json_extract(r.payload, '$.archetype.id') AS archetype
       ${ALLOWED_RECAPS}
       ORDER BY ${BY_POWER}`,
    )
    .bind(year, ...SPECIAL_DREP_IDS)
    .all<{ drep_id: string; slug: string | null; hex: string | null; image_content_hash: string | null; name: string; archetype: ArchetypeId }>();
  return results.map((r) => ({
    drepId: r.drep_id,
    slug: r.slug,
    name: r.name,
    hex: r.hex,
    imageContentHash: r.image_content_hash,
    archetype: r.archetype,
  }));
}

export type RecapFace = Pick<RecapOverviewRow, 'drepId' | 'hex' | 'imageContentHash'>;

/**
 * What the home card shows: how many recaps exist and the avatars of the
 * largest DReps among them. One query, no payload parsing.
 */
export async function getRecapHomeCard(
  db: D1Database,
  year: number,
  faces: number,
): Promise<{ count: number; faces: RecapFace[] }> {
  const { results } = await db
    .prepare(`SELECT r.drep_id, d.hex, d.image_content_hash, COUNT(*) OVER () AS n ${ALLOWED_RECAPS} ORDER BY ${BY_POWER} LIMIT ?`)
    .bind(year, ...SPECIAL_DREP_IDS, faces)
    .all<{ drep_id: string; hex: string | null; image_content_hash: string | null; n: number }>();
  return {
    count: results[0]?.n ?? 0,
    faces: results.map((r) => ({ drepId: r.drep_id, hex: r.hex, imageContentHash: r.image_content_hash })),
  };
}
