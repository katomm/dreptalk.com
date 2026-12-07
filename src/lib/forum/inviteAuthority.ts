/// <reference types="@cloudflare/workers-types" />
// Draft invite write authority. Consulted only for a session without a writer
// role and only when no co-proposer grant covers the write. Every call reads
// D1, so a revoked invite stops working at the next write. Times are unix
// seconds, callers holding ms convert at the call.

import { getUsedInviteOf, getValidActiveInvite, type DraftInvite } from '../db/draftInvites.js';

/** The user's valid active invite, which lets them open one Proposal Draft, or null. */
export async function mayOpenDraftByInvite(db: D1Database, userId: string, now: number): Promise<DraftInvite | null> {
  return getValidActiveInvite(db, userId, now);
}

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

/** True when inviteOfOwnTopic finds the invite, see there. */
export async function mayWriteInInviteTopic(
  db: D1Database,
  userId: string,
  topic: { draft_invite_id: string | null },
): Promise<boolean> {
  return (await inviteOfOwnTopic(db, userId, topic)) !== null;
}
