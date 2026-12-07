/** Which kind of voter a vote reference points at. */
export type VoteRefRole = 'drep' | 'spo' | 'cc';

/** Maximum number of vote replies a proposer can post under one topic. */
export const VOTE_REPLY_LIMIT = 10;

/** Maximum length of the rationale quote embedded in a vote reply. */
export const VOTE_QUOTE_MAX_CHARS = 400;

const VOTE_REF_ROLES: ReadonlySet<string> = new Set<VoteRefRole>(['drep', 'spo', 'cc']);

/**
 * Reads the client's voteRef field: a plain object with a known role and a
 * non-empty key. Other fields (a claimed vote or hash) are ignored, those
 * always come from the live vote. Anything else is null.
 */
export function parseVoteRef(raw: unknown): { role: VoteRefRole; key: string } | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { role, key } = raw as { role?: unknown; key?: unknown };
  if (typeof role !== 'string' || !VOTE_REF_ROLES.has(role)) return null;
  if (typeof key !== 'string' || key.length === 0) return null;
  return { role: role as VoteRefRole, key };
}

/** What the composer shows for the vote reply errors of the posts endpoint. */
export const VOTE_REPLY_ERROR_MESSAGES = {
  vote_reply_taken: 'Your team has already replied to this vote',
  vote_reply_limit: `Your team has used all ${VOTE_REPLY_LIMIT} vote replies on this action`,
  vote_not_replyable: 'This vote cannot take a reply',
} as const;
