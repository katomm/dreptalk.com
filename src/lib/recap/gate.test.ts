import { describe, expect, it } from 'vitest';
import { recapDisplayName, recapPageAllowed } from './gate.js';

const D = { drepId: 'drep1abc', status: 'registered', doNotList: false };

describe('recapDisplayName', () => {
  it('prefers the live DRep name and falls back to the stored one', () => {
    expect(recapDisplayName({ name: 'Renamed' }, { name: 'Old' })).toBe('Renamed');
    expect(recapDisplayName({ name: null }, { name: 'Old' })).toBe('Old');
    expect(recapDisplayName({ name: '  ' }, { name: 'Old' })).toBe('Old');
  });
});

describe('recapPageAllowed', () => {
  it('allows a registered, listed, regular DRep', () => {
    expect(recapPageAllowed(D)).toBe(true);
  });

  it('refuses a missing, retired, unlisted or special DRep', () => {
    expect(recapPageAllowed(null)).toBe(false);
    expect(recapPageAllowed({ ...D, status: 'retired' })).toBe(false);
    expect(recapPageAllowed({ ...D, doNotList: true })).toBe(false);
    expect(recapPageAllowed({ ...D, drepId: 'drep_always_abstain' })).toBe(false);
    expect(recapPageAllowed({ ...D, drepId: 'drep_always_no_confidence' })).toBe(false);
  });
});
