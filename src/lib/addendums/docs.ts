/// <reference types="@cloudflare/workers-types" />
// CIP-0185 addendum documents hosted by DRepTalk: stored by content hash so an
// on-chain anchor can point at an immutable URL on our own site, plus the
// cleanup of documents no anchor ever referenced.

/** Unanchored documents are kept this long (seconds) before cleanup, covering slow wallet signing and chain depth. */
export const ADDENDUM_DOC_GRACE_SEC = 7 * 86_400;
/** Documents deleted per run. */
export const ADDENDUM_DOC_GC_MAX = 200;

/** Path of a hosted addendum document on the site origin. */
export function addendumDocPath(hash: string): string {
  return `/addendum/${hash}.jsonld`;
}

/** Stores a document. Storing the same bytes again only refreshes its age. */
export async function putAddendumDoc(
  db: D1Database,
  doc: { hash: string; gaId: string; body: string; createdBy: string; now: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO addendum_docs (hash, ga_id, body, created_by, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(hash) DO UPDATE SET created_at = excluded.created_at`,
    )
    .bind(doc.hash, doc.gaId, doc.body, doc.createdBy, doc.now)
    .run();
}

export async function getAddendumDocBody(db: D1Database, hash: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT body FROM addendum_docs WHERE hash = ?')
    .bind(hash)
    .first<{ body: string }>();
  return row?.body ?? null;
}

/**
 * Deletes hosted documents older than the grace period that no discovered
 * label 1694 anchor references, at most ADDENDUM_DOC_GC_MAX per run. Run it
 * only after a clean anchor discovery, so a missed anchor cannot cost a
 * document its hosting.
 */
export async function gcAddendumDocs(db: D1Database, now: number): Promise<{ deleted: number }> {
  const res = await db
    .prepare(
      `DELETE FROM addendum_docs
        WHERE hash IN (
          SELECT d.hash FROM addendum_docs d
           WHERE d.created_at < ?
             AND NOT EXISTS (SELECT 1 FROM ga_addendum_anchors a WHERE a.data_hash = d.hash)
           ORDER BY d.created_at
           LIMIT ?
        )`,
    )
    .bind(now - ADDENDUM_DOC_GRACE_SEC, ADDENDUM_DOC_GC_MAX)
    .run();
  return { deleted: res.meta.changes ?? 0 };
}
