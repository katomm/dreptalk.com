import { describe, it, expect } from 'vitest';
import { formatNotification, formatSummary, type PendingLead } from './pushMessage.js';
import type { PendingCounts } from '../db/notificationChannels.js';

function counts(partial: Partial<PendingCounts>): PendingCounts {
  const base = {
    replies: 0,
    mentions: 0,
    governance: 0,
    drepActivity: 0,
    drepStatus: 0,
    myDelegation: 0,
    drepStats: 0,
    recapReady: 0,
    delegationDigest: 0,
    rationaleReady: 0,
    reviews: 0,
    drepGroups: 0,
    devices: 0,
  };
  const merged = { ...base, ...partial };
  return { ...merged, total: Object.values(merged).reduce((a, b) => a + b, 0) };
}

const lead: PendingLead = { title: 'Parameter Change', body: 'New governance action', href: '/t/param-change/' };

describe('formatNotification', () => {
  it('spells out a single event and links straight to it', () => {
    const msg = formatNotification(counts({ governance: 1 }), lead);
    expect(msg.title).toBe('Parameter Change');
    expect(msg.body).toBe('New governance action');
    expect(msg.path).toBe('/t/param-change/');
  });

  it('keeps the lead title and appends "(+N more)" to the body for two or three, to the inbox', () => {
    const two = formatNotification(counts({ governance: 1, replies: 1 }), lead);
    expect(two.title).toBe('Parameter Change');
    expect(two.body).toBe('New governance action (+1 more)');
    expect(two.path).toBe('/notifications/');

    const three = formatNotification(counts({ governance: 2, replies: 1 }), lead);
    expect(three.body).toBe('New governance action (+2 more)');
  });

  it('falls back to a generic title and the count summary at four or more', () => {
    const msg = formatNotification(counts({ replies: 2, governance: 2 }), lead);
    expect(msg.title).toBe('New activity');
    expect(msg.body).toBe('2 new replies, 2 governance updates');
    expect(msg.path).toBe('/notifications/');
  });

  it('uses the summary when no lead could be resolved, even for a single event', () => {
    const msg = formatNotification(counts({ governance: 1 }), null);
    expect(msg.title).toBe('New activity');
    expect(msg.body).toBe('1 governance update');
    expect(msg.path).toBe('/notifications/');
  });
});

describe('formatSummary', () => {
  it('joins non-zero categories with correct pluralization', () => {
    expect(formatSummary(counts({ replies: 1, mentions: 3 }))).toBe('1 new reply, 3 mentions');
    expect(formatSummary(counts({ drepActivity: 1, drepStatus: 2 }))).toBe(
      '1 DRep vote update, 2 DRep status changes',
    );
  });

  it('renders a phrase for each non-zero delegator term (drep activity, drep status, delegation change)', () => {
    expect(formatSummary(counts({ drepActivity: 2, drepStatus: 1, myDelegation: 1 }))).toBe(
      '2 DRep vote updates, 1 DRep status change, 1 delegation change',
    );
  });

  it('summarizes pending DRep stats digests', () => {
    expect(formatSummary(counts({ drepStats: 1 }))).toBe('1 DRep stats update');
    expect(formatSummary(counts({ drepStats: 2, replies: 1 }))).toBe('1 new reply, 2 DRep stats updates');
  });

  it('summarizes pending delegation digests', () => {
    expect(formatSummary(counts({ delegationDigest: 1 }))).toBe('1 epoch summary');
    expect(formatSummary(counts({ delegationDigest: 2 }))).toBe('2 epoch summaries');
  });

  it('summarizes shareable rationales', () => {
    expect(formatSummary(counts({ rationaleReady: 1 }))).toBe('1 rationale ready to share');
    expect(formatSummary(counts({ recapReady: 1 }))).toBe('1 year recap ready');
    expect(formatSummary(counts({ rationaleReady: 2, replies: 1 }))).toBe('1 new reply, 2 rationales ready to share');
  });
  it('summarizes new Governance Review editions', () => {
    expect(formatSummary(counts({ reviews: 1 }))).toBe('1 new Governance Review');
    expect(formatSummary(counts({ drepGroups: 1 }))).toBe('1 DRep group request');
    expect(formatSummary(counts({ drepGroups: 2 }))).toBe('2 DRep group requests');
    expect(formatSummary(counts({ reviews: 2, replies: 1 }))).toBe('1 new reply, 2 new Governance Reviews');
  });
});
