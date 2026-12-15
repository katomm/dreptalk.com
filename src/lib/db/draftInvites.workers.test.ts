// Draft invites D1 access tests, runs in real workerd via @cloudflare/vitest-plugin.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import {
  DRAFT_INVITE_DRAFT_TTL_SEC,
  createDraftInvite,
  lookupDraftInviteByCode,
  redeemDraftInvite,
  getValidActiveInvite,
  hasDraftAuthorInvite,
  getDraftInviteById,
  markUsedStmt,
  listInvitesForInviter,
  withdrawDraftInvite,
  revokeDraftInvite,
  sweepStmt,
} from './draftInvites.js';
import { upsertUserFromAuth } from './users.js';

const db = () => env.DB as D1Database;
const NOW = 1_700_000_000;

let seq = 0;
function nextId(): string {
  seq += 1;
  return `${NOW}-${seq}`;
}

async function makeUser(prefix: string, displayName?: string): Promise<{ userId: string; stakeAddr: string }> {
  const stakeAddr = `stake_test1-${prefix}-${nextId()}`;
  const user = await upsertUserFromAuth(db(), { stakeAddr, roles: [], now: NOW });
  if (displayName) {
    await db().prepare('UPDATE users SET display_name = ?1 WHERE id = ?2').bind(displayName, user.id).run();
  }
  return { userId: user.id, stakeAddr };
}

async function makeInviter() {
  const u = await makeUser('inviter');
  return { ...u, create: (now = NOW) =>
    createDraftInvite(db(), { inviterUserId: u.userId, inviterRole: 'drep', inviterStakeAddr: u.stakeAddr, now }) };
}

async function setExpiry(id: string, expiresAt: number, status?: string) {
  await db()
    .prepare('UPDATE draft_invites SET expires_at = ?1, status = COALESCE(?2, status) WHERE id = ?3')
    .bind(expiresAt, status ?? null, id)
    .run();
}

async function rowOf(id: string) {
  return db()
    .prepare('SELECT * FROM draft_invites WHERE id = ?1')
    .bind(id)
    .first<Record<string, string | number | null>>();
}

describe('createDraftInvite', () => {
  it('stores only the hash and returns a 7 day expiry', async () => {
    const inviter = await makeInviter();
    const res = await inviter.create();
    expect(res).not.toBeNull();
    expect(res!.expiresAt).toBe(NOW + 604800);
    const row = await rowOf(res!.inviteId);
    expect(row!.status).toBe('pending');
    expect(Object.values(row!)).not.toContain(res!.inviteCode);
    expect(row!.invite_code_hash).not.toBe(res!.inviteCode);
    expect(await lookupDraftInviteByCode(db(), res!.inviteCode, { now: NOW })).toMatchObject({
      inviteId: res!.inviteId,
      inviterUserId: inviter.userId,
      inviterRole: 'drep',
      inviterStakeAddr: inviter.stakeAddr,
    });
  });

  it('quota of 3 counts only unexpired pending and active', async () => {
    const inviter = await makeInviter();
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await inviter.create());
    expect(made.every((m) => m !== null)).toBe(true);
    expect(await inviter.create()).toBeNull();
    await setExpiry(made[0]!.inviteId, NOW - 1);
    const fourth = await inviter.create();
    expect(fourth).not.toBeNull();
    // A used row does not count.
    await setExpiry(made[1]!.inviteId, NOW + 1000, 'used');
    expect(await inviter.create()).not.toBeNull();
  });

  it('concurrent creates never exceed the quota', async () => {
    const inviter = await makeInviter();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => inviter.create()));
    expect(results.filter((r) => r !== null)).toHaveLength(3);
  });

  it('sweep never touches used or revoked rows', async () => {
    const inviter = await makeInviter();
    const a = (await inviter.create())!;
    const b = (await inviter.create())!;
    const c = (await inviter.create())!;
    await setExpiry(a.inviteId, NOW - 10, 'used');
    await setExpiry(b.inviteId, NOW - 10, 'revoked');
    await setExpiry(c.inviteId, NOW - 10);
    await inviter.create();
    expect(await rowOf(a.inviteId)).not.toBeNull();
    expect(await rowOf(b.inviteId)).not.toBeNull();
    expect(await rowOf(c.inviteId)).toBeNull();
  });
});

