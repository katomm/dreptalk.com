import { describe, it, expect } from 'vitest';
import { internalVoteFromDoc, parseInternalVote, formatInternalVote } from './ccInternalVote.js';

describe('internalVoteFromDoc', () => {
  it('reads the counts of body.internalVote', () => {
    const doc = { body: { internalVote: { constitutional: 0, unconstitutional: 4, abstain: 2, didNotVote: 1, againstVote: 0 } } };
    expect(internalVoteFromDoc(doc)).toEqual({ constitutional: 0, unconstitutional: 4, abstain: 2, didNotVote: 1 });
  });
  it('unwraps @value-wrapped counts', () => {
    const doc = { body: { internalVote: { constitutional: { '@value': 3 }, unconstitutional: { '@value': 1 } } } };
    expect(internalVoteFromDoc(doc)).toEqual({ constitutional: 3, unconstitutional: 1, abstain: 0, didNotVote: 0 });
  });
  it('drops values that are not whole numbers in range', () => {
    const doc = { body: { internalVote: { constitutional: '5', unconstitutional: -1, abstain: 1.5, didNotVote: 1000 } } };
    expect(internalVoteFromDoc(doc)).toBeNull();
  });
  it('returns null when one count is unreadable, never a partial count', () => {
    const doc = { body: { internalVote: { constitutional: 3, unconstitutional: '2' } } };
    expect(internalVoteFromDoc(doc)).toBeNull();
  });
  it('returns null when the document states no internal vote', () => {
    expect(internalVoteFromDoc({ body: { summary: 'S.' } })).toBeNull();
    expect(internalVoteFromDoc({ body: { internalVote: { constitutional: 0, unconstitutional: 0 } } })).toBeNull();
    expect(internalVoteFromDoc('nope')).toBeNull();
  });
});

describe('parseInternalVote', () => {
  it('reads the stored form back', () => {
    const iv = { constitutional: 3, unconstitutional: 1, abstain: 0, didNotVote: 0 };
    expect(parseInternalVote(JSON.stringify(iv))).toEqual(iv);
  });
  it('returns null on a missing or broken value', () => {
    expect(parseInternalVote(null)).toBeNull();
    expect(parseInternalVote('{')).toBeNull();
  });
});

describe('formatInternalVote', () => {
  it('lists the counts above zero', () => {
    expect(formatInternalVote({ constitutional: 0, unconstitutional: 4, abstain: 2, didNotVote: 1 })).toBe(
      '4 unconstitutional, 2 abstain, 1 did not vote',
    );
    expect(formatInternalVote({ constitutional: 5, unconstitutional: 0, abstain: 0, didNotVote: 0 })).toBe('5 constitutional');
  });
});
