import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createVoteReply, getVoteReplyState } from './voteReplies.js';
import { isActionProposer } from '../auth/actionProposer.js';
import { VOTE_REPLY_LIMIT } from '../forum/voteReply.js';
import { getLiveVoteRationalePostIds, removeVoteRationalePost, upsertVoteRationalePost } from './voteRationalePost.js';
import { loadVoteReplyCards } from '../forum/voteReplyCard.js';
import { threadPageUrl } from '../forum/paging.js';
import type { GovernanceAction } from './governance.js';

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

async function seedTopic(id: string, locked = 0): Promise<void> {
  await env.DB
    .prepare(
      `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at, locked)
       VALUES (?1, 'governance-actions', 'gov-sync', 'governance', ?1, ?1, 1, 0, 0, ?2)`,
    )
    .bind(id, locked)
    .run();
}

function reply(topicId: string, key: string, now = 2000, role: 'drep' | 'spo' | 'cc' = 'drep') {
  return createVoteReply(env.DB, {
    topicId,
    authorId: 'u1',
    bodyMd: 'hi',
    bodyHtml: '<p>hi</p>',
    now,
    proposerGrantId: null,
    ref: { role, key, vote: 'No', hash: 'abc' },
  });
}

async function postCount(topicId: string): Promise<number> {
  return (await env.DB.prepare('SELECT post_count AS c FROM topics WHERE id = ?').bind(topicId).first<{ c: number }>())!.c;
}

async function activityCount(topicId: string): Promise<number> {
  return (await env.DB.prepare('SELECT COUNT(*) AS c FROM activity WHERE topic_id = ?').bind(topicId).first<{ c: number }>())!.c;
}

