/// <reference types="@cloudflare/workers-types" />
// Moderation log tests, run in real workerd against the migrated D1 binding, so
// they cover the trigger of migration 0144 through the real flag functions.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createPost, createTopic } from './forum.js';
import { flagPost, unflagPost, FLAG_HIDE_THRESHOLD } from './postFlags.js';
import { countHiddenPosts, listModerationLog } from './moderationLog.js';

const db = () => env.DB;
const NOW = 1_751_000_000_000;

let seq = 0;
async function newPost() {
  seq++;
  const { topic, firstPost } = await createTopic(db(), {
    categorySlug: 'general',
    authorId: 'author-x',
    title: `Moderation fixture ${seq}`,
    bodyMd: 'body',
    bodyHtml: '<p>body</p>',
    now: NOW,
    rand: `m${seq}`,
  });
  return { topic, postId: firstPost.id };
}

async function flagTimes(postId: string, n: number) {
  for (let i = 0; i < n; i++) await flagPost(db(), { postId, flaggerId: `drep-${i}`, now: NOW });
}

/** The entries written since the given log id, so tests do not see each other's rows. */
async function lastId(): Promise<number> {
  return (await listModerationLog(db(), 1))[0]?.id ?? 0;
}
const entriesSince = async (id: number) => (await listModerationLog(db(), 100)).filter((e) => e.id > id);

/** A reply in the topic, by an author of its own. */
async function newReply(topicId: string): Promise<string> {
  seq++;
  const reply = await createPost(db(), {
    topicId, authorId: 'author-y', bodyMd: 'reply', bodyHtml: '<p>reply</p>', now: NOW + 1000 + seq,
  });
  return reply.id;
}

describe('moderation log', () => {
  it('stays empty while a post is below the threshold', async () => {
    const start = await lastId();
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD - 1);
    expect(await entriesSince(start)).toEqual([]);
  });

  it('records one entry when a reply is hidden, and none for further flags', async () => {
    const start = await lastId();
    const { topic } = await newPost();
    const postId = await newReply(topic.id);
    await flagTimes(postId, FLAG_HIDE_THRESHOLD + 1);

    const entries = await entriesSince(start);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      hidden: true,
      post: { state: 'linked', id: postId, topicSlug: topic.slug, topicTitle: topic.title, governance: false },
    });
  });

  it('gives out the day only, and neither a flag count nor a flagger', async () => {
    const start = await lastId();
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    const [entry] = await entriesSince(start);
    expect(Object.keys(entry).sort()).toEqual(['day', 'hidden', 'id', 'post']);
    expect(entry.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The trigger stores milliseconds: seconds would give a day in 1970.
    expect(Math.abs(Date.parse(entry.day) - Date.now())).toBeLessThan(2 * 86_400_000);
  });

  it('withholds the title and link while the opening post is hidden, also for its replies', async () => {
    const start = await lastId();
    const { topic, postId } = await newPost();
    const replyId = await newReply(topic.id);
    await flagTimes(replyId, FLAG_HIDE_THRESHOLD);
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);

    expect((await entriesSince(start)).map((e) => e.post)).toEqual([{ state: 'withheld' }, { state: 'withheld' }]);
  });

  it('keeps the hide entry after the flags are withdrawn, newest first', async () => {
    const start = await lastId();
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    await unflagPost(db(), { postId, flaggerId: 'drep-0' });

    const entries = await entriesSince(start);
    expect(entries.map((e) => [e.hidden, e.post.state])).toEqual([
      [false, 'linked'],
      [true, 'linked'],
    ]);
  });

  it('keeps the entry without any post details once the post is deleted', async () => {
    const start = await lastId();
    const { topic } = await newPost();
    const postId = await newReply(topic.id);
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    await db().prepare('UPDATE posts SET deleted = 1 WHERE id = ?').bind(postId).run();

    expect((await entriesSince(start)).map((e) => e.post)).toEqual([{ state: 'deleted' }]);
  });

  it('counts the posts hidden now', async () => {
    const before = await countHiddenPosts(db());
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    expect(await countHiddenPosts(db())).toBe(before + 1);
  });
});
