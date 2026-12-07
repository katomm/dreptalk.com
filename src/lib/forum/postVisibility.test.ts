import { describe, it, expect } from 'vitest';
import { postViewerContext, canEditTitle } from './postVisibility.js';

const writer = { id: 'u-writer', roles: ['drep'] };
const mod = { id: 'u-mod', roles: ['moderator'] };
const member = { id: 'u-member', roles: ['member'] };

describe('postViewerContext: canFlag', () => {
  it('lets a writer flag another user\'s normal post', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, writer, false);
    expect(c.canFlag).toBe(true);
  });

  it('forbids flagging your own post', () => {
    const c = postViewerContext({ author_id: writer.id, hidden: false }, writer, false);
    expect(c.canFlag).toBe(false);
  });

  it('forbids flagging a system post', () => {
    const c = postViewerContext({ author_id: 'gov-sync', hidden: false }, writer, true);
    expect(c.canFlag).toBe(false);
  });

  it('forbids a non-writer from flagging', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, member, false);
    expect(c.canFlag).toBe(false);
  });

  it('forbids an anonymous viewer from flagging', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, null, false);
    expect(c.canFlag).toBe(false);
  });
});

describe('postViewerContext: reactions', () => {
  it('lets a writer react to another user\'s post', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, writer, false);
    expect(c.reactions).toBe('interactive');
  });

  it('hides the row entirely on a system post', () => {
    const c = postViewerContext({ author_id: 'gov-sync', hidden: false }, writer, true);
    expect(c.reactions).toBe('hidden');
  });

  it('shows read-only counts on your own post', () => {
    const c = postViewerContext({ author_id: writer.id, hidden: false }, writer, false);
    expect(c.reactions).toBe('readonly');
  });

  it('shows read-only counts to a non-writer', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, member, false);
    expect(c.reactions).toBe('readonly');
  });

  it('shows read-only counts to an anonymous viewer', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, null, false);
    expect(c.reactions).toBe('readonly');
  });
});

describe('postViewerContext: canSeeContent for a hidden post', () => {
  it('hides content from an ordinary viewer', () => {
    const c = postViewerContext({ author_id: 'other', hidden: true }, writer, false);
    expect(c.canSeeContent).toBe(false);
  });

  it('shows content to the author', () => {
    const c = postViewerContext({ author_id: writer.id, hidden: true }, writer, false);
    expect(c.canSeeContent).toBe(true);
  });

  it('shows content to a moderator', () => {
    const c = postViewerContext({ author_id: 'other', hidden: true }, mod, false);
    expect(c.canSeeContent).toBe(true);
  });

  it('always shows a non-hidden post', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, null, false);
    expect(c.canSeeContent).toBe(true);
  });
});

describe('postViewerContext: canEdit', () => {
  const writer = { id: 'u1', roles: ['drep'] };
  it('true for a writer editing their own non-hidden non-system post', () => {
    const ctx = postViewerContext({ author_id: 'u1', hidden: false }, writer, false);
    expect(ctx.canEdit).toBe(true);
  });
  it('false for someone else\'s post', () => {
    const ctx = postViewerContext({ author_id: 'u2', hidden: false }, writer, false);
    expect(ctx.canEdit).toBe(false);
  });
  it('false for a system/governance post', () => {
    const ctx = postViewerContext({ author_id: 'u1', hidden: false }, writer, true);
    expect(ctx.canEdit).toBe(false);
  });
  it('false for a hidden post', () => {
    const ctx = postViewerContext({ author_id: 'u1', hidden: true }, writer, false);
    expect(ctx.canEdit).toBe(false);
  });
  it('false for an anonymous viewer', () => {
    const ctx = postViewerContext({ author_id: 'u1', hidden: false }, null, false);
    expect(ctx.canEdit).toBe(false);
  });
});

describe('postViewerContext: co-proposer grant sessions', () => {
  const grantOnly = { id: 'u-co', roles: ['co-proposer'] };
  const grantWithOwnRole = { id: 'u-co-drep', roles: ['drep', 'co-proposer'] };

  it('offers neither flag nor reactions when the grant is the only writer role', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, grantOnly, false);
    expect(c.canFlag).toBe(false);
    expect(c.reactions).toBe('readonly');
  });

  it('keeps both for a co-proposer with an on-chain writer role of their own', () => {
    const c = postViewerContext({ author_id: 'other', hidden: false }, grantWithOwnRole, false);
    expect(c.canFlag).toBe(true);
    expect(c.reactions).toBe('interactive');
  });
});

