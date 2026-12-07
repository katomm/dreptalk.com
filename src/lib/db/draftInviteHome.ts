// Loaders for the draft invite blocks on /home: the inviter's list and the
// newcomer's card. Times are unix seconds.
import { getUsedInviteDraftSlug, getValidActiveInvite, listInvitesForInviter, type DraftInvite } from './draftInvites.js';

export interface DraftInviteView {
  id: string;
  status: DraftInvite['status'];
  expiresAt: number;
  redeemedAt: number | null;
  revokedAt: number | null;
  usedAt: number | null;
  /** Path of the draft once the invitee opened it, else null. */
  draftHref: string | null;
  /** Title of the opened draft, else null. */
  draftTitle: string | null;
  /** The name the invitee gave when redeeming, else null. */
  inviteeName: string | null;
}

export interface NewcomerInviteCard {
  /** Where the card leads: the composer's category or the opened draft. */
  href: string;
  linkLabel: string;
}

/** The inviter's own invites with the draft links of used ones, in one query. */
export async function loadInviterInviteViews(db: D1Database, userId: string, nowSec: number): Promise<DraftInviteView[]> {
  const invites = await listInvitesForInviter(db, userId, nowSec);
  return invites.map((i) => ({
    id: i.id,
    status: i.status,
    expiresAt: i.expires_at,
    redeemedAt: i.redeemed_at,
    revokedAt: i.revoked_at,
    usedAt: i.used_at,
    draftHref: i.topic_slug ? `/t/${i.topic_slug}/` : null,
    draftTitle: i.topic_title,
    inviteeName: i.invitee_name,
  }));
}

/**
 * The newcomer's card: a valid active invite leads to the drafts category, a
 * used one to the draft. Revoked only or nothing gives null.
 */
export async function loadNewcomerInviteCard(db: D1Database, userId: string, nowSec: number): Promise<NewcomerInviteCard | null> {
  const usedSlug = await getUsedInviteDraftSlug(db, userId);
  if (usedSlug) return { href: `/t/${usedSlug}/`, linkLabel: 'Open your draft' };
  const active = await getValidActiveInvite(db, userId, nowSec);
  if (active) return { href: '/c/proposal-drafts/', linkLabel: 'Open your proposal draft' };
  return null;
}
