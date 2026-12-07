// Wording for draft invite attribution ("Invited by DRep Alice").
import { getInviteForTopic, type InviterRole } from '../db/draftInvites.js';
import { authorProfileHref, loadAuthorIdentity } from './author.js';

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

/** The badge for a draft opened under an invite, or null for a normal draft. */
export async function loadDraftInviteBadge(db: D1Database, topicId: string): Promise<DraftInviteBadge | null> {
  const invite = await getInviteForTopic(db, topicId);
  if (!invite) return null;
  const inviter = await loadAuthorIdentity(db, invite.inviter_user_id);
  const revoked = invite.status === 'revoked';
  let href: string | null = null;
  if (invite.inviter_role === 'drep') href = authorProfileHref({ ...inviter, poolId: null });
  else if (invite.inviter_role === 'spo') href = authorProfileHref({ ...inviter, drepId: null });
  return {
    text: draftInviteBadgeText(invite.inviter_role, inviter.displayName, revoked),
    href,
    inviteId: invite.id,
    inviterUserId: invite.inviter_user_id,
    revoked,
    canWithdraw: invite.status === 'active' || invite.status === 'used',
  };
}
