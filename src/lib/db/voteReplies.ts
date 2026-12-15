/// <reference types="@cloudflare/workers-types" />
// Vote replies: a proposer's one reply per vote under a governance topic,
// at most VOTE_REPLY_LIMIT per topic. The slot is enforced by the unique
// partial index idx_posts_vote_ref, the topic limit by a guarded insert.
import { rowToPost, type Post } from './forum.js';
import { VOTE_REPLY_LIMIT, type VoteRefRole } from '../forum/voteReply.js';

export interface VoteReplyRef {
  role: VoteRefRole;
  key: string;
  vote: string;
  hash: string | null;
}

/**
 * Creates a vote reply as a top-level post carrying the vote reference.
 * Throws 'topic_not_found', 'topic_locked', 'vote_reply_taken' (the vote
 * already has a live reply) or 'vote_reply_limit' (the topic is full).
 * One batch: the insert is conditional on the count, and the post_count bump
 * and activity row only run when the insert added a row, so a rejected reply
 * moves nothing even when two writers race for the last slot.
 */
export async function createVoteReply(
  db: D1Database,
  args: {
    topicId: string;
    authorId: string;
    bodyMd: string;
    bodyHtml: string;
    now: number;
    proposerGrantId: string | null;
    ref: VoteReplyRef;
  },
): Promise<Post> {
  const { topicId, authorId, bodyMd, bodyHtml, now, proposerGrantId, ref } = args;

  const topicRow = await db
    .prepare('SELECT id, deleted, locked FROM topics WHERE id = ?')
    .bind(topicId)
    .first<{ id: string; deleted: number; locked: number }>();
  if (!topicRow || topicRow.deleted === 1) throw new Error('topic_not_found');
  if (topicRow.locked === 1) throw new Error('topic_locked');

  const postId = crypto.randomUUID();

  const insertPost = db
    .prepare(
      `INSERT INTO posts
         (id, topic_id, author_id, parent_post_id, reply_to_post_id, body_md, body_html, created_at, proposer_grant_id,
          vote_ref_role, vote_ref_key, vote_ref_vote, vote_ref_hash)
       SELECT ?1, ?2, ?3, NULL, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
       WHERE (SELECT COUNT(*) FROM posts WHERE topic_id = ?2 AND vote_ref_key IS NOT NULL AND deleted = 0) < ?12`,
    )
    .bind(
      postId, topicId, authorId, bodyMd, bodyHtml, now, proposerGrantId,
      ref.role, ref.key, ref.vote, ref.hash, VOTE_REPLY_LIMIT,
    );

  const updateTopic = db
    .prepare(
      'UPDATE topics SET post_count = post_count + 1, last_post_at = ?1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM posts WHERE id = ?3)',
    )
    .bind(now, topicId, postId);

  // Same columns as activityInsert (notified_at defaults to the feed date), guarded on the new post.
  const activity = db
    .prepare(
      `INSERT INTO activity (id, type, actor_id, topic_id, ref_post_id, payload, created_at, notified_at)
       SELECT ?1, 'reply_created', ?2, ?3, ?4, NULL, ?5, ?5
       WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?4)`,
    )
    .bind(crypto.randomUUID(), authorId, topicId, postId, now);

  let results: D1Result[];
  try {
    results = await db.batch([insertPost, updateTopic, activity]);
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(`${err.message} ${(err as { cause?: { message?: string } }).cause?.message ?? ''}`)) {
      throw new Error('vote_reply_taken');
    }
    throw err;
  }
  if ((results[0]?.meta?.changes ?? 0) === 0) {
    // Nothing was inserted: report a taken slot before the full topic.
    const taken = await db
      .prepare(
        'SELECT 1 AS x FROM posts WHERE topic_id = ? AND vote_ref_role = ? AND vote_ref_key = ? AND deleted = 0',
      )
      .bind(topicId, ref.role, ref.key)
      .first();
    throw new Error(taken ? 'vote_reply_taken' : 'vote_reply_limit');
  }

  return rowToPost({
    id: postId,
    topic_id: topicId,
    author_id: authorId,
    parent_post_id: null,
    reply_to_post_id: null,
    body_md: bodyMd,
    body_html: bodyHtml,
    up_count: 0,
    down_count: 0,
    flag_count: 0,
    hidden: 0,
    edited_at: null,
    deleted: 0,
    created_at: now,
    source: null,
    vote: null,
    proposer_grant_id: proposerGrantId,
    vote_ref_role: ref.role,
    vote_ref_key: ref.key,
    vote_ref_vote: ref.vote,
    vote_ref_hash: ref.hash,
  });
}

/**
 * Slot state of a topic: how many live vote replies it holds (hidden ones keep
 * their slot) and which vote each belongs to, keyed `${role}:${key}`.
 */
export async function getVoteReplyState(
  db: D1Database,
  topicId: string,
): Promise<{ used: number; byVote: Map<string, { postId: string; hidden: boolean }> }> {
  const rows =
    (
      await db
        .prepare(
          `SELECT id, vote_ref_role, vote_ref_key, hidden FROM posts
           WHERE topic_id = ? AND vote_ref_key IS NOT NULL AND deleted = 0`,
        )
        .bind(topicId)
        .all<{ id: string; vote_ref_role: string; vote_ref_key: string; hidden: number }>()
    ).results ?? [];
  const byVote = new Map<string, { postId: string; hidden: boolean }>();
  for (const r of rows) byVote.set(`${r.vote_ref_role}:${r.vote_ref_key}`, { postId: r.id, hidden: r.hidden === 1 });
  return { used: rows.length, byVote };
}
