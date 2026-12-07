/// <reference types="@cloudflare/workers-types" />
// Testable handlers for draft invite management: create a link, withdraw an
// own invite, revoke one (the inviter, or a moderator for any invite). The
// Astro routes in src/pages/api/auth/draft-invite/{invite,withdraw,revoke}.ts
// are thin wrappers (same-origin, rate limit, env wiring) over these.
//
// Creating needs a writer role in the session, the writer gate already ran at
// sign-in, and for a sole DRep role a registration that is still active, as
// for posting. Withdraw and revoke need no writer role: a member session of the
// inviter account may still pull its own invite back. Ownership is enforced by
// the WHERE clauses in draftInvites.ts, a false there is reported as 404 so
// the endpoint does not reveal which ids exist.
import { getUserById } from '../db/users.js';
import { createDraftInvite, revokeDraftInvite, withdrawDraftInvite, type InviterRole } from '../db/draftInvites.js';
import { isModerator, isWriter, ROLE_PRIORITY } from './roles.js';
import { drepActiveGate } from './drepActiveGate.js';
import type { HandlerResult } from './coProposerManage.js';

/** The subset of locals.user the handlers need. */
export interface DraftInviteUser {
  id: string;
  roles: string[];
}

const INVITER_ROLES: readonly InviterRole[] = ['drep', 'spo', 'cc', 'proposer'];

/** The highest writer role of a session by ROLE_PRIORITY, or null without one. */
export function pickInviterRole(roles: readonly string[]): InviterRole | null {
  for (const role of ROLE_PRIORITY) {
    if ((INVITER_ROLES as readonly string[]).includes(role) && roles.includes(role)) return role as InviterRole;
  }
  return null;
}

export async function handleCreateDraftInvite(input: {
  db: D1Database;
  user: DraftInviteUser;
  now?: number;
}): Promise<HandlerResult> {
  try {
    const { db, user, now } = input;
    const inviterRole = isWriter(user.roles) ? pickInviterRole(user.roles) : null;
    if (!inviterRole) return { status: 403, json: { error: 'forbidden' } };
    const gate = await drepActiveGate(db, user);
    if (gate) return gate;

    const row = await getUserById(db, user.id);
    const invite = await createDraftInvite(db, {
      inviterUserId: user.id,
      inviterRole,
      inviterStakeAddr: row?.stake_addr ?? null,
      now,
    });
    if (!invite) return { status: 409, json: { error: 'limit reached' } };
    return {
      status: 200,
      json: { inviteUrl: `/draft-invite/redeem?code=${invite.inviteCode}`, expiresAt: invite.expiresAt },
    };
  } catch {
    return { status: 500, json: { error: 'internal error' } };
  }
}

export async function handleWithdrawDraftInvite(input: {
  db: D1Database;
  user: DraftInviteUser;
  inviteId: string;
  now?: number;
}): Promise<HandlerResult> {
  try {
    const { db, user, inviteId, now } = input;
    const ok = await withdrawDraftInvite(db, { inviteId, inviterUserId: user.id, now });
    if (!ok) return { status: 404, json: { error: 'not found' } };
    return { status: 200, json: { ok: true } };
  } catch {
    return { status: 500, json: { error: 'internal error' } };
  }
}

export async function handleRevokeDraftInvite(input: {
  db: D1Database;
  user: DraftInviteUser;
  inviteId: string;
  now?: number;
}): Promise<HandlerResult> {
  try {
    const { db, user, inviteId, now } = input;
    const ok = await revokeDraftInvite(db, {
      inviteId,
      actorUserId: user.id,
      isModerator: isModerator(user.roles),
      now,
    });
    if (!ok) return { status: 404, json: { error: 'not found' } };
    return { status: 200, json: { ok: true } };
  } catch {
    return { status: 500, json: { error: 'internal error' } };
  }
}
