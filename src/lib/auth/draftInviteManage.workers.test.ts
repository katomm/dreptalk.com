// Workers-runtime tests for the draft invite management handlers: create,
// withdraw, revoke. Real D1 in workerd. Handlers take unix seconds, the
// forum handlers' ms clock is never passed in.

import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import {
  handleCreateDraftInvite,
  handleRevokeDraftInvite,
  handleWithdrawDraftInvite,
  pickInviterRole,
} from './draftInviteManage.js';
import { createDraftInvite, redeemDraftInvite, getValidActiveInvite, hasDraftAuthorInvite } from '../db/draftInvites.js';
import { loadInviterInviteViews, loadNewcomerInviteCard } from '../db/draftInviteHome.js';
import { upsertUserFromAuth } from '../db/users.js';
import { createSession, getSession } from './session.js';

const db = () => env.DB as D1Database;
const NOW = 1_700_000_000;

let seq = 0;
async function makeUser(roles: ('drep' | 'proposer' | 'spo' | 'cc')[] = ['drep']) {
  seq += 1;
  const stakeAddr = `stake_test1-draftinv-${NOW}-${seq}`;
  const row = await upsertUserFromAuth(db(), { stakeAddr, roles, now: NOW });
  return { userId: row.id, stakeAddr };
}

async function inviteRow(inviteId: string) {
  return db()
    .prepare('SELECT inviter_role, inviter_stake_addr, status FROM draft_invites WHERE id = ?1')
    .bind(inviteId)
    .first<{ inviter_role: string; inviter_stake_addr: string | null; status: string }>();
}

async function open(inviterUserId: string) {
  const inv = await createDraftInvite(db(), { inviterUserId, inviterRole: 'drep', inviterStakeAddr: null, now: NOW });
  if (!inv) throw new Error('quota');
  return inv.inviteId;
}

/** An invite redeemed by a fresh invitee, so it is active. */
async function openActive(inviterUserId: string) {
  const inviteId = await open(inviterUserId);
  const invitee = await makeUser(['drep']);
  const r = await redeemDraftInvite(db(), {
    inviteId,
    inviteeUserId: invitee.userId,
    inviteeStakeAddr: invitee.stakeAddr,
    displayName: 'Invitee',
    now: NOW,
  });
  if (!r.ok) throw new Error(r.reason);
  return inviteId;
}

describe('pickInviterRole', () => {
  it('picks the highest writer role', () => {
    expect(pickInviterRole(['proposer', 'spo', 'member'])).toBe('spo');
    expect(pickInviterRole(['member', 'co-proposer'])).toBeNull();
  });
});

describe('handleCreateDraftInvite', () => {
  it('writer creates an invite with role snapshot', async () => {
    const u = await makeUser(['drep']);
    const res = await handleCreateDraftInvite({ db: db(), user: { id: u.userId, roles: ['drep', 'member'] }, now: NOW });
    expect(res.status).toBe(200);
    const json = res.json as { inviteUrl: string; expiresAt: number };
    expect(json.inviteUrl).toMatch(/^\/draft-invite\/redeem\?code=.+/);
    expect(json.expiresAt).toBeGreaterThan(NOW);
    const row = await db()
      .prepare('SELECT inviter_role, inviter_stake_addr FROM draft_invites WHERE inviter_user_id = ?1')
      .bind(u.userId)
      .first<{ inviter_role: string; inviter_stake_addr: string | null }>();
    expect(row).toEqual({ inviter_role: 'drep', inviter_stake_addr: u.stakeAddr });
  });

  it('stores a null stake address when the account has none', async () => {
    const id = `draftinv-nostake-${NOW}`;
    await db()
      .prepare(
        `INSERT INTO users (id, drep_id, stake_addr, is_drep, role, status, created_at, last_verified_at)
         VALUES (?1, ?2, NULL, 1, 'drep', 'active', ?3, ?3)`,
      )
      .bind(id, `drep1-${id}`, NOW)
      .run();
    const res = await handleCreateDraftInvite({ db: db(), user: { id, roles: ['drep'] }, now: NOW });
    expect(res.status).toBe(200);
    const row = await db()
      .prepare('SELECT inviter_stake_addr FROM draft_invites WHERE inviter_user_id = ?1')
      .bind(id)
      .first<{ inviter_stake_addr: string | null }>();
    expect(row?.inviter_stake_addr).toBeNull();
  });

  it('member and co-proposer get 403', async () => {
    const u = await makeUser(['drep']);
    for (const roles of [['member'], ['co-proposer'], ['member', 'co-proposer']]) {
      const res = await handleCreateDraftInvite({ db: db(), user: { id: u.userId, roles }, now: NOW });
      expect(res.status).toBe(403);
    }
  });

  it('a DRep whose registration ended gets the posting 403', async () => {
    const id = `draftinv-deregistered-${NOW}`;
    const drepId = `drep1-${id}`;
    await db()
      .prepare(
        `INSERT INTO users (id, drep_id, stake_addr, is_drep, role, status, created_at, last_verified_at)
         VALUES (?1, ?2, NULL, 1, 'drep', 'active', ?3, ?3)`,
      )
      .bind(id, drepId, NOW)
      .run();
    await db()
      .prepare(
        `INSERT INTO dreps (drep_id, status, active, last_synced_at, created_at)
         VALUES (?1, 'deregistered', 0, ?2, ?2)`,
      )
      .bind(drepId, NOW)
      .run();
    const res = await handleCreateDraftInvite({ db: db(), user: { id, roles: ['drep'] }, now: NOW });
    expect(res).toEqual({
      status: 403,
      json: { ok: false, error: 'Your DRep registration has ended, so posting is disabled.' },
    });
    const row = await db()
      .prepare('SELECT COUNT(*) AS n FROM draft_invites WHERE inviter_user_id = ?1')
      .bind(id)
      .first<{ n: number }>();
    expect(row?.n).toBe(0);
  });

  it('fourth open invite gets 409', async () => {
    const u = await makeUser(['drep']);
    const user = { id: u.userId, roles: ['drep'] };
    for (let i = 0; i < 3; i++) {
      expect((await handleCreateDraftInvite({ db: db(), user, now: NOW })).status).toBe(200);
    }
    const res = await handleCreateDraftInvite({ db: db(), user, now: NOW });
    expect(res).toEqual({ status: 409, json: { error: 'limit reached' } });
  });
});

