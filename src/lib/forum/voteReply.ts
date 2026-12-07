/** Which kind of voter a vote reference points at. */
export type VoteRefRole = 'drep' | 'spo' | 'cc';

/** Maximum number of vote replies a proposer can post under one topic. */
export const VOTE_REPLY_LIMIT = 10;

/** Maximum length of the rationale quote embedded in a vote reply. */
export const VOTE_QUOTE_MAX_CHARS = 400;