describe('postViewerContext: canEdit on a post stamped with a grant', () => {
  const stamped = { author_id: 'u-co', hidden: false, proposer_grant_id: 'g1' };

  it('true for a pure co-proposer while exactly that grant is active', () => {
    const c = postViewerContext(stamped, { id: 'u-co', roles: ['co-proposer'] }, false, true);
    expect(c.canEdit).toBe(true);
  });

  it('false once the grant is no longer active, even with an own writer role', () => {
    expect(postViewerContext(stamped, { id: 'u-co', roles: ['co-proposer'] }, false, false).canEdit).toBe(false);
    expect(postViewerContext(stamped, { id: 'u-co', roles: ['drep'] }, false, false).canEdit).toBe(false);
  });

  it('false for a pure co-proposer on an unstamped post of their own', () => {
    const c = postViewerContext({ author_id: 'u-co', hidden: false, proposer_grant_id: null }, { id: 'u-co', roles: ['co-proposer'] }, false, true);
    expect(c.canEdit).toBe(false);
  });
});

describe('canEditTitle', () => {
  const topic = { author_id: 'u1', source: 'user', locked: false, proposer_grant_id: null as string | null };

  it('follows the writer rule on an unstamped topic', () => {
    expect(canEditTitle(topic, { id: 'u1', roles: ['drep'] }, false)).toBe(true);
    expect(canEditTitle(topic, { id: 'u1', roles: ['co-proposer'] }, false)).toBe(false);
    expect(canEditTitle(topic, { id: 'u2', roles: ['drep'] }, false)).toBe(false);
    expect(canEditTitle({ ...topic, locked: true }, { id: 'u1', roles: ['drep'] }, false)).toBe(false);
    expect(canEditTitle({ ...topic, source: 'governance' }, { id: 'u1', roles: ['drep'] }, false)).toBe(false);
    expect(canEditTitle(topic, null, false)).toBe(false);
  });

  it('follows the stamped grant on a stamped topic', () => {
    const stamped = { ...topic, proposer_grant_id: 'g1' };
    expect(canEditTitle(stamped, { id: 'u1', roles: ['co-proposer'] }, true)).toBe(true);
    expect(canEditTitle(stamped, { id: 'u1', roles: ['drep'] }, false)).toBe(false);
    expect(canEditTitle(stamped, { id: 'u2', roles: ['co-proposer'] }, true)).toBe(false);
  });
});

describe('draft invite authors', () => {
  const topic = { author_id: 'u1', source: 'user', locked: false, proposer_grant_id: null as string | null };
  const member = { id: 'u1', roles: ['member', 'draft-author'] };

  it('canEditTitle with inviteAuthor on an unstamped topic', () => {
    expect(canEditTitle(topic, member, false, true)).toBe(true);
    expect(canEditTitle(topic, member, false, false)).toBe(false);
    expect(canEditTitle({ ...topic, locked: true }, member, false, true)).toBe(false);
  });

  it('canEditTitle with inviteAuthor on a stamped topic follows the grant only', () => {
    const stamped = { ...topic, proposer_grant_id: 'g1' };
    expect(canEditTitle(stamped, member, false, true)).toBe(false);
    expect(canEditTitle(stamped, member, true, true)).toBe(true);
  });

  it('postViewerContext inviteAuthor edits own unstamped posts only', () => {
    const own = { author_id: 'u1', hidden: false, proposer_grant_id: null };
    expect(postViewerContext(own, member, false, false, true).canEdit).toBe(true);
    expect(postViewerContext(own, member, false, false, false).canEdit).toBe(false);
    expect(postViewerContext({ ...own, proposer_grant_id: 'g1' }, member, false, false, true).canEdit).toBe(false);
    expect(postViewerContext({ ...own, author_id: 'u2' }, member, false, false, true).canEdit).toBe(false);
  });

  it('postViewerContext inviteAuthor does not grant flag or reactions', () => {
    const other = { author_id: 'u2', hidden: false, proposer_grant_id: null };
    const c = postViewerContext(other, member, false, false, true);
    expect(c.canFlag).toBe(false);
    expect(c.reactions).toBe('readonly');
  });
});