describe('handleWithdrawDraftInvite and handleRevokeDraftInvite', () => {
  it('inviter withdraws an own pending invite', async () => {
    const u = await makeUser();
    const inviteId = await open(u.userId);
    const res = await handleWithdrawDraftInvite({ db: db(), user: { id: u.userId, roles: ['member'] }, inviteId });
    expect(res).toEqual({ status: 200, json: { ok: true } });
  });

  it('member session of the inviter account can revoke', async () => {
    const u = await makeUser();
    const inviteId = await openActive(u.userId);
    const res = await handleRevokeDraftInvite({ db: db(), user: { id: u.userId, roles: ['member'] }, inviteId, now: NOW });
    expect(res.status).toBe(200);
    expect((await inviteRow(inviteId))?.status).toBe('revoked');
  });

  it('revoke takes draft-author off the invitee sessions once no invite backs it', async () => {
    const u = await makeUser();
    const inviteId = await open(u.userId);
    const invitee = await makeUser([]);
    const r = await redeemDraftInvite(db(), {
      inviteId,
      inviteeUserId: invitee.userId,
      inviteeStakeAddr: invitee.stakeAddr,
      displayName: 'Invitee',
      now: NOW,
    });
    if (!r.ok) throw new Error(r.reason);
    const kv = env.SESSIONS as KVNamespace;
    const authorOnly = await createSession(kv, { id: invitee.userId, roles: ['draft-author'] }, { now: NOW });
    const withMod = await createSession(kv, { id: invitee.userId, roles: ['draft-author', 'moderator'] }, { now: NOW });
    const res = await handleRevokeDraftInvite({ db: db(), user: { id: u.userId, roles: ['drep'] }, inviteId, now: NOW, sessions: kv });
    expect(res.status).toBe(200);
    expect((await getSession(kv, authorOnly, { now: NOW }))?.roles).toEqual(['member']);
    expect((await getSession(kv, withMod, { now: NOW }))?.roles).toEqual(['moderator']);
  });

  it('revoke keeps draft-author while another invite of the invitee still backs it', async () => {
    const u = await makeUser();
    const first = await open(u.userId);
    const second = await open(u.userId);
    const invitee = await makeUser([]);
    for (const [inviteId, n] of [[first, 1], [second, 2]] as const) {
      const r = await redeemDraftInvite(db(), {
        inviteId,
        inviteeUserId: invitee.userId,
        inviteeStakeAddr: `${invitee.stakeAddr}-${n}`,
        displayName: 'Invitee',
        now: NOW,
      });
      if (!r.ok) throw new Error(r.reason);
    }
    const kv = env.SESSIONS as KVNamespace;
    const token = await createSession(kv, { id: invitee.userId, roles: ['draft-author'] }, { now: NOW });
    await handleRevokeDraftInvite({ db: db(), user: { id: u.userId, roles: ['drep'] }, inviteId: first, now: NOW, sessions: kv });
    expect((await getSession(kv, token, { now: NOW }))?.roles).toEqual(['draft-author']);
  });

  it('moderator can revoke a foreign invite', async () => {
    const u = await makeUser();
    const mod = await makeUser();
    const inviteId = await openActive(u.userId);
    const res = await handleRevokeDraftInvite({ db: db(), user: { id: mod.userId, roles: ['moderator'] }, inviteId, now: NOW });
    expect(res.status).toBe(200);
    expect((await inviteRow(inviteId))?.status).toBe('revoked');
  });

  it('stranger gets 404 on withdraw and revoke', async () => {
    const u = await makeUser();
    const stranger = await makeUser();
    const inviteId = await open(u.userId);
    const user = { id: stranger.userId, roles: ['drep'] };
    expect((await handleWithdrawDraftInvite({ db: db(), user, inviteId })).status).toBe(404);
    const active = await openActive(u.userId);
    expect((await handleRevokeDraftInvite({ db: db(), user, inviteId: active, now: NOW })).status).toBe(404);
    expect((await handleRevokeDraftInvite({ db: db(), user, inviteId: 'nope', now: NOW })).status).toBe(404);
    expect((await inviteRow(inviteId))?.status).toBe('pending');
    expect((await inviteRow(active))?.status).toBe('active');
  });
});

