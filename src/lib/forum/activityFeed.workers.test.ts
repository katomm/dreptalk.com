/// <reference types="@cloudflare/workers-types" />
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createTopic, createPost } from '../db/forum.js';
import { loadActivityFeed } from './activityFeed.js';

const db = () => env.DB;

describe('loadActivityFeed', () => {
  it('maps a forum reply to a commented/replied event with author and title', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'budget',
      authorId: 'user-a',
      title: 'Budget thread',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 1000,
      rand: 'feed1',
    });
    await createPost(db(), {
      topicId: topic.id,
      authorId: 'user-b',
      bodyMd: 'r',
      bodyHtml: '<p>r</p>',
      now: 2000,
    });

    const { events: feed } = await loadActivityFeed(db(), { limit: 10 });

    // One row per thread, showing its newest event: the reply.
    expect(feed).toHaveLength(1);
    expect(feed[0].kind).toBe('reply_created');
    expect(feed[0].topic.title).toBe('Budget thread');
    expect(feed[0].topic.categoryName).toBe('Budget and Treasury');
    expect(feed[0].topic.source).toBe('user');
    expect(feed[0].refPostId).not.toBeNull();
    expect(feed[0].actor?.authorId).toBe('user-b');
  });

  it('drops events whose topic is deleted', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'general',
      authorId: 'user-c',
      title: 'Doomed',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 3000,
      rand: 'feed2',
    });
    await db().prepare('UPDATE topics SET deleted = 1 WHERE id = ?').bind(topic.id).run();

    const { events: feed } = await loadActivityFeed(db(), { limit: 10 });
    expect(feed.some((e) => e.topic.title === 'Doomed')).toBe(false);
  });

  it('filter comments returns human topics and replies, with an accurate total', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'general',
      authorId: 'user-d',
      title: 'Filter thread',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 4000,
      rand: 'feed3',
    });
    await createPost(db(), {
      topicId: topic.id,
      authorId: 'user-e',
      bodyMd: 'r',
      bodyHtml: '<p>r</p>',
      now: 5000,
    });
    await createTopic(db(), {
      categorySlug: 'general',
      authorId: 'user-f',
      title: 'Quiet thread',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 4500,
      rand: 'feed3b',
    });

    // A reply and a topic start both count as comments; the gov filter would
    // exclude both. One row per thread, newest first: the replied thread, then
    // the quiet one with only its topic start.
    const { events, total } = await loadActivityFeed(db(), { filter: 'comments', limit: 10 });
    expect(events.map((e) => e.kind)).toEqual(['reply_created', 'topic_created']);
    expect(events[1].actor?.authorId).toBe('user-f');
    expect(total).toBe(2);
  });

  it('fills postCount always and participants when requested', async () => {
    const { topic } = await createTopic(env.DB, {
      categorySlug: 'general', authorId: 'alice', title: 'Feed enrich',
      bodyMd: 'op', bodyHtml: '<p>op</p>', now: 1_700_060_000_000, rand: 'af01',
    });
    await createPost(env.DB, { topicId: topic.id, authorId: 'bob', bodyMd: 'r', bodyHtml: '<p>r</p>', now: 1_700_060_100_000 });

    const withP = await loadActivityFeed(env.DB, { filter: 'all', limit: 20, withParticipants: true });
    const ev = withP.events.find((e) => e.topic.slug === topic.slug);
    expect(ev?.topic.postCount).toBe(2);
    expect(ev?.participants).toBe(2);

    const withoutP = await loadActivityFeed(env.DB, { filter: 'all', limit: 20 });
    const ev2 = withoutP.events.find((e) => e.topic.slug === topic.slug);
    expect(ev2?.participants).toBeNull();
    expect(ev2?.topic.postCount).toBe(2);
  });
});
