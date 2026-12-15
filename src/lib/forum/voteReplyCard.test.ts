import { describe, it, expect } from 'vitest';
import { voteReplyCardView } from './voteReplyCard.js';
import type { VoteReplyTarget } from '../governance/voteReplyTarget.js';

const ref = { role: 'drep' as const, key: 'drep1alice', vote: 'No', hash: 'aaa' };

function target(over: Partial<VoteReplyTarget> = {}): VoteReplyTarget {
  return {
    role: 'drep',
    key: 'drep1alice',
    voterId: 'drep1alice',
    displayName: 'Alice',
    vote: 'No',
    metaHash: 'aaa',
    bodyHtml: '<p>The budget lacks milestones.</p>',
    confirmed: true,
    counted: true,
    readHref: '/dreps/alice/vote/some-action/',
    ...over,
  };
}

describe('voteReplyCardView', () => {
  it('shows the live vote unchanged when option and hash still match', () => {
    expect(voteReplyCardView(ref, target(), '/t/x/?tab=discussion#post-p1', 'fallback')).toEqual({
      name: 'Alice',
      vote: 'No',
      excerpt: 'The budget lacks milestones.',
      readHref: '/dreps/alice/vote/some-action/',
      crossPostHref: '/t/x/?tab=discussion#post-p1',
      voteChangedTo: null,
      rationaleUpdated: false,
      missing: false,
    });
  });

  it('reports a changed vote when the option differs under the same hash', () => {
    const v = voteReplyCardView(ref, target({ vote: 'Yes' }), null, 'fallback');
    expect(v.voteChangedTo).toBe('Yes');
    expect(v.vote).toBe('Yes');
    expect(v.rationaleUpdated).toBe(false);
  });

  it('compares the option without regard to case', () => {
    expect(voteReplyCardView({ ...ref, vote: 'no' }, target(), null, 'fallback').voteChangedTo).toBeNull();
  });

  it('reports an updated rationale when the hash differs under the same option', () => {
    const v = voteReplyCardView(ref, target({ metaHash: 'bbb' }), null, 'fallback');
    expect(v.rationaleUpdated).toBe(true);
    expect(v.voteChangedTo).toBeNull();
  });

  it('reports both when option and hash differ', () => {
    const v = voteReplyCardView(ref, target({ vote: 'Abstain', metaHash: 'bbb' }), null, 'fallback');
    expect(v.voteChangedTo).toBe('Abstain');
    expect(v.rationaleUpdated).toBe(true);
  });

  it('keeps identity and current vote without an excerpt when the body is gone', () => {
    const v = voteReplyCardView(ref, target({ bodyHtml: null }), null, 'fallback');
    expect(v.excerpt).toBeNull();
    expect(v.missing).toBe(false);
    expect(v.name).toBe('Alice');
    expect(v.vote).toBe('No');
  });

  it('clips a long rationale to the shared excerpt length', () => {
    const v = voteReplyCardView(ref, target({ bodyHtml: `<p>${'word '.repeat(100)}</p>` }), null, 'fallback');
    expect(v.excerpt!.length).toBeLessThanOrEqual(155);
    expect(v.excerpt!.endsWith('...')).toBe(true);
  });

  it('falls back to the stored vote and the looked up name when the vote is gone', () => {
    expect(voteReplyCardView(ref, undefined, null, 'DRep Alice')).toEqual({
      name: 'DRep Alice',
      vote: 'No',
      excerpt: null,
      readHref: null,
      crossPostHref: null,
      voteChangedTo: null,
      rationaleUpdated: false,
      missing: true,
    });
  });
});
