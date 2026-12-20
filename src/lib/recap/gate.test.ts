import { describe, expect, it } from 'vitest';
import { recapDisplayName, recapPageAllowed, recapPath } from './gate.js';
import { RECAP_HOME_UNTIL_MS, RECAP_NOTIFY_FROM_MS, recapHomeCardVisible } from './year.js';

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

describe('recap paths and the home card window', () => {
  it('links by slug when the DRep has one', () => {
    expect(recapPath({ drepId: 'drep1abc', slug: 'ada' })).toBe('/recap/2026/ada/');
    expect(recapPath({ drepId: 'drep1abc' })).toBe('/recap/2026/drep1abc/');
  });

  it('shows the home card from the launch instant until mid January', () => {
    expect(recapHomeCardVisible(RECAP_NOTIFY_FROM_MS - 1)).toBe(false);
    expect(recapHomeCardVisible(RECAP_NOTIFY_FROM_MS)).toBe(true);
    expect(recapHomeCardVisible(RECAP_HOME_UNTIL_MS - 1)).toBe(true);
    expect(recapHomeCardVisible(RECAP_HOME_UNTIL_MS)).toBe(false);
  });
});
