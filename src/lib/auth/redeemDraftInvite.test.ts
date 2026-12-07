import { describe, it, expect } from 'vitest';
import { friendlyDraftRedeemError } from './redeemDraftInvite.js';

describe('friendlyDraftRedeemError', () => {
  it('names the inviter neutrally and explains an unused invite', () => {
    expect(friendlyDraftRedeemError('invite unavailable', 'preprod')).toContain('the person who invited you');
    expect(friendlyDraftRedeemError('invite_unused', 'preprod')).toContain('has not used yet');
    expect(friendlyDraftRedeemError('cannot invite yourself', 'preprod')).toBe('You cannot accept your own invite.');
  });
});
