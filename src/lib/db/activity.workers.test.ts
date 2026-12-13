/// <reference types="@cloudflare/workers-types" />
// Activity event log tests, run in real workerd via @cloudflare/vitest-plugin.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { activityInsert, getActivityPage, insertGovStatusEventIfNew, type ActivityRow } from './activity.js';
import { createTopic, createPost } from './forum.js';
import { withDbClock } from './__tests__/dbClock.js';

const db = () => env.DB;

// Raw read of one topic's events, oldest first. getActivityPage collapses
// each thread to one row, so the write-path cases read the table directly.
async function eventsFor(topicId: string): Promise<ActivityRow[]> {
  const rows = await db()
    .prepare('SELECT * FROM activity WHERE topic_id = ? ORDER BY created_at ASC, id ASC')
    .bind(topicId)
    .all<ActivityRow>();
  return rows.results ?? [];
}

describe('insertGovStatusEventIfNew', () => {
  it('records a transition once and dedups a repeat of the same (topic, target status)', async () => {
    await insertGovStatusEventIfNew(db(), { topicId: 'gtopic', from: 'active', to: 'enacted', createdAt: 100 });
    // Overlapping cron run (or re-run) reports the same transition: must not duplicate.
    await insertGovStatusEventIfNew(db(), { topicId: 'gtopic', from: 'active', to: 'enacted', createdAt: 200 });

    const gov = await eventsFor('gtopic');
    expect(gov.length).toBe(1);
    expect(gov[0].created_at).toBe(100); // the first-recorded event stands

    // A different target status is a distinct milestone and is recorded.
    await insertGovStatusEventIfNew(db(), { topicId: 'gtopic', from: 'ratified', to: 'expired', createdAt: 300 });
    const after = await eventsFor('gtopic');
    expect(after.length).toBe(2);
  });

  it('stamps notified_at with the database clock when notifiedAt is db-now', async () => {
    const { lo, hi } = await withDbClock(db(), () =>
      insertGovStatusEventIfNew(db(), { topicId: 'gtopic-clock', from: 'active', to: 'enacted', createdAt: 100, notifiedAt: 'db-now' }),
    );
    const [row] = await eventsFor('gtopic-clock');
    expect(row.created_at).toBe(100);
    expect(row.notified_at).toBeGreaterThanOrEqual(lo);
    expect(row.notified_at).toBeLessThanOrEqual(hi);
  });
});

describe('activityInsert', () => {
  it('serializes the payload as JSON and leaves a system actor and ref post null', async () => {
    await activityInsert(db(), {
      type: 'gov_status',
      topicId: 'topic-2',
      payload: { from: 'active', to: 'enacted' },
      createdAt: 2000,
    }).run();

    const [row] = await eventsFor('topic-2');
    expect(row).toMatchObject({ type: 'gov_status', actor_id: null, ref_post_id: null, created_at: 2000 });
    expect(JSON.parse(row.payload as string)).toEqual({ from: 'active', to: 'enacted' });
  });

  it('stamps notified_at with the database clock when notifiedAt is db-now', async () => {
    const { lo, hi } = await withDbClock(db(), () =>
      activityInsert(db(), { type: 'gov_created', topicId: 'topic-clock', createdAt: 2000, notifiedAt: 'db-now' }).run(),
    );
    const [row] = await eventsFor('topic-clock');
    expect(row.created_at).toBe(2000);
    expect(row.notified_at).toBeGreaterThanOrEqual(lo);
    expect(row.notified_at).toBeLessThanOrEqual(hi);
  });
});

describe('forum write paths emit activity', () => {
  it('createTopic emits one topic_created for a user topic', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'general',
      authorId: 'user-a',
      title: 'Hello',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 5000,
      rand: 'act1',
    });

    const mine = await eventsFor(topic.id);
    expect(mine.length).toBe(1);
    expect(mine[0]).toMatchObject({
      type: 'topic_created',
      actor_id: 'user-a',
      ref_post_id: null,
      created_at: 5000,
    });
  });

  it('createTopic emits NO activity for a governance topic', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'governance-actions',
      authorId: 'gov-sync',
      title: 'Gov',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      source: 'governance',
      now: 6000,
      rand: 'act2',
    });

    expect(await eventsFor(topic.id)).toEqual([]);
  });

  it('createPost emits one reply_created with the post id', async () => {
    const { topic } = await createTopic(db(), {
      categorySlug: 'general',
      authorId: 'user-a',
      title: 'Thread',
      bodyMd: 'b',
      bodyHtml: '<p>b</p>',
      now: 7000,
      rand: 'act3',
    });
    const reply = await createPost(db(), {
      topicId: topic.id,
      authorId: 'user-b',
      bodyMd: 'r',
      bodyHtml: '<p>r</p>',
      now: 8000,
    });

    const replies = (await eventsFor(topic.id)).filter((r) => r.type === 'reply_created');
    expect(replies.length).toBe(1);
    expect(replies[0]).toMatchObject({
      actor_id: 'user-b',
      ref_post_id: reply.id,
      created_at: 8000,
    });
  });
});

