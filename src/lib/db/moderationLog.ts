/// <reference types="@cloudflare/workers-types" />
// Read side of the public moderation log. The rows are written by the
// posts_moderation_log_au trigger (migration 0144), never by app code.
//
// Everything returned here is public. The hide happens at the very moment of
// the deciding flag, so an exact time could be matched with who was active
// then: only the day leaves this module, and no flag count.

/** What the public may learn about the post behind an entry. */
export type ModerationLogPost =
  | { state: 'linked'; id: string; topicSlug: string; topicTitle: string; governance: boolean }
  /** The topic's opening post is hidden: title and slug are that author's words too. */
  | { state: 'withheld' }
  | { state: 'deleted' };

export interface ModerationLogEntry {
  id: number;
  /** UTC day, YYYY-MM-DD. */
  day: string;
  /** True when the post was hidden, false when it became visible again. */
  hidden: boolean;
  post: ModerationLogPost;
}

interface Row {
  id: number;
  post_id: string;
  hidden: number;
  day: string;
  slug: string | null;
  title: string | null;
  source: string | null;
  opening_hidden: number;
}

function publicPost(r: Row): ModerationLogPost {
  if (r.slug === null || r.title === null) return { state: 'deleted' };
  if (r.opening_hidden === 1) return { state: 'withheld' };
  return { state: 'linked', id: r.post_id, topicSlug: r.slug, topicTitle: r.title, governance: r.source === 'governance' };
}

/** Most recent hide and restore events first. */
export async function listModerationLog(db: D1Database, limit: number): Promise<ModerationLogEntry[]> {
  const res = await db
    .prepare(
      `SELECT l.id, l.post_id, l.hidden, date(l.created_at / 1000, 'unixepoch') AS day,
              t.slug, t.title, t.source,
              EXISTS (SELECT 1 FROM posts o
                       WHERE o.topic_id = t.id AND o.author_id = t.author_id
                         AND o.created_at = t.created_at AND o.hidden = 1) AS opening_hidden
         FROM moderation_log l
         LEFT JOIN posts p ON p.id = l.post_id AND p.deleted = 0
         LEFT JOIN topics t ON t.id = p.topic_id AND t.deleted = 0
        ORDER BY l.id DESC
        LIMIT ?`,
    )
    .bind(limit)
    .all<Row>();
  return res.results.map((r) => ({ id: r.id, day: r.day, hidden: r.hidden === 1, post: publicPost(r) }));
}

/** Posts hidden right now, in topics that still exist. */
export async function countHiddenPosts(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM posts p JOIN topics t ON t.id = p.topic_id
        WHERE p.hidden = 1 AND p.deleted = 0 AND t.deleted = 0`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}
