import { describe, expect, it } from 'vitest';
import { recapPageAllowed } from './gate.js';

const D = { drepId: 'drep1abc', status: 'registered', doNotList: false };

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