describe('getActivityPage', () => {
  async function seedTopic(id: string, source: 'user' | 'governance', deleted = 0) {
    await db()
      .prepare(
        "INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at, deleted) VALUES (?, ?, 'a', ?, ?, ?, 1, 0, 0, ?)",
      )
      .bind(id, source === 'governance' ? 'governance-actions' : 'general', source, `T-${id}`, `t-${id}`, deleted)
      .run();
  }

  it('filters by type, excludes deleted topics, and returns a total', async () => {
    await seedTopic('gov1', 'governance');
    await seedTopic('gov2', 'governance');
    await seedTopic('forum1', 'user');
    await seedTopic('del1', 'user', 1);

    // gov_created and gov_status sit on different actions so both survive the
    // one-row-per-thread collapse; this case is about the type filter itself.
    await db().batch([
      activityInsert(db(), { type: 'gov_created', topicId: 'gov2', createdAt: 100 }),
      activityInsert(db(), { type: 'gov_status', topicId: 'gov1', payload: { from: 'active', to: 'enacted' }, createdAt: 200 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'forum1', actorId: 'a', refPostId: 'p1', createdAt: 300 }),
      activityInsert(db(), { type: 'topic_created', topicId: 'forum1', actorId: 'a', createdAt: 400 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'del1', actorId: 'a', createdAt: 500 }),
    ]);

    const all = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    // del1's event is excluded (deleted topic) and forum1 shows once, as its
    // newest event: 3 rows, newest first.
    expect(all.total).toBe(3);
    expect(all.rows.map((r) => r.type)).toEqual(['topic_created', 'gov_status', 'gov_created']);

    const gov = await getActivityPage(db(), { filter: 'governance', limit: 50, offset: 0 });
    expect(gov.total).toBe(2);
    expect(gov.rows.every((r) => r.type === 'gov_created' || r.type === 'gov_status')).toBe(true);

    const comments = await getActivityPage(db(), { filter: 'comments', limit: 50, offset: 0 });
    // Comments = human forum activity: new topics AND replies, not just replies,
    // still one row per thread.
    expect(comments.total).toBe(1);
    expect(comments.rows.map((r) => r.type)).toEqual(['topic_created']);
    expect(comments.rows[0].topic_id).toBe('forum1');
  });

  it('adds joined DRep groups to the all feed only, a dissolved one once as dissolved', async () => {
    const tx = (b: string) => `x'${b.repeat(32)}'`;
    // A group a DRep joined and that was later dissolved, a joined active one, and one nobody ever joined.
    const group = (g: string, created: string, dissolved: string | null, former: number) =>
      `INSERT INTO drep_groups (group_tx, group_ix, cur_h, cur_ti, cur_ph, cur_ix, cur_tx, mode, control, seq, status,
         created_h, created_ti, created_ph, created_ix, created_tx, dissolved_h, dissolved_ti, dissolved_ph, dissolved_ix, dissolved_tx, former)
       VALUES (${tx(g)}, 0, 1, 0, 0, 0, ${tx(g)}, 'open', x'00', '1', '${dissolved ? 'dissolved' : 'active'}',
         1, 0, 0, 0, ${tx(created)}, ${dissolved ? `1, 0, 0, 0, ${tx(dissolved)}` : 'NULL, NULL, NULL, NULL, NULL'}, ${former})`;
    const txRow = (b: string, time: number) =>
      `INSERT INTO drep_group_txs (tx_hash, block_height, block_hash, tx_index, block_time) VALUES (${tx(b)}, 1, x'00', 0, ${time})`;
    await db().batch(
      [group('aa', 'a1', 'a2', 1), group('bb', 'b1', null, 0), group('cc', 'c1', null, 1), txRow('a1', 1), txRow('a2', 3), txRow('b1', 2), txRow('c1', 1)].map((q) => db().prepare(q)),
    );
    await seedTopic('forum1', 'user');
    await db().batch([activityInsert(db(), { type: 'topic_created', topicId: 'forum1', actorId: 'a', createdAt: 2000 })]);

    const all = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    expect(all.total).toBe(3);
    expect(all.rows.map((r) => [r.type, r.created_at])).toEqual([
      ['group_dissolved', 3000],
      ['topic_created', 2000],
      ['group_founded', 1000],
    ]);
    expect(JSON.parse(all.rows[0].payload ?? '')).toEqual({ tx: 'aa'.repeat(32), ix: 0 });

    const gov = await getActivityPage(db(), { filter: 'governance', limit: 50, offset: 0 });
    expect(gov.total).toBe(0);
  });

  it('shows a governance action once, as its newest lifecycle status', async () => {
    await seedTopic('gA', 'governance');
    await db().batch([
      activityInsert(db(), { type: 'gov_created', topicId: 'gA', createdAt: 100 }),
      activityInsert(db(), { type: 'gov_status', topicId: 'gA', payload: { from: 'active', to: 'ratified' }, createdAt: 200 }),
      activityInsert(db(), { type: 'gov_status', topicId: 'gA', payload: { from: 'ratified', to: 'enacted' }, createdAt: 300 }),
    ]);

    const res = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    // created and ratified are superseded by the newest event: one row, the outcome.
    expect(res.total).toBe(1);
    expect(res.rows.map((r) => r.type)).toEqual(['gov_status']);
    expect(res.rows[0].payload).toContain('enacted');
  });

  it('shows a ratified action as ratified until it enacts', async () => {
    await seedTopic('gR', 'governance');
    await db().batch([
      activityInsert(db(), { type: 'gov_created', topicId: 'gR', createdAt: 100 }),
      activityInsert(db(), { type: 'gov_status', topicId: 'gR', payload: { from: 'active', to: 'ratified' }, createdAt: 200 }),
    ]);

    const res = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    // No enacted yet: the row shows the current status (ratified), not the old created event.
    expect(res.total).toBe(1);
    expect(res.rows[0].payload).toContain('ratified');
  });

  it('shows a discussion thread once, as its newest reply', async () => {
    await seedTopic('fT', 'user');
    await db().batch([
      activityInsert(db(), { type: 'topic_created', topicId: 'fT', actorId: 'a', createdAt: 100 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'fT', actorId: 'b', refPostId: 'p1', createdAt: 200 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'fT', actorId: 'c', refPostId: 'p2', createdAt: 300 }),
    ]);

    const res = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    expect(res.total).toBe(1);
    expect(res.rows[0]).toMatchObject({ type: 'reply_created', actor_id: 'c', ref_post_id: 'p2' });
  });

  it('shows a governance thread once, whether its newest event is a comment or a status change', async () => {
    await seedTopic('gC', 'governance');
    await db().batch([
      activityInsert(db(), { type: 'gov_created', topicId: 'gC', createdAt: 100 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'gC', actorId: 'a', refPostId: 'p1', createdAt: 200 }),
    ]);

    const res = await getActivityPage(db(), { filter: 'all', limit: 50, offset: 0 });
    expect(res.total).toBe(1);
    expect(res.rows[0].type).toBe('reply_created');

    // The governance tab still shows the thread's lifecycle row.
    const gov = await getActivityPage(db(), { filter: 'governance', limit: 50, offset: 0 });
    expect(gov.rows.map((r) => r.type)).toEqual(['gov_created']);
  });

  it('paginates with limit and offset', async () => {
    await seedTopic('page1', 'user');
    await seedTopic('page2', 'user');
    await seedTopic('page3', 'user');
    await db().batch([
      activityInsert(db(), { type: 'reply_created', topicId: 'page1', actorId: 'a', createdAt: 1 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'page2', actorId: 'a', createdAt: 2 }),
      activityInsert(db(), { type: 'reply_created', topicId: 'page3', actorId: 'a', createdAt: 3 }),
    ]);
    const page = await getActivityPage(db(), { filter: 'comments', limit: 2, offset: 0 });
    expect(page.rows.length).toBe(2);
    expect(page.total).toBe(3);
    const page2 = await getActivityPage(db(), { filter: 'comments', limit: 2, offset: 2 });
    expect(page2.rows.length).toBe(1);
  });
});
