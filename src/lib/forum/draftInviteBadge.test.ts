import { describe, it, expect } from 'vitest';
import { draftInviteBadgeText, inviterRoleWord } from './draftInviteBadge.js';

describe('draftInviteBadgeText', () => {
  const roles = [
    ['drep', 'DRep'],
    ['spo', 'SPO'],
    ['cc', 'CC member'],
    ['proposer', 'Proposer'],
  ] as const;
  it.each(roles)('words and both text forms for %s', (role, word) => {
    expect(inviterRoleWord(role)).toBe(word);
    expect(draftInviteBadgeText(role, 'Alice', false)).toBe(`Invited by ${word} Alice`);
    expect(draftInviteBadgeText(role, 'Alice', true)).toBe(`Invited by ${word} Alice, invite withdrawn`);
  });
});
