/// <reference types="@cloudflare/workers-types" />
// Read side of the moderation log. The rows are written by the
// posts_moderation_log_au trigger (migration 0144), never by app code.

export interface ModerationLogEntry {
  id: number;
  postId: string;
  /** True when the post was hidden, false when it became visible again. */
  hidden: boolean;
  /** Flags on the post at that moment. */
  flagCount: number;
  /** ms */
  createdAt: number;
  /** Where the post lives, or null once the post or its topic is deleted. */
  topic: { slug: string; title: string; governance: boolean } | null;
}

export interface ModerationSummary {
  /** Posts hidden right now. */
  hiddenPosts: number;
  /** Flags in place right now, on any post. */
  activeFlags: number;
}

interface Row {
  id: number;
  post_id: string;
  hidden: number;
  flag_count: number;
  created_at: number;
  slug: string | null;
  title: string | null;
  source: string | null;
}

/** Most recent hide and restore events first. */
export async function listModerationLog(db: D1Database, limit: number): Promise<ModerationLogEntry[]> {
  const res = await db
    .prepare(
      `SELECT l.id, l.post_id, l.hidden, l.flag_count, l.created_at, t.slug, t.title, t.source
         FROM moderation_log l
         LEFT JOIN posts p ON p.id = l.post_id AND p.deleted = 0
         LEFT JOIN topics t ON t.id = p.topic_id AND t.deleted = 0
        ORDER BY l.id DESC
        LIMIT ?`,
    )
    .bind(limit)
    .all<Row>();
  return res.results.map((r) => ({
    id: r.id,
    postId: r.post_id,
    hidden: r.hidden === 1,
    flagCount: r.flag_count,
    createdAt: r.created_at,
    topic:
      r.slug !== null && r.title !== null
        ? { slug: r.slug, title: r.title, governance: r.source === 'governance' }
        : null,
  }));
}

/** The current state next to the history, so an empty log can be told from a broken one. */
export async function moderationSummary(db: D1Database): Promise<ModerationSummary> {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM posts WHERE hidden = 1 AND deleted = 0) AS hidden_posts,
              (SELECT COUNT(*) FROM post_flags) AS active_flags`,
    )
    .first<{ hidden_posts: number; active_flags: number }>();
  return { hiddenPosts: row?.hidden_posts ?? 0, activeFlags: row?.active_flags ?? 0 };
}
