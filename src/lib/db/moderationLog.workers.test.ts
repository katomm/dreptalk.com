/// <reference types="@cloudflare/workers-types" />
// Moderation log tests, run in real workerd against the migrated D1 binding, so
// they cover the trigger of migration 0144 through the real flag functions.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createTopic } from './forum.js';
import { flagPost, unflagPost, FLAG_HIDE_THRESHOLD } from './postFlags.js';
import { listModerationLog, moderationSummary } from './moderationLog.js';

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

const entriesFor = async (postId: string) =>
  (await listModerationLog(db(), 100)).filter((e) => e.postId === postId);

describe('moderation log', () => {
  it('stays empty while a post is below the threshold', async () => {
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD - 1);
    expect(await entriesFor(postId)).toEqual([]);
  });

  it('records one entry when a post is hidden, and none for further flags', async () => {
    const before = Date.now();
    const { topic, postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD + 1);

    const entries = await entriesFor(postId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      hidden: true,
      flagCount: FLAG_HIDE_THRESHOLD,
      topic: { slug: topic.slug, title: topic.title, governance: false },
    });
    // Milliseconds, not seconds.
    expect(Math.abs(entries[0].createdAt - before)).toBeLessThan(60_000);
  });

  it('keeps the hide entry after the flags are withdrawn, newest first', async () => {
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    await unflagPost(db(), { postId, flaggerId: 'drep-0' });

    const entries = await entriesFor(postId);
    expect(entries.map((e) => [e.hidden, e.flagCount])).toEqual([
      [false, FLAG_HIDE_THRESHOLD - 1],
      [true, FLAG_HIDE_THRESHOLD],
    ]);
  });

  it('keeps the entry without topic details once the post is deleted', async () => {
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    await db().prepare('UPDATE posts SET deleted = 1 WHERE id = ?').bind(postId).run();

    const entries = await entriesFor(postId);
    expect(entries).toHaveLength(1);
    expect(entries[0].topic).toBeNull();
  });

  it('summarizes posts hidden now and flags in place now', async () => {
    const start = await moderationSummary(db());
    const { postId } = await newPost();
    await flagTimes(postId, FLAG_HIDE_THRESHOLD);
    expect(await moderationSummary(db())).toEqual({
      hiddenPosts: start.hiddenPosts + 1,
      activeFlags: start.activeFlags + FLAG_HIDE_THRESHOLD,
    });
  });
});
