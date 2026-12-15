/// <reference types="@cloudflare/workers-types" />
// Thin dedup/audit store for InfoAction CIP-108 metadata pinned to IPFS.
// Not served as the anchor (the anchor is ipfs://<cid>); this table lets a
// resubmission of identical content skip the re-upload, and gives audit and
// rate-limit context. Mirrors db/voteRationale and db/drepMetadata.
//
// It is also the collector's work queue, and its only source of file ids: the
// Pinata account is shared with another project, so nothing ever enumerates
// that account, and a row with a NULL pinata_file_id is by definition not ours
// to delete. An attempt counter on the domain table is the house pattern for
// this (meta_attempts on governance_actions, image_fetch_attempts on dreps).
//
// One invariant the queries lean on: hash, bytes and cid are 1:1. `hash` is
// blake2b of the exact document bytes and `cid` is the IPFS hash of those same
// bytes, so two rows cannot describe the same content, and a duplicate upload
// never records a file id at all (see pinata.ts). Two rows therefore cannot
// share a pinata_file_id, which is why nothing here guards against it.

import { sqlPlaceholders } from './sql.js';

/** One document the collector may consider deleting. */
export interface CollectablePin {
  hash: string;
  pinataFileId: string;
}

/** What a gov_action_metadata row hosts. Informational only, hash stays the key. */
export type GovActionMetadataKind = 'cip108' | 'constitution' | 'cip185';

/**
 * Hands a previously pinned CID back to a submitter, or null if there is none.
 *
 * Named for the write it performs rather than the read it looks like: serving a
 * CID restarts the grace period, so a week-old draft resubmitted now cannot
 * have its pin collected minutes later. A plain getter would let any future
 * read path extend that clock by accident.
 *
 * A row claimed for deletion reads as absent, so the caller re-pins instead of
 * reusing a CID that is about to disappear. Re-pinning identical bytes yields
 * the identical CID, so nothing is lost.
 */
export async function serveGovActionMetadata(
  db: D1Database,
  hash: string,
  now: number,
): Promise<{ cid: string; kind: GovActionMetadataKind } | null> {
  const row = await db
    .prepare(
      `UPDATE gov_action_metadata SET last_served_at = ?
        WHERE hash = ? AND deleting_at IS NULL
        RETURNING cid, kind`,
    )
    .bind(now, hash)
    .first<{ cid: string; kind: GovActionMetadataKind }>();
  return row ? { cid: row.cid, kind: row.kind } : null;
}

/**
 * Read-only lookup of stored metadata bytes by exact blake2b-256 hash.
 * Intentionally does NOT update `last_served_at` so indexer/UI read paths
 * cannot extend pin-GC grace periods.
 */
export async function getGovActionMetadataBody(db: D1Database, hash: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT body FROM gov_action_metadata WHERE hash = ?')
    .bind(hash)
    .first<{ body: string }>();
  return row?.body ?? null;
}

