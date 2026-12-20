// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecapPayload } from '@/lib/recap/types.js';
import { CommunityCard, GrowthCard, MAX_CHIPS, RationaleCard, SpeedCard, SummaryCard, TreasuryCard, TypeCard } from './cards.js';
import { NBSP } from './format.js';
import { ReduceMotion } from './motionParts.js';

afterEach(cleanup);

const BASE: RecapPayload = {
  drepId: 'drep1test',
  name: 'Test DRep',
  votes: { total: 20, yes: 12, no: 5, abstain: 3 },
  participation: { voted: 18, eligible: 20, shareBelow: 80 },
  rationale: { pct: 90, shareBelow: 70 },
  speed: { medianHours: 60, networkMedianHours: 120, fastest: { gaId: 'ga#0', title: null, hours: 0.133 } },
  treasury: {
    rows: [
      { gaId: 'ga#1', title: 'A withdrawal', lovelace: '120000000000000', vote: 'Yes' },
      { gaId: 'ga#2', title: null, lovelace: '25000000000000', vote: 'No' },
    ],
  },
  growth: {
    fromLovelace: '10000000000',
    toLovelace: '25000000000',
    growthPct: 150,
    series: ['10000000000', '25000000000'],
    sinceMonth: 'March',
    endMonth: 'November',
    delegatorDelta: 3,
  },
  community: { posts: 4, upvotes: 2, badges: ['first-vote'] },
  archetype: { id: 'builder', shareBelow: 60 },
  summary: [
    { key: 'votes', value: 20 },
    { key: 'speed', value: 60 },
    { key: 'growth', value: 150 },
    { key: 'treasury', value: '120000000000000' },
  ],
  asOf: 0,
};

const text = (node: ReactNode) => {
  const { container } = render(<ReduceMotion.Provider value={true}>{node}</ReduceMotion.Provider>);
  return container.textContent?.replace(/[ \t\n]+/g, ' ') ?? '';
};

describe('recap cards', () => {
  it('the summary prints the same strings as the speed, growth and treasury cards', () => {
    const summary = text(<SummaryCard p={BASE} avatarUrl={null} cta={null} />);
    cleanup();
    expect(summary).toContain(`2.5${NBSP}days`);
    expect(text(<SpeedCard p={BASE} />)).toContain(`2.5${NBSP}days`);
    cleanup();
    expect(summary).toContain('2.5x');
    expect(text(<GrowthCard p={BASE} />)).toContain('2.5x');
    cleanup();
    expect(summary).toContain(`120M${NBSP}ada`);
    // The treasury rows are a tight column, so they use the site's compact ada format.
    expect(text(<TreasuryCard p={BASE} />)).toContain('120M ₳');
  });

  it('the speed card prints a fastest vote of 8 minutes as 8 minutes', () => {
    expect(text(<SpeedCard p={BASE} />)).toContain(`Fastest: 8${NBSP}minutes after an action went on chain.`);
  });

  it('the growth card names its months from the data', () => {
    expect(text(<GrowthCard p={BASE} />)).toContain('Voting power, March to November');
    cleanup();
    const growth = BASE.growth as NonNullable<RecapPayload['growth']>;
    expect(text(<GrowthCard p={{ ...BASE, growth: { ...growth, sinceMonth: 'December', endMonth: 'December' } }} />)).toContain(
      'Voting power in December',
    );
    cleanup();
    expect(text(<GrowthCard p={{ ...BASE, growth: { ...growth, sinceMonth: null } }} />)).toContain('Voting power, January to November');
  });

  it('the treasury card uses singular copy for one row', () => {
    const one = { rows: [{ gaId: 'ga#1', title: 'A withdrawal', lovelace: '120000000000000', vote: 'No' as const }] };
    const t = text(<TreasuryCard p={{ ...BASE, treasury: one }} />);
    expect(t).toContain('The treasury withdrawal Test DRep voted on in 2026');
    expect(t).toContain('Voted No');
    expect(t).not.toContain('of 1');
    cleanup();
    expect(text(<TreasuryCard p={BASE} />)).toContain('Yes on 1 of 2');
  });

  it('the community card shows at most 8 badge chips plus a "+N more" chip', () => {
    const badges = Array.from({ length: 11 }, (_, i) => `badge-${i}`);
    const { container } = render(
      <ReduceMotion.Provider value={true}>
        <CommunityCard p={{ ...BASE, community: { posts: 0, upvotes: 0, badges } }} />
      </ReduceMotion.Provider>,
    );
    const chips = [...container.querySelectorAll('.recap-chips span')].map((s) => s.textContent);
    expect(chips).toHaveLength(MAX_CHIPS + 1);
    expect(chips.at(-1)).toBe('+3 more');
    // The big number is still every badge.
    expect(container.querySelector('.recap-big')?.textContent).toBe('11');
  });

  it('the rationale and type cards name the cohort, not plain DReps', () => {
    expect(text(<RationaleCard p={BASE} />)).toContain(`More often than 70${NBSP}% of DReps with 10 or more votes in 2026.`);
    cleanup();
    expect(text(<TypeCard p={BASE} />)).toContain(`Voted Yes more often than 60${NBSP}% of DReps with 10 or more votes in 2026.`);
    cleanup();
    expect(text(<TypeCard p={{ ...BASE, archetype: { id: 'ever-present', shareBelow: 75 } }} />)).toContain(
      'of DReps with 10 or more votes and 5 or more decided actions in 2026.',
    );
  });
});
