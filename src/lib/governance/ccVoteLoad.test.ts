import { describe, it, expect } from 'vitest';
import { ccCanVoteOn, ccHomeTile, ccSeatsForVoting, seatForCredential } from './ccVoteLoad.js';
import type { CommitteeMember } from '../koios/client.js';

const m = (over: Partial<CommitteeMember>): CommitteeMember =>
  ({
    status: 'authorized',
    cc_hot_id: 'cc_hot1x',
    cc_cold_id: 'cc_cold1x',
    cc_hot_hex: 'aa'.repeat(28),
    cc_cold_hex: 'bb'.repeat(28),
    expiration_epoch: 700,
    cc_hot_has_script: false,
    cc_cold_has_script: false,
    ...over,
  }) as CommitteeMember;

describe('ccSeatsForVoting', () => {
  it('keeps authorized seats, key seats first, and names them', () => {
    const seats = ccSeatsForVoting(
      [
        m({ cc_hot_hex: 'cc'.repeat(28), cc_hot_has_script: true }),
        m({ cc_hot_hex: 'AA'.repeat(28) }),
        m({ cc_hot_hex: 'dd'.repeat(28), status: 'resigned' }),
        m({ cc_hot_hex: null }),
      ],
      (hot) => (hot === 'aa'.repeat(28) ? 'Seat A' : null),
    );
    expect(seats.map((s) => [s.hotKeyHashHex, s.kind, s.name])).toEqual([
      ['aa'.repeat(28), 'key', 'Seat A'],
      ['cc'.repeat(28), 'script', null],
    ]);
  });

  it('never treats an unknown script flag as a key seat', () => {
    expect(ccSeatsForVoting([m({ cc_hot_has_script: null })], () => null)[0].kind).toBe('script');
  });
});

describe('ccCanVoteOn', () => {
  it('follows the stored types and open statuses', () => {
    expect(ccCanVoteOn('InfoAction', 'active')).toBe(true);
    expect(ccCanVoteOn('TreasuryWithdrawals', 'pending')).toBe(true);
    expect(ccCanVoteOn('NewCommittee', 'active')).toBe(false);
    expect(ccCanVoteOn('NoConfidence', 'active')).toBe(false);
    expect(ccCanVoteOn('InfoAction', 'expired')).toBe(false);
  });
});

describe('seatForCredential and ccHomeTile', () => {
  const members = [
    m({ cc_cold_id: 'cc_cold1me', cc_hot_hex: 'aa'.repeat(28) }),
    m({ cc_cold_id: 'cc_cold1script', cc_hot_hex: 'bb'.repeat(28), cc_hot_has_script: true }),
    m({ cc_cold_id: 'cc_cold1gone', cc_hot_hex: 'ee'.repeat(28), status: 'resigned' }),
  ];
  const seats = ccSeatsForVoting(members, () => null);
  const action = (id: string, votes: Record<string, string> = {}) => ({ id, title: id, type: 'InfoAction', expiryEpoch: 1, votes });

  it('finds the seat of the account by cold id, and none for a resigned one', () => {
    expect(seatForCredential(seats, members, 'cc_cold1me')?.hotKeyHashHex).toBe('aa'.repeat(28));
    expect(seatForCredential(seats, members, 'cc_cold1gone')).toBeNull();
    expect(seatForCredential(seats, members, null)).toBeNull();
  });

  it('counts the open actions this seat has not voted on yet', () => {
    const seat = seatForCredential(seats, members, 'cc_cold1me');
    const tile = ccHomeTile(seat, [action('a', { ['aa'.repeat(28)]: 'Yes' }), action('b'), action('c')]);
    expect(tile).toEqual({ href: `/cc/vote/?seat=${'aa'.repeat(28)}`, stat: '2 open actions awaiting your vote', badge: '2' });
    expect(ccHomeTile(seat, [action('a', { ['aa'.repeat(28)]: 'No' })])?.stat).toBe('All 1 open action voted');
    expect(ccHomeTile(seat, [])?.stat).toBe('No open governance action for the committee right now');
  });

  it('says so for a script seat and shows nothing without a seat', () => {
    expect(ccHomeTile(seatForCredential(seats, members, 'cc_cold1script'), [])?.stat).toContain('script hot credential');
    expect(ccHomeTile(null, [])).toBeNull();
  });
});