describe('draft invites on the home page', () => {
  it('member session lists own invites', async () => {
    const u = await makeUser();
    const pendingId = await open(u.userId);
    const activeId = await openActive(u.userId);
    const stranger = await makeUser();
    await open(stranger.userId);
    const views = await loadInviterInviteViews(db(), u.userId, NOW);
    expect(views.map((v) => v.id).sort()).toEqual([pendingId, activeId].sort());
    expect(views.find((v) => v.id === pendingId)?.status).toBe('pending');
    expect(views.find((v) => v.id === activeId)?.draftHref).toBeNull();
  });

  it('revoke an active invite before the draft exists', async () => {
    const u = await makeUser();
    const inviteId = await openActive(u.userId);
    const row = await db().prepare('SELECT invitee_user_id FROM draft_invites WHERE id = ?1').bind(inviteId).first<{ invitee_user_id: string }>();
    const invitee = row!.invitee_user_id;
    expect((await loadNewcomerInviteCard(db(), invitee, NOW))?.href).toBe('/c/proposal-drafts/');
    const res = await handleRevokeDraftInvite({ db: db(), user: { id: u.userId, roles: ['member'] }, inviteId, now: NOW });
    expect(res.status).toBe(200);
    expect(await getValidActiveInvite(db(), invitee, NOW)).toBeNull();
    expect(await hasDraftAuthorInvite(db(), invitee, NOW)).toBe(false);
    expect(await loadNewcomerInviteCard(db(), invitee, NOW)).toBeNull();
    const views = await loadInviterInviteViews(db(), u.userId, NOW);
    expect(views.find((v) => v.id === inviteId)?.status).toBe('revoked');
  });

  it('lists more than 100 used invites with their draft links', async () => {
    const u = await makeUser();
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 105; i++) {
      const inviteId = `inv-many-${u.userId}-${i}`;
      const topicId = `topic-many-${u.userId}-${i}`;
      stmts.push(
        db()
          .prepare(
            `INSERT INTO topics (id, category_slug, author_id, title, slug, last_post_at, created_at, draft_invite_id)
             VALUES (?1, 'proposal-drafts', 'someone', 'Draft', ?2, ?3, ?3, ?4)`,
          )
          .bind(topicId, `draft-many-${u.userId}-${i}`, NOW, inviteId),
        db()
          .prepare(
            `INSERT INTO draft_invites
               (id, inviter_user_id, inviter_role, invite_code_hash, status, topic_id, created_at, expires_at, used_at)
             VALUES (?1, ?2, 'drep', ?3, 'used', ?4, ?5, ?5, ?5)`,
          )
          .bind(inviteId, u.userId, `hash-many-${u.userId}-${i}`, topicId, NOW - 100 + i),
      );
    }
    await db().batch(stmts);
    const views = await loadInviterInviteViews(db(), u.userId, NOW);
    expect(views).toHaveLength(105);
    expect(views.find((v) => v.id === `inv-many-${u.userId}-7`)?.draftHref).toBe(`/t/draft-many-${u.userId}-7/`);
  });

  it('newcomer card ignores a used invite whose draft was deleted', async () => {
    const u = await makeUser();
    const inviteId = await openActive(u.userId);
    const row = await db().prepare('SELECT invitee_user_id FROM draft_invites WHERE id = ?1').bind(inviteId).first<{ invitee_user_id: string }>();
    const invitee = row!.invitee_user_id;
    const topicId = `topic-deleted-${inviteId}`;
    await db().batch([
      db()
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, title, slug, deleted, last_post_at, created_at, draft_invite_id)
           VALUES (?1, 'proposal-drafts', ?2, 'Gone', ?3, 1, ?4, ?4, ?5)`,
        )
        .bind(topicId, invitee, `deleted-draft-${inviteId}`, NOW, inviteId),
      db()
        .prepare(`UPDATE draft_invites SET status = 'used', topic_id = ?1, used_at = ?2 WHERE id = ?3`)
        .bind(topicId, NOW, inviteId),
    ]);
    expect(await loadNewcomerInviteCard(db(), invitee, NOW)).toBeNull();
  });
});
