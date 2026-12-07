import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createTopic } from '../db/forum.js';
import { createDraftInvite, redeemDraftInvite, markUsedStmt, revokeDraftInvite, type InviterRole } from '../db/draftInvites.js';
import { upsertUserFromAuth } from '../db/users.js';
import { loadDraftInviteBadge } from './draftInviteBadge.js';

const db = () => env.DB as D1Database;
const NOW_SEC = 1_752_000_000;
let seq = 0;

async function user(prefix: string, name: string) {
  seq++;
  const stakeAddr = `stake_test1-${prefix}-badge-${seq}`;
  const u = await upsertUserFromAuth(db(), { stakeAddr, roles: [], now: NOW_SEC });
  await db().prepare('UPDATE users SET display_name = ?1 WHERE id = ?2').bind(name, u.id).run();
  return { id: u.id, stakeAddr };
}

async function usedInvite(role: InviterRole, inviterPatch?: string) {
  const inviter = await user('inviter', 'Alice');
  if (inviterPatch) await db().prepare(inviterPatch).bind(inviter.id).run();
  const invitee = await user('invitee', 'Newcomer');
  const inv = (await createDraftInvite(db(), { inviterUserId: inviter.id, inviterRole: role, inviterStakeAddr: inviter.stakeAddr, now: NOW_SEC }))!;
  await redeemDraftInvite(db(), { inviteId: inv.inviteId, inviteeUserId: invitee.id, inviteeStakeAddr: invitee.stakeAddr, displayName: 'Newcomer', now: NOW_SEC });
  const { topic } = await createTopic(db(), {
    categorySlug: 'general', authorId: invitee.id, title: `Badge draft ${seq}`,
    bodyMd: 'x', bodyHtml: '<p>x</p>', source: 'user', now: NOW_SEC * 1000, rand: `bd${seq}`,
  });
  await markUsedStmt(db(), { inviteId: inv.inviteId, userId: invitee.id, topicId: topic.id, now: NOW_SEC }).run();
  return { inviter, inv, topicId: topic.id };
}

describe('loadDraftInviteBadge', () => {
  it('returns null for a normal draft', async () => {
    const u = await user('plain', 'Plain');
    const { topic } = await createTopic(db(), {
      categorySlug: 'general', authorId: u.id, title: 'Plain draft', bodyMd: 'x', bodyHtml: '<p>x</p>',
      source: 'user', now: NOW_SEC * 1000, rand: 'bdplain',
    });
    expect(await loadDraftInviteBadge(db(), topic.id)).toBeNull();
  });

  it('names the inviter, no href for a CC member', async () => {
    const { inv, inviter, topicId } = await usedInvite('cc');
    const badge = await loadDraftInviteBadge(db(), topicId);
    expect(badge).toEqual({
      text: 'Invited by CC member Alice', href: null, inviteId: inv.inviteId,
      inviterUserId: inviter.id, revoked: false, canWithdraw: true,
    });
  });

  it('links a DRep inviter, and a CC member who also holds a DRep id gets no link', async () => {
    const drep = await usedInvite('drep', "UPDATE users SET drep_id = 'drep1badgetest' WHERE id = ?1");
    const badge = await loadDraftInviteBadge(db(), drep.topicId);
    expect(badge?.text).toBe('Invited by DRep Alice');
    expect(badge?.href).toContain('drep1badgetest');
    const cc = await usedInvite('cc', "UPDATE users SET drep_id = 'drep1badgetest2' WHERE id = ?1");
    expect((await loadDraftInviteBadge(db(), cc.topicId))?.href).toBeNull();
  });

  it('shows the withdrawn form after a revoke and offers no withdraw', async () => {
    const { inv, inviter, topicId } = await usedInvite('proposer');
    await revokeDraftInvite(db(), { inviteId: inv.inviteId, actorUserId: inviter.id, isModerator: false, now: NOW_SEC + 1 });
    const badge = await loadDraftInviteBadge(db(), topicId);
    expect(badge?.text).toBe('Invited by Proposer Alice, invite withdrawn');
    expect(badge?.revoked).toBe(true);
    expect(badge?.canWithdraw).toBe(false);
  });
});
