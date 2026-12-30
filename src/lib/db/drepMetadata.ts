/// <reference types="@cloudflare/workers-types" />
// Parameterized D1 access for the drep_metadata table.
// All queries use .prepare().bind() exclusively; never string-concatenated SQL.
// Tracks the exact JSON bytes and their blake2b-256 hash that we serve for a DRep.
// The chain is the source of truth for registration state; this table is hosting-only.
//
// Content-addressed: the table is keyed by (drep_id, hash). A write can never
// overwrite a different document under the same drep id (different content ->
// different hash -> different row), so the unauthenticated hosting endpoint
// cannot be used to clobber a legitimate DRep's served bytes.

export interface DrepMetadata {
  drepId: string;
  body: string;
  hash: string;
  name: string;
  createdAt: number;
}

// Raw row shape as stored in D1.
interface DrepMetadataRow {
  drep_id: string;
  body: string;
  hash: string;
  name: string;
  created_at: number;
}

/** Maps a raw D1 row to the DrepMetadata type. */
function rowToDrepMetadata(row: DrepMetadataRow): DrepMetadata {
  return {
    drepId: row.drep_id,
    body: row.body,
    hash: row.hash,
    name: row.name,
    createdAt: row.created_at,
  };
}

/**
 * Inserts the content-addressed metadata row for a DRep.
 * Keyed by (drep_id, hash): re-posting identical content only restarts its
 * grace period in gcDrepMetadata, and a different document is a new row that
 * never overwrites the existing one. All values are bound; no string-interpolated SQL.
 */
export async function putDrepMetadata(
  db: D1Database,
  args: {
    drepId: string;
    body: string;
    hash: string;
    name: string;
    createdAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO drep_metadata (drep_id, body, hash, name, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(drep_id, hash) DO UPDATE SET created_at = MAX(created_at, excluded.created_at)`,
    )
    .bind(args.drepId, args.body, args.hash, args.name, args.createdAt)
    .run();
}

/**
 * Returns the content-addressed metadata row for a hash, or null. This is the
 * authoritative read for serving the document at its anchor URL (which embeds
 * only the hash, not the drep id): the bytes returned hash to `hash`, which is
 * what the on-chain anchor commits to. Identical content may be hosted by more
 * than one drep (same hash); any matching row serves the same bytes, so LIMIT 1.
 * Parameterized SELECT; no string-interpolated SQL.
 */
export async function getDrepMetadataByHash(
  db: D1Database,
  hash: string,
): Promise<DrepMetadata | null> {
  const row = await db
    .prepare('SELECT * FROM drep_metadata WHERE hash = ? LIMIT 1')
    .bind(hash)
    .first<DrepMetadataRow>();
  return row ? rowToDrepMetadata(row) : null;
}


/**
 * Returns only the body for a hash, or null. Same lookup semantics as
 * getDrepMetadataByHash, without shipping the unused columns; used by the
 * self-hosted anchor short circuit, which needs nothing but the bytes.
 */
export async function getDrepMetadataBodyByHash(
  db: D1Database,
  hash: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT body FROM drep_metadata WHERE hash = ? LIMIT 1')
    .bind(hash)
    .first<{ body: string }>();
  return row?.body ?? null;
}

/**
 * Garbage-collects hosted DRep metadata that is no longer wanted: rows older
 * than the cutoff whose drep id is not currently registered, was never synced
 * as a DRep (no dreps row), AND whose hash is not a current on-chain anchor.
 * This removes junk written for self-generated keys without ever deleting a real
 * DRep's metadata. A retired DRep keeps its documents too: its past anchors stay
 * on chain, and explorers still follow them. Scans at most `limit` old rows per
 * call; repeated runs converge.
 *
 * Returns how many old rows were scanned and how many were deleted.
 */
export async function gcDrepMetadata(
  db: D1Database,
  args: {
    registeredIds: Set<string>;
    keepHashes: Set<string>;
    olderThanSec: number;
    limit?: number;
  },
): Promise<{ scanned: number; deleted: number }> {
  const limit = args.limit ?? 2000;

  const rows =
    (
      await db
        .prepare(
          `SELECT drep_id, hash FROM drep_metadata
            WHERE created_at < ? AND drep_id NOT IN (SELECT drep_id FROM dreps)
            LIMIT ?`,
        )
        .bind(args.olderThanSec, limit)
        .all<{ drep_id: string; hash: string }>()
    ).results ?? [];

  const toDelete = rows.filter(
    (r) => !args.registeredIds.has(r.drep_id) && !args.keepHashes.has(r.hash.toLowerCase()),
  );

  // Delete by the exact (drep_id, hash) pair: under content-addressing a single
  // drep id may have both a kept (referenced) row and a junk row, so deleting by
  // drep_id alone would wrongly remove the referenced one. One batch, not N round trips.
  if (toDelete.length > 0) {
    await db.batch(
      toDelete.map((r) =>
        db.prepare('DELETE FROM drep_metadata WHERE drep_id = ? AND hash = ?').bind(r.drep_id, r.hash),
      ),
    );
  }

  return { scanned: rows.length, deleted: toDelete.length };
}

const HOSTED_AVATAR = /\/api\/avatar\/([0-9a-f]{64})/g;

/**
 * Content hashes of every hosted avatar a stored DRep metadata document links.
 * The avatar cleanup counts these as in use: a superseded document can still be
 * an on-chain anchor in the DRep's history, and its image link must keep working.
 */
export async function listDrepMetadataImageHashes(db: D1Database): Promise<Set<string>> {
  const rows =
    (
      await db
        .prepare(`SELECT body FROM drep_metadata WHERE body LIKE '%/api/avatar/%'`)
        .all<{ body: string }>()
    ).results ?? [];
  const hashes = new Set<string>();
  for (const { body } of rows) {
    for (const m of body.matchAll(HOSTED_AVATAR)) hashes.add(m[1]);
  }
  return hashes;
}
