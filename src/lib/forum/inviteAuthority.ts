/// <reference types="@cloudflare/workers-types" />
// Draft invite write authority. Consulted only for a session without a writer
// role and only when no co-proposer grant covers the write. Every call reads
// D1, so a revoked invite stops working at the next write. Times are unix
// seconds, callers holding ms convert at the call.

import { getValidActiveInvite, type DraftInvite } from '../db/draftInvites.js';

/** The user's valid active invite, which lets them open one Proposal Draft, or null. */
export async function mayOpenDraftByInvite(db: D1Database, userId: string, now: number): Promise<DraftInvite | null> {
  return getValidActiveInvite(db, userId, now);
}

/**
 * True when the topic was opened under an invite of this user that is still
 * used (not revoked). That invite lets them reply in this one topic and edit
 * their own unstamped posts and its title.
 */
export async function mayWriteInInviteTopic(
  db: D1Database,
  userId: string,
  topic: { draft_invite_id: string | null },
): Promise<boolean> {
  if (!topic.draft_invite_id) return false;
  const row = await db
    .prepare(`SELECT 1 FROM draft_invites WHERE id = ?1 AND invitee_user_id = ?2 AND status = 'used'`)
    .bind(topic.draft_invite_id, userId)
    .first();
  return row !== null;
}
