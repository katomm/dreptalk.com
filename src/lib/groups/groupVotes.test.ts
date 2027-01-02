import { describe, expect, it } from 'vitest';
import { epochStartUnix, resolveNetwork } from '../config/network.js';
import { countingMembers, countVotes, countWords, type Membership, memberVotes, sameVote, type VotedAction, concludedEndEpoch } from './groupVotes.js';

const cfg = resolveNetwork('mainnet');
const end = epochStartUnix(677, cfg);
const action = (o: Partial<VotedAction> = {}): VotedAction => ({ id: 'a#0', status: 'expired', ratifiedEpoch: null, decidedEpoch: 677, expiryEpoch: null, ...o });
const stay = (drepId: string, from: number | null, to: number | null = null, open = to === null): Membership => ({ drepId, from, to, open });
const ids = (ms: Membership[], a = action()): string[] => countingMembers(ms, a, cfg);

describe('concludedEndEpoch', () => {
  it('takes the ratified epoch before the decided one, which may be the enactment', () => {
    expect(concludedEndEpoch(action({ status: 'enacted', ratifiedEpoch: 676 }))).toBe(676);
    expect(concludedEndEpoch(action())).toBe(677);
    expect(concludedEndEpoch(action({ expiryEpoch: 676 }))).toBe(676);
  });
  it('has none for an open or a dropped action', () => {
    expect(concludedEndEpoch(action({ status: 'active', decidedEpoch: null }))).toBeNull();
    expect(concludedEndEpoch(action({ status: 'dropped' }))).toBeNull();
  });
});

describe('countingMembers', () => {
  it('counts the members right before voting ended', () => {
    expect(ids([stay('before', end - 1), stay('at', end), stay('after', end + 1)])).toEqual(['before']);
    expect(ids([stay('leftBefore', 1, end - 1), stay('leftAt', 1, end), stay('leftAfter', 1, end + 1)])).toEqual(['leftAt', 'leftAfter']);
  });
  it('counts the members of now for an open action', () => {
    expect(ids([stay('in', end), stay('out', 1, 2)], action({ status: 'active', decidedEpoch: null }))).toEqual(['in']);
  });
  it('counts a DRep that left and rejoined once', () => {
    expect(ids([stay('a', 1, end + 5), stay('a', end - 9)])).toEqual(['a']);
    expect(ids([stay('a', 1, 5), stay('a', end - 9)])).toEqual(['a']);
  });
  it('counts an unknown join time for open actions only', () => {
    expect(ids([stay('a', null)])).toEqual([]);
    expect(ids([stay('a', null)], action({ status: 'active' }))).toEqual(['a']);
  });
  it('leaves out an ended stay without a stored end time', () => {
    expect(ids([stay('a', 1, null, false)])).toEqual([]);
  });
  it('counts nobody for a dropped action or one without an epoch', () => {
    expect(ids([stay('a', 1)], action({ status: 'dropped' }))).toEqual([]);
    expect(ids([stay('a', 1)], action({ decidedEpoch: null }))).toEqual([]);
  });
});

describe('counts', () => {
  const votes = new Map([['a', { vote: 'Yes' }], ['b', { vote: 'No' }], ['c', { vote: 'Abstain' }], ['d', { vote: 'Yes' }]]);
  it('keeps late votes and members without a vote out of the voted count', () => {
    const c = countVotes(memberVotes(['a', 'b', 'c', 'd', 'e'], votes, new Set(['d', 'e'])));
    expect(c).toEqual({ yes: 1, no: 1, abstain: 1, late: 1, notVoted: 1, members: 5, voted: 3 });
    expect(countWords(c)).toBe('1 Yes, 1 No, 1 Abstain, 1 not counted, 1 not voted');
  });
  it('marks the same vote only when every one of two or more members voted in time', () => {
    const same = (who: string[], late: string[] = []) => sameVote(memberVotes(who, votes, new Set(late)));
    expect(same(['a', 'd'])).toBe(true);
    expect(same(['a', 'b'])).toBe(false);
    expect(same(['a'])).toBe(false);
    expect(same(['a', 'd', 'e'])).toBe(false);
    expect(same(['a', 'd'], ['d'])).toBe(false);
  });
});
