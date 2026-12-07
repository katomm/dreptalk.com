/// <reference types="@cloudflare/workers-types" />
// The reference card at the top of a vote reply: who voted, how they vote now,
// a short excerpt of the rationale and where to read it. Built from live vote
// data and compared against the vote option and anchor hash stored with the
// reply, so a later re-vote or a new rationale shows up on the card.
import type { Post } from '../db/forum.js';
import type { GovernanceAction } from '../db/governance.js';
import { getDrepsByIds } from '../db/dreps.js';
import { getPoolsByIds } from '../db/pools.js';
import { getCommitteeTimeline } from '../db/committee.js';
import { getAllCcMemberNames } from '../db/ccMemberName.js';
import { getLiveVoteRationalePostIds } from '../db/voteRationalePost.js';
import { buildCcNameIndex } from '../governance/ccNames.js';
import { voteChangedSince } from '../governance/view.js';
import {
  findVoterUser,
  getVoteReplyTargets,
  voteRefKey,
  type VoteReplyTarget,
} from '../governance/voteReplyTarget.js';
import { excerptFromHtml, truncateId } from './view.js';
import { threadPageUrl } from './paging.js';

type VoteRefOnPost = NonNullable<Post['voteRef']>;

export interface VoteReplyCardView {
  name: string;
  /** The vote the badge shows: the live one, or the stored one when the vote is gone. */
  vote: string;
  excerpt: string | null;
  readHref: string | null;
  /** The voter's own live cross-post in this thread, if any. */
  crossPostHref: string | null;
  /** The current vote when it differs from the vote replied to. */
  voteChangedTo: string | null;
  /** The rationale anchor hash differs from the one replied to. */
  rationaleUpdated: boolean;
  /** The vote can no longer be found on the action. */
  missing: boolean;
}

export function voteReplyCardView(
  ref: VoteRefOnPost,
  target: VoteReplyTarget | undefined,
  crossPostHref: string | null,
  fallbackName: string,
): VoteReplyCardView {
  if (!target) {
    return {
      name: fallbackName,
      vote: ref.vote,
      excerpt: null,
      readHref: null,
      crossPostHref,
      voteChangedTo: null,
      rationaleUpdated: false,
      missing: true,
    };
  }
  // Both stale checks run on their own: a re-vote can change the option, the
  // anchor, or both at once.
  const storedHash = ref.hash?.toLowerCase() ?? null;
  const liveHash = target.metaHash?.toLowerCase() ?? null;
  return {
    name: target.displayName,
    vote: target.vote,
    excerpt: target.bodyHtml ? excerptFromHtml(target.bodyHtml) : null,
    readHref: target.readHref,
    crossPostHref,
    voteChangedTo: voteChangedSince(ref.vote, target.vote) ? target.vote : null,
    rationaleUpdated: storedHash !== liveHash,
    missing: false,
  };
}

// The name a reply shows when its vote is gone: the DRep, pool or committee
// member name, the shortened key when none is known.
async function fallbackNames(db: D1Database, refs: VoteRefOnPost[]): Promise<Map<string, string>> {
  const drepIds = refs.filter((r) => r.role === 'drep').map((r) => r.key);
  const poolIds = refs.filter((r) => r.role === 'spo').map((r) => r.key);
  const hasCc = refs.some((r) => r.role === 'cc');
  const [dreps, pools, ccNames] = await Promise.all([
    drepIds.length > 0 ? getDrepsByIds(db, drepIds) : Promise.resolve(null),
    poolIds.length > 0 ? getPoolsByIds(db, poolIds) : Promise.resolve(null),
    hasCc
      ? Promise.all([getCommitteeTimeline(db), getAllCcMemberNames(db)]).then(([t, rows]) => buildCcNameIndex(rows, t.hotToCold))
      : Promise.resolve(null),
  ]);
  const out = new Map<string, string>();
  for (const r of refs) {
    let name: string | null | undefined = null;
    if (r.role === 'drep') name = dreps?.get(r.key)?.name;
    else if (r.role === 'spo') {
      const pool = pools?.get(r.key);
      name = pool?.name ?? pool?.ticker;
    } else name = ccNames?.byCold(r.key);
    out.set(voteRefKey(r), name || truncateId(r.key));
  }
  return out;
}

/**
 * Cards for the vote replies among these posts, keyed by post id. Reads
 * nothing when none of the posts is a vote reply.
 */
export async function loadVoteReplyCards(
  db: D1Database,
  ga: GovernanceAction,
  topic: { id: string; slug: string },
  posts: Post[],
): Promise<Map<string, VoteReplyCardView>> {
  const replies = posts.filter((p): p is Post & { voteRef: VoteRefOnPost } => p.voteRef !== null);
  if (replies.length === 0) return new Map();
  const refs = replies.map((p) => p.voteRef);

  const targetsP = getVoteReplyTargets(db, ga, topic.slug, refs);
  const [targets, names, crossPosts] = await Promise.all([
    targetsP,
    targetsP.then((t) => {
      const gone = refs.filter((r) => !t.has(voteRefKey(r)));
      return gone.length > 0 ? fallbackNames(db, gone) : new Map<string, string>();
    }),
    // The voter's account, then that account's live cross-post in this topic.
    Promise.all(refs.map((r) => findVoterUser(db, r.role, r.key))).then(async (users) => {
      const userByRef = new Map<string, string>();
      refs.forEach((r, i) => {
        const u = users[i];
        if (u) userByRef.set(voteRefKey(r), u.id);
      });
      const postByUser = userByRef.size > 0
        ? await getLiveVoteRationalePostIds(db, topic.id, [...userByRef.values()])
        : new Map<string, string>();
      const out = new Map<string, string>();
      for (const [key, userId] of userByRef) {
        const postId = postByUser.get(userId);
        if (postId) out.set(key, threadPageUrl({ slug: topic.slug, governance: true, hash: `#post-${postId}` }));
      }
      return out;
    }),
  ]);

  const cards = new Map<string, VoteReplyCardView>();
  for (const p of replies) {
    const key = voteRefKey(p.voteRef);
    cards.set(p.id, voteReplyCardView(p.voteRef, targets.get(key), crossPosts.get(key) ?? null, names.get(key) ?? truncateId(p.voteRef.key)));
  }
  return cards;
}