describe('redeemDraftInvite', () => {
  async function pending() {
    const inviter = await makeInviter();
    const invite = (await inviter.create())!;
    return { inviter, invite };
  }

  it('sets invitee, status active and a 30 day deadline', async () => {
    const { invite } = await pending();
    const newcomer = await makeUser('new');
    const res = await redeemDraftInvite(db(), {
      inviteId: invite.inviteId,
      inviteeUserId: newcomer.userId,
      inviteeStakeAddr: newcomer.stakeAddr,
      displayName: 'Newcomer',
      now: NOW,
    });
    expect(res).toEqual({ ok: true });
    const row = await rowOf(invite.inviteId);
    expect(row).toMatchObject({
      status: 'active',
      invitee_user_id: newcomer.userId,
      invitee_stake_addr: newcomer.stakeAddr,
      redeemed_at: NOW,
      expires_at: NOW + DRAFT_INVITE_DRAFT_TTL_SEC,
    });
    expect(await getValidActiveInvite(db(), newcomer.userId, NOW)).toMatchObject({ id: invite.inviteId });
    expect(await hasDraftAuthorInvite(db(), newcomer.userId, NOW)).toBe(true);
    expect(await lookupDraftInviteByCode(db(), invite.inviteCode, { now: NOW })).toBeNull();
  });

  it('fills an empty display name only', async () => {
    const { invite } = await pending();
    const fresh = await makeUser('fresh');
    await redeemDraftInvite(db(), {
      inviteId: invite.inviteId, inviteeUserId: fresh.userId, inviteeStakeAddr: fresh.stakeAddr,
      displayName: 'Fresh Name', now: NOW,
    });
    const name = (id: string) =>
      db().prepare('SELECT display_name FROM users WHERE id = ?1').bind(id).first<{ display_name: string | null }>();
    expect((await name(fresh.userId))!.display_name).toBe('Fresh Name');

    const { invite: second } = await pending();
    const named = await makeUser('named', 'Existing');
    await redeemDraftInvite(db(), {
      inviteId: second.inviteId, inviteeUserId: named.userId, inviteeStakeAddr: named.stakeAddr,
      displayName: 'Other', now: NOW,
    });
    expect((await name(named.userId))!.display_name).toBe('Existing');

    // A failed redeem (expired invite) writes no name.
    const { invite: third } = await pending();
    await setExpiry(third.inviteId, NOW - 1);
    const loser = await makeUser('loser');
    const res = await redeemDraftInvite(db(), {
      inviteId: third.inviteId, inviteeUserId: loser.userId, inviteeStakeAddr: loser.stakeAddr,
      displayName: 'Nope', now: NOW,
    });
    expect(res).toEqual({ ok: false, reason: 'unavailable' });
    expect((await name(loser.userId))!.display_name ?? '').toBe('');
  });

  it('refuses the inviter by user id and by stake address', async () => {
    const { inviter, invite } = await pending();
    const byId = await redeemDraftInvite(db(), {
      inviteId: invite.inviteId, inviteeUserId: inviter.userId, inviteeStakeAddr: 'stake_test1-other',
      displayName: 'x', now: NOW,
    });
    expect(byId).toEqual({ ok: false, reason: 'self' });
    const byAddr = await redeemDraftInvite(db(), {
      inviteId: invite.inviteId, inviteeUserId: 'someone-else', inviteeStakeAddr: inviter.stakeAddr,
      displayName: 'x', now: NOW,
    });
    expect(byAddr).toEqual({ ok: false, reason: 'self' });
    expect((await rowOf(invite.inviteId))!.status).toBe('pending');
  });

  it('second unused invite for the same stake address is refused', async () => {
    const { invite: first } = await pending();
    const { invite: second } = await pending();
    const newcomer = await makeUser('twice');
    const args = (inviteId: string) => ({
      inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr, displayName: 'T', now: NOW,
    });
    expect(await redeemDraftInvite(db(), args(first.inviteId))).toEqual({ ok: true });
    expect(await redeemDraftInvite(db(), args(second.inviteId))).toEqual({ ok: false, reason: 'invite_unused' });
    expect((await rowOf(second.inviteId))!.status).toBe('pending');
  });

  it('concurrent redeems for one stake address leave the loser pending', async () => {
    const { invite: first } = await pending();
    const { invite: second } = await pending();
    const newcomer = await makeUser('race');
    const args = (inviteId: string) => ({
      inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr, displayName: 'R', now: NOW,
    });
    const results = await Promise.all([
      redeemDraftInvite(db(), args(first.inviteId)),
      redeemDraftInvite(db(), args(second.inviteId)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const statuses = [(await rowOf(first.inviteId))!.status, (await rowOf(second.inviteId))!.status].sort();
    expect(statuses).toEqual(['active', 'pending']);
  });

  it('active invite past expires_at is invalid without sweep', async () => {
    const { invite } = await pending();
    const newcomer = await makeUser('late');
    await redeemDraftInvite(db(), {
      inviteId: invite.inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr,
      displayName: 'L', now: NOW,
    });
    await setExpiry(invite.inviteId, NOW);
    expect(await getValidActiveInvite(db(), newcomer.userId, NOW)).toBeNull();
    expect(await hasDraftAuthorInvite(db(), newcomer.userId, NOW)).toBe(false);
    // The expired active row does not count toward the inviter quota either.
    const inviterId = (await rowOf(invite.inviteId))!.inviter_user_id as string;
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(await createDraftInvite(db(), {
        inviterUserId: inviterId, inviterRole: 'drep', inviterStakeAddr: null, now: NOW,
      }));
    }
    expect(results.every((r) => r !== null)).toBe(true);
  });

  it('expired active row does not block a fresh redeem', async () => {
    const { invite: old } = await pending();
    const newcomer = await makeUser('again');
    await redeemDraftInvite(db(), {
      inviteId: old.inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr,
      displayName: 'A', now: NOW,
    });
    await setExpiry(old.inviteId, NOW);
    const { invite: fresh } = await pending();
    const res = await redeemDraftInvite(db(), {
      inviteId: fresh.inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr,
      displayName: 'A', now: NOW,
    });
    expect(res).toEqual({ ok: true });
  });
});

describe('markUsedStmt', () => {
  async function activeInvite() {
    const inviter = await makeInviter();
    const invite = (await inviter.create())!;
    const newcomer = await makeUser('author');
    await redeemDraftInvite(db(), {
      inviteId: invite.inviteId, inviteeUserId: newcomer.userId, inviteeStakeAddr: newcomer.stakeAddr,
      displayName: 'Au', now: NOW,
    });
    return { inviter, invite, newcomer };
  }
  const changes = async (inviteId: string, userId: string, now = NOW + 5) =>
    (await markUsedStmt(db(), { inviteId, userId, topicId: 'topic-1', now }).run()).meta.changes;

  it('changes 0 rows for a revoked, expired or foreign invite and 1 for a valid one', async () => {
    const a = await activeInvite();
    await revokeDraftInvite(db(), { inviteId: a.invite.inviteId, actorUserId: a.inviter.userId, isModerator: false, now: NOW });
    expect(await changes(a.invite.inviteId, a.newcomer.userId)).toBe(0);

    const b = await activeInvite();
    expect(await changes(b.invite.inviteId, b.newcomer.userId, NOW + DRAFT_INVITE_DRAFT_TTL_SEC)).toBe(0);

    const c = await activeInvite();
    expect(await changes(c.invite.inviteId, 'not-the-invitee')).toBe(0);

    const d = await activeInvite();
    expect(await changes(d.invite.inviteId, d.newcomer.userId)).toBe(1);
    expect(await getDraftInviteById(db(), d.invite.inviteId)).toMatchObject({ id: d.invite.inviteId, status: 'used', topic_id: 'topic-1', used_at: NOW + 5 });
    expect(await hasDraftAuthorInvite(db(), d.newcomer.userId, NOW + DRAFT_INVITE_DRAFT_TTL_SEC * 2)).toBe(true);
  });
});

describe('listInvitesForInviter, withdraw and revoke', () => {
  it('lists newest first and hides expired pending and active rows', async () => {
    const inviter = await makeInviter();
    const a = (await inviter.create(NOW))!;
    const b = (await inviter.create(NOW + 10))!;
    const c = (await inviter.create(NOW + 20))!;
    await setExpiry(a.inviteId, NOW - 1000, 'used');
    await setExpiry(c.inviteId, NOW + 15);
    const list = await listInvitesForInviter(db(), inviter.userId, NOW + 30);
    expect(list.map((r) => r.id)).toEqual([b.inviteId, a.inviteId]);
  });

  it('revoke by inviter and moderator, not by others', async () => {
    const inviter = await makeInviter();
    const mk = async () => {
      const invite = (await inviter.create())!;
      const n = await makeUser('rv');
      await redeemDraftInvite(db(), {
        inviteId: invite.inviteId, inviteeUserId: n.userId, inviteeStakeAddr: n.stakeAddr, displayName: 'N', now: NOW,
      });
      return invite.inviteId;
    };
    const one = await mk();
    expect(await revokeDraftInvite(db(), { inviteId: one, actorUserId: 'stranger', isModerator: false, now: NOW })).toBe(false);
    expect(await revokeDraftInvite(db(), { inviteId: one, actorUserId: inviter.userId, isModerator: false, now: NOW + 1 })).toBe(true);
    expect((await rowOf(one))).toMatchObject({ status: 'revoked', revoked_at: NOW + 1 });
    const two = await mk();
    expect(await revokeDraftInvite(db(), { inviteId: two, actorUserId: 'mod', isModerator: true, now: NOW })).toBe(true);
    // A pending invite is not revoked.
    const pend = (await inviter.create())!;
    expect(await revokeDraftInvite(db(), { inviteId: pend.inviteId, actorUserId: inviter.userId, isModerator: true, now: NOW })).toBe(false);
  });

  it('withdraw only pending', async () => {
    const inviter = await makeInviter();
    const pend = (await inviter.create())!;
    const act = (await inviter.create())!;
    await setExpiry(act.inviteId, NOW + 100, 'active');
    expect(await withdrawDraftInvite(db(), { inviteId: act.inviteId, inviterUserId: inviter.userId })).toBe(false);
    expect(await withdrawDraftInvite(db(), { inviteId: pend.inviteId, inviterUserId: 'stranger' })).toBe(false);
    expect(await withdrawDraftInvite(db(), { inviteId: pend.inviteId, inviterUserId: inviter.userId })).toBe(true);
    expect(await rowOf(pend.inviteId)).toBeNull();
  });

  it('sweepStmt deletes only expired pending and active rows', async () => {
    const inviter = await makeInviter();
    const a = (await inviter.create())!;
    await setExpiry(a.inviteId, NOW - 1);
    await sweepStmt(db(), NOW).run();
    expect(await rowOf(a.inviteId)).toBeNull();
  });
});