export async function putGovActionMetadata(
  db: D1Database,
  rec: {
    hash: string;
    cid: string;
    body: string;
    createdAt: number;
    pinataFileId?: string | null;
    kind?: GovActionMetadataKind;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO gov_action_metadata (hash, cid, body, created_at, last_served_at, pinata_file_id, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(rec.hash, rec.cid, rec.body, rec.createdAt, rec.createdAt, rec.pinataFileId ?? null, rec.kind ?? 'cip108')
    .run();
}

// The one definition of "collectable", shared by the selection and its count so
// the two can never drift into reporting different populations. `deleting_at`
// is a LEASE, not a lock: a run killed mid-flight would otherwise strand a row
// that is never served and never re-selected, so a stale claim is reclaimed the
// way runRecorder reaps stale sync runs.
// The NewConstitution check uses instr(), never LIKE: a hash is a 64-char
// substring of onchain_payload, and D1 rejects LIKE patterns that long at
// runtime. instr() has no such limit and is an exact substring test either way.
//
// Confirmed against mainnet Koios (gov_action1jxne7hynfd7frcczwumd2eggps4kvy0msjztz9t0mutpy870ksgqqp6vp3p,
// ratified epoch 608): onchain_payload for a NewConstitution action is
// JSON.stringify(p.proposal_description), shaped like
// {"tag":"NewConstitution","contents":[{"txId":...,"govActionIx":...},
// {"anchor":{"url":...,"dataHash":"<lowercase hex>"},"script":...}]}. The
// constitution hash sits at contents[1].anchor.dataHash, a plain substring of
// that JSON, and differs from the action's own meta_hash (the CIP-108
// anchor_hash of the proposal's metadata document, unrelated to the
// constitution text itself).
const COLLECTABLE_WHERE = `
        WHERE pinata_file_id IS NOT NULL
          AND (deleting_at IS NULL OR deleting_at < ?)
          AND last_served_at < ?
          AND hash NOT IN (SELECT anchor_hash FROM governance_actions WHERE anchor_hash IS NOT NULL)
          AND NOT EXISTS (
            SELECT 1 FROM governance_actions g
             WHERE g.type = 'NewConstitution'
               AND g.onchain_payload IS NOT NULL
               AND instr(g.onchain_payload, gov_action_metadata.hash) > 0
          )`;

export interface CollectableOpts {
  /** Unix seconds; rows served after this are still protected. */
  graceCutoff: number;
  /** Unix seconds; a claim older than this is treated as abandoned. */
  staleClaimCutoff: number;
  limit: number;
  /** Optional document kinds to exclude from collection (e.g. when a sync pass failed). */
  excludeKinds?: readonly GovActionMetadataKind[];
  /**
   * Set only on networks where CIP-0185 addendums run (and ga_addendum_anchors
   * therefore exists): keeps anchored addendum documents out of collection.
   * Without it every cip185 row is left alone, so the query never touches a
   * table that a network may not have migrated yet.
   */
  protectAddendumAnchors?: boolean;
}

/**
 * Documents whose pin is a candidate for collection, plus how many are waiting
 * in total.
 *
 * The total comes from a window function rather than a second query, so the
 * backlog figure is always the same population the selection draws from.
 *
 * The ordering is load-bearing: with a bare LIMIT, rows that keep failing are
 * re-selected every run and starve everything behind them. Fewest attempts
 * first means a poison row drifts to the back instead of blocking the queue,
 * which is why there is no attempt cutoff. A cutoff would retire rows
 * permanently after a couple of hours of Pinata being down, which is worse than
 * occasionally retrying a genuinely dead one.
 */
export async function getCollectablePins(
  db: D1Database,
  opts: CollectableOpts,
): Promise<{ pins: CollectablePin[]; total: number }> {
  const excluded: GovActionMetadataKind[] = [...(opts.excludeKinds ?? [])];
  if (!opts.protectAddendumAnchors && !excluded.includes('cip185')) excluded.push('cip185');
  const kindFilter = excluded.length > 0 ? ` AND kind NOT IN (${sqlPlaceholders(excluded)})` : '';
  const addendumFilter = opts.protectAddendumAnchors
    ? ' AND hash NOT IN (SELECT data_hash FROM ga_addendum_anchors)'
    : '';
  const res = await db
    .prepare(
      `SELECT hash, pinata_file_id, COUNT(*) OVER () AS total
         FROM gov_action_metadata
         ${COLLECTABLE_WHERE}${kindFilter}${addendumFilter}
        ORDER BY delete_attempts ASC, last_served_at ASC
        LIMIT ?`,
    )
    .bind(opts.staleClaimCutoff, opts.graceCutoff, ...excluded, opts.limit)
    .all<{ hash: string; pinata_file_id: string; total: number }>();
  const rows = res.results ?? [];
  return {
    pins: rows.map((r) => ({ hash: r.hash, pinataFileId: r.pinata_file_id })),
    total: rows[0]?.total ?? 0,
  };
}

/**
 * Claims a row for deletion. Returns false when another run already holds it,
 * so two overlapping cron ticks cannot both delete the same file.
 */
export async function markPinDeleting(
  db: D1Database,
  hash: string,
  now: number,
  staleClaimCutoff: number,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE gov_action_metadata SET deleting_at = ?
        WHERE hash = ? AND (deleting_at IS NULL OR deleting_at < ?)`,
    )
    .bind(now, hash, staleClaimCutoff)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/**
 * Releases a claim after a failed delete and counts the attempt, so a row that
 * keeps failing eventually drops out of the selection instead of blocking it.
 */
export async function releasePinDeleting(db: D1Database, hash: string): Promise<void> {
  await db
    .prepare(
      `UPDATE gov_action_metadata
          SET deleting_at = NULL, delete_attempts = delete_attempts + 1
        WHERE hash = ?`,
    )
    .bind(hash)
    .run();
}

/**
 * Marks a row as not ours to delete, permanently, by forgetting the file id.
 *
 * For a file that turned out to sit outside our Pinata group. Retrying it would
 * be pointless, since it can never become ours, and burning delete_attempts on
 * it would repeat the alarm five times before going quiet. The row and its CID
 * stay: the document is still served, it simply leaves the collector's reach.
 */
export async function disownPin(db: D1Database, hash: string): Promise<void> {
  await db
    .prepare(`UPDATE gov_action_metadata SET pinata_file_id = NULL, deleting_at = NULL WHERE hash = ?`)
    .bind(hash)
    .run();
}

/** Drops the row once its pin is gone. Only ever called after a successful delete. */
export async function deleteGovActionMetadata(db: D1Database, hash: string): Promise<void> {
  await db.prepare(`DELETE FROM gov_action_metadata WHERE hash = ?`).bind(hash).run();
}
