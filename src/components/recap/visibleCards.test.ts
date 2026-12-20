import { describe, expect, it } from 'vitest';
import type { RecapPayload } from '@/lib/recap/types.js';
import { visibleCards } from './cards.js';

const full: RecapPayload = {
  drepId: 'drep1test',
  name: 'Test DRep',
  votes: { total: 20, yes: 12, no: 5, abstain: 3 },
  participation: { voted: 18, eligible: 20, shareBelow: 80 },
  rationale: { pct: 90, shareBelow: 70 },
  speed: { medianHours: 30, networkMedianHours: 60, fastest: { gaId: 'ga#0', title: 'An action', hours: 2 } },
  treasury: { rows: [{ gaId: 'ga#1', title: 'A withdrawal', lovelace: '1000000000', vote: 'Yes' }] },
  growth: {
    fromLovelace: '1000000',
    toLovelace: '2000000',
    growthPct: 100,
    series: ['1000000', '2000000'],
    sinceMonth: null,
    endMonth: 'December',
    delegatorDelta: 3,
  },
  community: { posts: 4, upvotes: 2, badges: [{ id: 'first-vote', tier: 0 }] },
  archetype: { id: 'builder', shareBelow: 60 },
  summary: [{ key: 'votes', value: 20 }],
  asOf: 0,
};

describe('visibleCards', () => {
  it('lists all ten cards in story order for a full payload', () => {
    expect(visibleCards(full)).toEqual([
      'intro',
      'votes',
      'participation',
      'rationale',
      'speed',
      'treasury',
      'growth',
      'community',
      'type',
      'summary',
    ]);
  });

  it('skips the null sections', () => {
    expect(visibleCards({ ...full, rationale: null, treasury: null, community: null })).toEqual([
      'intro',
      'votes',
      'participation',
      'speed',
      'growth',
      'type',
      'summary',
    ]);
  });

  it('always keeps intro, votes, type and summary', () => {
    const bare = { ...full, participation: null, rationale: null, speed: null, treasury: null, growth: null, community: null };
    expect(visibleCards(bare)).toEqual(['intro', 'votes', 'type', 'summary']);
  });
});