describe('createVoteReply', () => {
  it('stores the reply with its ref and no parent, bumps post_count and emits one activity row', async () => {
    await seedTopic('vt1');
    const post = await reply('vt1', 'drep1a');
    expect(post.voteRef).toMatchObject({ role: 'drep', key: 'drep1a', vote: 'No' });
    const row = await env.DB
      .prepare('SELECT parent_post_id, reply_to_post_id, vote_ref_key FROM posts WHERE id = ?')
      .bind(post.id)
      .first<{ parent_post_id: string | null; reply_to_post_id: string | null; vote_ref_key: string }>();
    expect(row).toEqual({ parent_post_id: null, reply_to_post_id: null, vote_ref_key: 'drep1a' });
    expect(await postCount('vt1')).toBe(2);
    const act = await env.DB.prepare("SELECT COUNT(*) AS c FROM activity WHERE ref_post_id = ? AND type = 'reply_created'").bind(post.id).first<{ c: number }>();
    expect(act!.c).toBe(1);
  });

  it('rejects a second reply on the same vote and changes nothing', async () => {
    await seedTopic('vt2');
    await reply('vt2', 'drep1a');
    await expect(reply('vt2', 'drep1a')).rejects.toThrow('vote_reply_taken');
    expect(await postCount('vt2')).toBe(2);
    expect(await activityCount('vt2')).toBe(1);
    expect((await getVoteReplyState(env.DB, 'vt2')).used).toBe(1);
  });

  it('rejects the reply after the limit and leaves post_count and activity alone', async () => {
    await seedTopic('vt3');
    for (let i = 0; i < VOTE_REPLY_LIMIT; i++) await reply('vt3', `drep${i}`);
    const before = await postCount('vt3');
    const actBefore = await activityCount('vt3');
    await expect(reply('vt3', 'drepX')).rejects.toThrow('vote_reply_limit');
    expect(await postCount('vt3')).toBe(before);
    expect(await activityCount('vt3')).toBe(actBefore);
  });

  it('reports a taken vote before the limit when the topic is full', async () => {
    await seedTopic('vt7');
    for (let i = 0; i < VOTE_REPLY_LIMIT; i++) await reply('vt7', `drep${i}`);
    await expect(reply('vt7', 'drep3')).rejects.toThrow('vote_reply_taken');
  });

  it('lets exactly one of two concurrent writers take the last slot', async () => {
    await seedTopic('vt4');
    for (let i = 0; i < VOTE_REPLY_LIMIT - 1; i++) await reply('vt4', `drep${i}`);
    const results = await Promise.allSettled([reply('vt4', 'spoA', 3000, 'spo'), reply('vt4', 'spoB', 3001, 'spo')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect((rejected[0].reason as Error).message).toBe('vote_reply_limit');
    expect((await getVoteReplyState(env.DB, 'vt4')).used).toBe(VOTE_REPLY_LIMIT);
    expect(await postCount('vt4')).toBe(1 + VOTE_REPLY_LIMIT);
  });

  it('keeps the same topic checks as createPost', async () => {
    await expect(reply('missing', 'drep1a')).rejects.toThrow('topic_not_found');
    await seedTopic('vt5', 1);
    await expect(reply('vt5', 'drep1a')).rejects.toThrow('topic_locked');
  });
});

describe('vote reply after its cross-post is removed', () => {
  it('keeps the reply live and its slot used while the card stops linking the cross-post', async () => {
    await seedTopic('vt8');
    await env.DB
      .prepare(
        `INSERT INTO users (id, stake_addr, drep_id, is_drep, is_proposer, is_spo, is_cc, role, status, created_at, last_verified_at)
         VALUES ('voter1', 'stake1voter', 'drep1voter', 1, 0, 0, 0, 'member', 'active', 100, 100)`,
      )
      .run();
    await upsertVoteRationalePost(env.DB, { topicId: 'vt8', authorId: 'voter1', vote: 'no', bodyMd: 'r', bodyHtml: '<p>r</p>', now: 1500 });
    const crossPostId = (await getLiveVoteRationalePostIds(env.DB, 'vt8', ['voter1'])).get('voter1');
    expect(crossPostId).toBeTruthy();

    const post = await reply('vt8', 'drep1voter');
    const ga = { id: 'ga-vt8' } as GovernanceAction;
    const topic = { id: 'vt8', slug: 'vt8' };
    const before = (await loadVoteReplyCards(env.DB, ga, topic, [post])).get(post.id);
    expect(before?.crossPostHref).toBe(threadPageUrl({ slug: 'vt8', governance: true, hash: `#post-${crossPostId}` }));

    // The voter re-votes with cross-posting turned off.
    await removeVoteRationalePost(env.DB, { topicId: 'vt8', authorId: 'voter1', now: 3000 });

    const row = await env.DB
      .prepare('SELECT deleted, parent_post_id FROM posts WHERE id = ?')
      .bind(post.id)
      .first<{ deleted: number; parent_post_id: string | null }>();
    expect(row).toEqual({ deleted: 0, parent_post_id: null });
    const state = await getVoteReplyState(env.DB, 'vt8');
    expect(state.used).toBe(1);
    expect(state.byVote.get('drep:drep1voter')?.postId).toBe(post.id);
    expect((await getLiveVoteRationalePostIds(env.DB, 'vt8', ['voter1'])).get('voter1') ?? null).toBeNull();

    const after = (await loadVoteReplyCards(env.DB, ga, topic, [post])).get(post.id);
    expect(after).toBeDefined();
    expect(after!.crossPostHref).toBeNull();
    // No vote row is seeded, so the card falls back to the stored vote.
    expect(after!.missing).toBe(true);
    expect(after!.vote).toBe('No');
  });
});

describe('getVoteReplyState', () => {
  it('counts hidden replies, skips deleted ones and keys by role and key', async () => {
    await seedTopic('vt6');
    const a = await reply('vt6', 'k1', 2000, 'cc');
    const b = await reply('vt6', 'k2');
    const c = await reply('vt6', 'k3');
    await env.DB.prepare('UPDATE posts SET hidden = 1 WHERE id = ?').bind(a.id).run();
    await env.DB.prepare('UPDATE posts SET deleted = 1 WHERE id = ?').bind(c.id).run();
    const state = await getVoteReplyState(env.DB, 'vt6');
    expect(state.used).toBe(2);
    expect(state.byVote.get('cc:k1')).toEqual({ postId: a.id, hidden: true });
    expect(state.byVote.get('drep:k2')).toEqual({ postId: b.id, hidden: false });
    expect(state.byVote.has('drep:k3')).toBe(false);
  });
});

describe('isActionProposer', () => {
  async function seedUser(id: string, opts: { proposer: number; status: string; stake: string | null }) {
    await env.DB
      .prepare(
        `INSERT INTO users (id, stake_addr, is_drep, is_proposer, is_spo, is_cc, role, status, created_at, last_verified_at)
         VALUES (?1, ?2, 0, ?3, 0, 0, 'member', ?4, 100, 100)`,
      )
      .bind(id, opts.stake, opts.proposer, opts.status)
      .run();
  }

  it('is true only for an active proposer whose stake address is the return address', async () => {
    await seedUser('pa', { proposer: 1, status: 'active', stake: 'stake1own' });
    await seedUser('pb', { proposer: 1, status: 'suspended', stake: 'stake1own2' });
    await seedUser('pc', { proposer: 0, status: 'active', stake: 'stake1own3' });
    const action = { returnAddress: 'stake1own' };
    expect(await isActionProposer(env.DB, { id: 'pa', roles: ['proposer'] }, action)).toBe(true);
    // Session without the proposer role (for example a co-proposer session).
    expect(await isActionProposer(env.DB, { id: 'pa', roles: ['co-proposer'] }, action)).toBe(false);
    expect(await isActionProposer(env.DB, { id: 'pa', roles: ['proposer'] }, { returnAddress: 'stake1other' })).toBe(false);
    expect(await isActionProposer(env.DB, { id: 'pa', roles: ['proposer'] }, { returnAddress: null })).toBe(false);
    expect(await isActionProposer(env.DB, { id: 'pb', roles: ['proposer'] }, { returnAddress: 'stake1own2' })).toBe(false);
    expect(await isActionProposer(env.DB, { id: 'pc', roles: ['proposer'] }, { returnAddress: 'stake1own3' })).toBe(false);
    expect(await isActionProposer(env.DB, { id: 'nobody', roles: ['proposer'] }, action)).toBe(false);
  });
});
