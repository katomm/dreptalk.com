/// <reference types="@cloudflare/workers-types" />
// What the Votes tab shows for vote replies: per row a reply button, a link to
// the team's reply or a "Proposer replied" marker, and once above the lists
// the counter for the team. The team is the action's proposer plus every
// co-proposer with an active grant for it, the same rule as the write path.
import { isActionProposer } from '../auth/actionProposer.js';
import { getActiveGrantIdForTopic } from '../db/proposerGrants.js';
import { getVoteReplyState } from '../db/voteReplies.js';
import { VOTE_REPLY_LIMIT, type VoteRefRole } from './voteReply.js';

export interface VoteRepliesView {
  /** The viewer is on the team: sees its own replies and the hidden note. */
  isTeam: boolean;
  /** The viewer may start a vote reply here: on the team and the topic is not locked. */
  canReply: boolean;
  /** Live vote replies in the topic, hidden ones included (they keep their slot). */
  used: number;
  byVote: Map<string, { postId: string; hidden: boolean }>;
}

export type VoteRowAction =
  | { kind: 'reply' }
  | { kind: 'view'; postId: string; hiddenNote: boolean }
  | { kind: 'marker'; postId: string }
  | null;

/**
 * The vote reply element of one Votes tab row. A reply that exists always
 * shows, also at the limit or after the vote stopped being replyable: the team
 * gets "View reply" (with the hidden note when community flags hid it), other
 * viewers a marker unless the reply is hidden. Without a reply the team gets
 * a button while slots are left and the vote can take a reply.
 */
export function voteRowAction(args: {
  canReply: boolean;
  isTeam: boolean;
  used: number;
  replied?: { postId: string; hidden: boolean };
  replyable: boolean;
}): VoteRowAction {
  const { canReply, isTeam, used, replied, replyable } = args;
  if (replied) {
    if (isTeam) return { kind: 'view', postId: replied.postId, hiddenNote: replied.hidden };
    return replied.hidden ? null : { kind: 'marker', postId: replied.postId };
  }
  if (canReply && replyable && used < VOTE_REPLY_LIMIT) return { kind: 'reply' };
  return null;
}

/** Opens the composer of the Discussion tab in vote reply mode. Carries no page. */
export function voteReplyHref(role: VoteRefRole, key: string): string {
  return `?tab=discussion&replyVote=${role}:${key}#reply`;
}

/**
 * Loads the view for the Votes tab. The slot state is read for every viewer,
 * since visitors see the markers. The team check runs for signed-in viewers
 * only, whose pages are never cached.
 */
export async function loadVoteRepliesView(
  db: D1Database,
  user: { id: string; roles: string[] } | null | undefined,
  action: { returnAddress: string | null },
  topic: { id: string; locked: boolean },
): Promise<VoteRepliesView> {
  const [state, isTeam] = await Promise.all([
    getVoteReplyState(db, topic.id),
    user
      ? isActionProposer(db, user, action).then(
          async (proposer) => proposer || (await getActiveGrantIdForTopic(db, user.id, topic.id)) !== null,
        )
      : Promise.resolve(false),
  ]);
  return { isTeam, canReply: isTeam && !topic.locked, used: state.used, byVote: state.byVote };
}
