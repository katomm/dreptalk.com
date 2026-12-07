/// <reference types="@cloudflare/workers-types" />
// Draft invite write authority. Consulted only for a session without a writer
// role and only when no co-proposer grant covers the write. Every call reads
// D1, so a revoked invite stops working at the next write. Opening a draft
// takes getValidActiveInvite from draftInvites.ts directly. Times are unix
// seconds, callers holding ms convert at the call.

import { getUsedInviteOf, type DraftInvite } from '../db/draftInvites.js';

/**
 * The invite the topic was opened under when it is this user's and still used
 * (not revoked), else null. That invite lets them reply in this one topic and
 * edit their own unstamped posts and its title.
 */
export async function inviteOfOwnTopic(
  db: D1Database,
  userId: string,
  topic: { draft_invite_id: string | null },
): Promise<DraftInvite | null> {
  if (!topic.draft_invite_id) return null;
  return getUsedInviteOf(db, topic.draft_invite_id, userId);
}

/**
 * The same rule as inviteOfOwnTopic over an invite row the caller already
 * loaded by the topic's draft_invite_id: the row when it is used and this
 * user's, else null.
 */
export function ownUsedInvite(invite: DraftInvite | null, userId: string): DraftInvite | null {
  return invite !== null && invite.status === 'used' && invite.invitee_user_id === userId ? invite : null;
}
