import { describe, it, expect } from 'vitest';
import { draftRedeemDest, friendlyDraftRedeemError } from './redeemDraftInvite.js';

describe('draftRedeemDest', () => {
  it('keeps a same-site path and falls back for anything else', () => {
    expect(draftRedeemDest('/c/proposal-drafts/')).toBe('/c/proposal-drafts/');
    expect(draftRedeemDest(undefined)).toBe('/c/proposal-drafts/');
    expect(draftRedeemDest('//evil.example/')).toBe('/c/proposal-drafts/');
    expect(draftRedeemDest('https://evil.example/')).toBe('/c/proposal-drafts/');
    expect(draftRedeemDest('/\\evil.example/')).toBe('/c/proposal-drafts/');
  });
});

describe('friendlyDraftRedeemError', () => {
  it('names the inviter neutrally and explains an unused invite', () => {
    expect(friendlyDraftRedeemError('invite unavailable', 'preprod')).toContain('the person who invited you');
    expect(friendlyDraftRedeemError('invite_unused', 'preprod')).toContain('has not used yet');
    expect(friendlyDraftRedeemError('cannot invite yourself', 'preprod')).toBe('You cannot accept your own invite.');
  });
});
