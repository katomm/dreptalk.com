import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';

async function insertReply(id: string, topicId: string, key: string): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at, vote_ref_role, vote_ref_key, vote_ref_vote, vote_ref_hash)
       VALUES (?1, ?2, 'u1', 'x', '<p>x</p>', 1000, 'drep', ?3, 'Yes', NULL)`,
    )
    .bind(id, topicId, key)
    .run();
}

describe('posts.vote_ref', () => {
  it('vote_ref index rejects a second live reply for the same vote and allows one after deleted = 1', async () => {
    await insertReply('p1', 't1', 'drep1abc');
    await expect(insertReply('p2', 't1', 'drep1abc')).rejects.toThrow();
    // A different topic or a different voter is fine.
    await insertReply('p3', 't2', 'drep1abc');
    await insertReply('p4', 't1', 'drep1xyz');
    await env.DB.prepare(`UPDATE posts SET deleted = 1 WHERE id = 'p1'`).run();
    await insertReply('p5', 't1', 'drep1abc');
  });
});
