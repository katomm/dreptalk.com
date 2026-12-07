// Loaders for the draft invite blocks on /home: the inviter's list and the
// newcomer's card. Times are unix seconds.
import { getValidActiveInvite, listInvitesForInviter, type DraftInvite } from './draftInvites.js';

export interface DraftInviteView {
  id: string;
  status: DraftInvite['status'];
  expiresAt: number;
  redeemedAt: number | null;
  revokedAt: number | null;
  /** Path of the draft once the invitee opened it, else null. */
  draftHref: string | null;
}

export interface NewcomerInviteCard {
  /** Where the card leads: the composer's category or the opened draft. */
  href: string;
  linkLabel: string;
}

async function slugsByTopicId(db: D1Database, topicIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (topicIds.length === 0) return map;
  const marks = topicIds.map((_, i) => `?${i + 1}`).join(', ');
  const { results } = await db
    .prepare(`SELECT id, slug FROM topics WHERE id IN (${marks})`)
    .bind(...topicIds)
    .all<{ id: string; slug: string }>();
  for (const r of results ?? []) map.set(r.id, r.slug);
  return map;
}

/** The inviter's own invites with the draft links of used ones resolved in one query. */
export async function loadInviterInviteViews(db: D1Database, userId: string, nowSec: number): Promise<DraftInviteView[]> {
  const invites = await listInvitesForInviter(db, userId, nowSec);
  const slugs = await slugsByTopicId(
    db,
    invites.flatMap((i) => (i.topic_id ? [i.topic_id] : [])),
  );
  return invites.map((i) => ({
    id: i.id,
    status: i.status,
    expiresAt: i.expires_at,
    redeemedAt: i.redeemed_at,
    revokedAt: i.revoked_at,
    draftHref: i.topic_id && slugs.has(i.topic_id) ? `/t/${slugs.get(i.topic_id)}/` : null,
  }));
}

/**
 * The newcomer's card: a valid active invite leads to the drafts category, a
 * used one to the draft. Revoked only or nothing gives null.
 */
export async function loadNewcomerInviteCard(db: D1Database, userId: string, nowSec: number): Promise<NewcomerInviteCard | null> {
  const used = await db
    .prepare(
      `SELECT t.slug AS slug FROM draft_invites d JOIN topics t ON t.id = d.topic_id
        WHERE d.invitee_user_id = ?1 AND d.status = 'used' ORDER BY d.used_at DESC LIMIT 1`,
    )
    .bind(userId)
    .first<{ slug: string }>();
  if (used) return { href: `/t/${used.slug}/`, linkLabel: 'Open your draft' };
  const active = await getValidActiveInvite(db, userId, nowSec);
  if (active) return { href: '/c/proposal-drafts/', linkLabel: 'Open your proposal draft' };
  return null;
}
