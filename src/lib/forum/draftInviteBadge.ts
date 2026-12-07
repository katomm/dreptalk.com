// Wording for draft invite attribution ("Invited by DRep Alice").
import type { DraftInvite, InviterRole } from '../db/draftInvites.js';
import { authorProfileHref, loadAuthorIdentity, type AuthorDescriptor } from './author.js';

const ROLE_WORDS: Record<InviterRole, string> = {
  drep: 'DRep',
  spo: 'SPO',
  cc: 'CC member',
  proposer: 'Proposer',
};

/** The word naming the role an inviter invited as. */
export function inviterRoleWord(role: InviterRole): string {
  return ROLE_WORDS[role];
}

/** "<role word> <name>", for example "DRep Alice". */
export function inviterLabel(role: InviterRole, displayName: string): string {
  return `${inviterRoleWord(role)} ${displayName}`;
}

/** The public attribution line, with the withdrawn suffix once the invite was revoked. */
export function draftInviteBadgeText(role: InviterRole, displayName: string, revoked: boolean): string {
  const base = `Invited by ${inviterLabel(role, displayName)}`;
  return revoked ? `${base}, invite withdrawn` : base;
}

export interface DraftInviteBadge {
  text: string;
  /** Profile link of the inviter, set only for DRep and SPO invites. */
  href: string | null;
  inviteId: string;
  inviterUserId: string;
  revoked: boolean;
  /** The invite is still active or used, so the inviter or a moderator may withdraw it. */
  canWithdraw: boolean;
}

/**
 * Profile link of an inviter for the role they invited as: the DRep profile for
 * a DRep, the pool profile for an SPO, none for a CC member or proposer.
 */
export function inviterProfileHref(role: InviterRole, identity: AuthorDescriptor): string | null {
  if (role === 'drep') return authorProfileHref({ ...identity, poolId: null });
  if (role === 'spo') return authorProfileHref({ ...identity, drepId: null });
  return null;
}

/**
 * The badge for a draft opened under `invite` (the row of the topic's
 * draft_invite_id, in any status), or null for a normal draft.
 */
export async function loadDraftInviteBadge(db: D1Database, invite: DraftInvite | null): Promise<DraftInviteBadge | null> {
  if (!invite) return null;
  const inviter = await loadAuthorIdentity(db, invite.inviter_user_id);
  const revoked = invite.status === 'revoked';
  return {
    text: draftInviteBadgeText(invite.inviter_role, inviter.displayName, revoked),
    href: inviterProfileHref(invite.inviter_role, inviter),
    inviteId: invite.id,
    inviterUserId: invite.inviter_user_id,
    revoked,
    canWithdraw: invite.status === 'active' || invite.status === 'used',
  };
}
