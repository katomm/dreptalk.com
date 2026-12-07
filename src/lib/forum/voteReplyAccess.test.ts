import { describe, it, expect } from 'vitest';
import { parseReplyVoteParam, voteReplyHref, voteRowAction } from './voteReplyAccess.js';
import { VOTE_REPLY_LIMIT } from './voteReply.js';

const team = { canReply: true, isTeam: true };
const visitor = { canReply: false, isTeam: false };

describe('voteRowAction', () => {
  it('offers a reply to the team on a replyable vote without a reply', () => {
    expect(voteRowAction({ ...team, used: 3, replyable: true })).toEqual({ kind: 'reply' });
  });

  it('offers no reply on a vote that is not replyable', () => {
    expect(voteRowAction({ ...team, used: 0, replyable: false })).toBeNull();
  });

  it('offers no reply once the limit is reached', () => {
    expect(voteRowAction({ ...team, used: VOTE_REPLY_LIMIT, replyable: true })).toBeNull();
  });

  it('offers the last reply just below the limit', () => {
    expect(voteRowAction({ ...team, used: VOTE_REPLY_LIMIT - 1, replyable: true })).toEqual({ kind: 'reply' });
  });

  it('offers no reply to a team member who cannot reply here, such as on a locked topic', () => {
    expect(voteRowAction({ canReply: false, isTeam: true, used: 0, replyable: true })).toBeNull();
  });

  it('offers no reply to visitors', () => {
    expect(voteRowAction({ ...visitor, used: 0, replyable: true })).toBeNull();
  });

  it('shows the team its reply', () => {
    expect(voteRowAction({ ...team, used: 1, replyable: true, replied: { postId: 'p1', hidden: false } })).toEqual({
      kind: 'view', postId: 'p1', hiddenNote: false,
    });
  });

  it('tells the team when its reply is hidden by the community', () => {
    expect(voteRowAction({ ...team, used: 1, replyable: true, replied: { postId: 'p1', hidden: true } })).toEqual({
      kind: 'view', postId: 'p1', hiddenNote: true,
    });
  });

  it('keeps the view link at the limit and on a vote that is no longer replyable', () => {
    const replied = { postId: 'p1', hidden: false };
    expect(voteRowAction({ ...team, used: VOTE_REPLY_LIMIT, replyable: true, replied })).toMatchObject({ kind: 'view' });
    expect(voteRowAction({ ...team, used: 1, replyable: false, replied })).toMatchObject({ kind: 'view' });
  });

  it('keeps the view link for the team on a locked topic', () => {
    expect(voteRowAction({ canReply: false, isTeam: true, used: 1, replyable: true, replied: { postId: 'p1', hidden: false } })).toMatchObject({
      kind: 'view',
    });
  });

  it('shows visitors a marker for a visible reply', () => {
    expect(voteRowAction({ ...visitor, used: 1, replyable: true, replied: { postId: 'p1', hidden: false } })).toEqual({
      kind: 'marker', postId: 'p1',
    });
  });

  it('keeps the marker on a vote that is no longer replyable', () => {
    expect(voteRowAction({ ...visitor, used: 1, replyable: false, replied: { postId: 'p1', hidden: false } })).toEqual({
      kind: 'marker', postId: 'p1',
    });
  });

  it('shows visitors nothing for a hidden reply', () => {
    expect(voteRowAction({ ...visitor, used: 1, replyable: true, replied: { postId: 'p1', hidden: true } })).toBeNull();
  });
});

describe('voteReplyHref', () => {
  it('opens the discussion composer for the vote, without a page', () => {
    expect(voteReplyHref('drep', 'drep1abc')).toBe('?tab=discussion&replyVote=drep:drep1abc#reply');
    expect(voteReplyHref('cc', 'ab12')).toBe('?tab=discussion&replyVote=cc:ab12#reply');
  });
});

describe('parseReplyVoteParam', () => {
  it('reads the role and key of the link', () => {
    expect(parseReplyVoteParam('drep:drep1abc')).toEqual({ role: 'drep', key: 'drep1abc' });
    expect(parseReplyVoteParam('spo:pool1xyz')).toEqual({ role: 'spo', key: 'pool1xyz' });
    expect(parseReplyVoteParam('cc:ab12ef')).toEqual({ role: 'cc', key: 'ab12ef' });
  });

  it('refuses anything else', () => {
    for (const raw of [null, '', 'drep', 'drep:', ':drep1abc', 'voter:drep1abc', 'DRep:drep1abc', 'drep:drep1 abc', 'drep:a:b', 'cc:<b>']) {
      expect(parseReplyVoteParam(raw)).toBeNull();
    }
  });
});
