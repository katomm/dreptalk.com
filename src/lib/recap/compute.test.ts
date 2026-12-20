import { describe, expect, it } from 'vitest';
import { firstCasts } from './casts.js';
import { computeRecaps } from './compute.js';
import type { RecapAction, RecapDrep, RecapInput, RecapVoteEvent } from './types.js';
import { YEAR_START_MS } from './year.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = YEAR_START_MS + 10 * DAY;
const NOW = YEAR_START_MS + 300 * DAY;
const ADA = 1_000_000n;

// Epoch 100 starts on 2026-01-01, every epoch lasts 5 days, so epoch 112
// starts in March and epoch 173 starts on 2027-01-01.
const epochStartMs = (epoch: number): number => YEAR_START_MS + (epoch - 100) * 5 * DAY;

function drep(drepId: string, over: Partial<RecapDrep> = {}): RecapDrep {
  return { drepId, name: drepId.toUpperCase(), slug: null, registeredEpoch: 100, listed: true, registered: true, ...over };
}

function action(id: string, over: Partial<RecapAction> = {}): RecapAction {
  return { id, type: 'InfoAction', status: 'active', submittedAtMs: null, decidedEpoch: null, withdrawalLovelace: null, title: `Title ${id}`, ...over };
}

function vote(voterId: string, gaId: string, over: Partial<RecapVoteEvent> = {}): RecapVoteEvent {
  return { gaId, voterId, vote: 'Yes', blockTimeMs: T0, hasRationale: false, ...over };
}

// n year votes by one voter on actions `${prefix}0..n-1`.
function yearVotes(voterId: string, n: number, prefix = `${voterId}-ga`, over: Partial<RecapVoteEvent> = {}): RecapVoteEvent[] {
  return Array.from({ length: n }, (_, i) => vote(voterId, `${prefix}${i}`, over));
}

function makeInput(over: Partial<RecapInput> = {}): RecapInput {
  return {
    dreps: [],
    votes: [],
    actions: [],
    qualifyingActions: [],
    yearEpochs: { start: 100, end: 172 },
    power: [],
    rationaleWords: new Map(),
    posts: new Map(),
    badges: new Map(),
    epochStartMs,
    ...over,
  };
}

// Six qualifying actions decided in epoch 110, voted on by the given DReps.
function participationSetup(full: string[], half: string[]): Pick<RecapInput, 'qualifyingActions' | 'votes'> {
  const qualifyingActions = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, decidedEpoch: 110 }));
  const votes = [
    ...full.flatMap((d) => qualifyingActions.map((q) => vote(d, q.id))),
    ...half.flatMap((d) => qualifyingActions.slice(0, 3).map((q) => vote(d, q.id))),
    ...[...full, ...half].flatMap((d) => yearVotes(d, 10)),
  ];
  return { qualifyingActions, votes };
}

describe('firstCasts', () => {
  it('keys by action and voter with the earliest and latest cast', () => {
    const map = firstCasts([
      vote('a', 'g1', { vote: 'No', blockTimeMs: 50 }),
      vote('a', 'g1', { vote: 'Yes', blockTimeMs: 10 }),
      vote('a', 'g1', { vote: 'Abstain', blockTimeMs: 30 }),
    ]);
    const entry = map.get('g1|a');
    expect(entry?.firstCastMs).toBe(10);
    expect(entry?.vote).toBe('Yes');
    expect(entry?.current.vote).toBe('No');
  });
});

describe('computeRecaps', () => {
  it('counts a vote first cast in Dec 2025 and changed in Jan 2026 as not a 2026 vote', () => {
    const input = makeInput({
      dreps: [drep('a')],
      votes: [
        ...yearVotes('a', 10),
        vote('a', 'old', { vote: 'Yes', blockTimeMs: YEAR_START_MS - DAY }),
        vote('a', 'old', { vote: 'No', blockTimeMs: YEAR_START_MS + DAY }),
      ],
    });
    const p = computeRecaps(input, NOW).payloads.get('a');
    expect(p?.votes).toEqual({ total: 10, yes: 10, no: 0, abstain: 0 });
  });

  it('uses the current vote for the split and the first cast for speed', () => {
    const actions = [
      ...Array.from({ length: 10 }, (_, i) => action(`a-ga${i}`, { submittedAtMs: T0 })),
      ...Array.from({ length: 10 }, (_, i) => action(`b-ga${i}`, { submittedAtMs: T0 })),
    ];
    const votes = [
      ...Array.from({ length: 10 }, (_, i) => vote('a', `a-ga${i}`, { blockTimeMs: T0 + (i + 1) * HOUR })),
      vote('a', 'a-ga0', { vote: 'No', blockTimeMs: T0 + 1000 * HOUR }),
      ...yearVotes('b', 10, 'b-ga', { blockTimeMs: T0 + 200 * HOUR }),
    ];
    const p = computeRecaps(makeInput({ dreps: [drep('a'), drep('b')], votes, actions }), NOW).payloads.get('a');
    expect(p?.votes).toEqual({ total: 10, yes: 9, no: 1, abstain: 0 });
    expect(p?.speed?.medianHours).toBe(5.5);
    expect(p?.speed?.networkMedianHours).toBe(105);
    expect(p?.speed?.fastest).toEqual({ gaId: 'a-ga0', title: 'Title a-ga0', hours: 1 });
  });

  it('keeps the fastest vote to three decimals of an hour, so minutes stay exact', () => {
    const MIN = 60_000;
    const actions = [
      ...Array.from({ length: 10 }, (_, i) => action(`a-ga${i}`, { submittedAtMs: T0 })),
      ...Array.from({ length: 10 }, (_, i) => action(`b-ga${i}`, { submittedAtMs: T0 })),
    ];
    const votes = [
      vote('a', 'a-ga0', { blockTimeMs: T0 + 8 * MIN }),
      ...Array.from({ length: 9 }, (_, i) => vote('a', `a-ga${i + 1}`, { blockTimeMs: T0 + (i + 1) * HOUR })),
      ...yearVotes('b', 10, 'b-ga', { blockTimeMs: T0 + 200 * HOUR }),
    ];
    const p = computeRecaps(makeInput({ dreps: [drep('a'), drep('b')], votes, actions }), NOW).payloads.get('a');
    expect(p?.speed?.fastest.hours).toBe(0.133);
  });

  it('gives no payload below 10 year votes but keeps 10 or more in the cohort', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b'), drep('drep_always_abstain')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 9), ...yearVotes('drep_always_abstain', 12)],
    });
    const { cohort, payloads } = computeRecaps(input, NOW);
    expect(cohort).toEqual(['a']);
    expect([...payloads.keys()]).toEqual(['a']);
    expect(payloads.get('a')?.asOf).toBe(NOW);
  });

  it('shows the rationale card at 100 % with shareBelow null', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b'), drep('c'), drep('d')],
      votes: [
        ...yearVotes('a', 10, 'a-ga', { hasRationale: true }),
        ...yearVotes('d', 10, 'd-ga', { hasRationale: false }),
        ...yearVotes('b', 10, 'b-ga', { hasRationale: false }),
        ...yearVotes('c', 6, 'c-ga', { hasRationale: true }),
        ...yearVotes('c', 4, 'c-gb', { hasRationale: false }),
      ],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.rationale).toEqual({ pct: 100, shareBelow: null });
    expect(payloads.get('b')?.rationale).toBeNull();
    // rates [1, 0, 0.6, 0]: c is ahead of b and d
    expect(payloads.get('c')?.rationale).toEqual({ pct: 60, shareBelow: 50 });
  });

  it('hides participation below the cohort mid-rank 0.5', () => {
    const setup = participationSetup(['a'], ['b', 'c', 'd']);
    const input = makeInput({ dreps: ['a', 'b', 'c', 'd'].map((d) => drep(d)), ...setup });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.participation).toEqual({ voted: 6, eligible: 6, shareBelow: 75 });
    expect(payloads.get('b')?.participation).toBeNull();
  });

  it('hides speed with fewer than 5 usable votes and skips NULL and negative gaps', () => {
    const mk = (voter: string, usable: number) => {
      const actions: RecapAction[] = [];
      const votes: RecapVoteEvent[] = [];
      for (let i = 0; i < 10; i++) {
        const id = `${voter}-ga${i}`;
        const cast = T0 + (i + 1) * HOUR;
        // usable first, then 3 with a NULL submission, then the rest negative
        const submittedAtMs = i < usable ? T0 : i < usable + 3 ? null : cast + HOUR;
        actions.push(action(id, { submittedAtMs }));
        votes.push(vote(voter, id, { blockTimeMs: cast }));
      }
      return { actions, votes };
    };
    const a = mk('a', 4);
    const c = mk('c', 5);
    const slow = yearVotes('b', 10, 'b-ga', { blockTimeMs: T0 + 500 * HOUR });
    const slowActions = slow.map((v) => action(v.gaId, { submittedAtMs: T0 }));
    const input = makeInput({
      dreps: [drep('a'), drep('b'), drep('c')],
      votes: [...a.votes, ...c.votes, ...slow],
      actions: [...a.actions, ...c.actions, ...slowActions],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.speed).toBeNull();
    // c: gaps 1..5 hours only, the NULL and negative ones are left out
    expect(payloads.get('c')?.speed?.medianHours).toBe(3);
  });

  it('labels growth since March for a DRep registered in March', () => {
    const input = makeInput({
      dreps: [drep('a', { registeredEpoch: 112 })],
      votes: yearVotes('a', 10),
      power: [
        { drepId: 'a', epoch: 112, lovelace: 1_000n * ADA, delegators: 2 },
        { drepId: 'a', epoch: 150, lovelace: 2_000n * ADA, delegators: 5 },
      ],
    });
    const g = computeRecaps(input, NOW).payloads.get('a')?.growth;
    expect(g).toEqual({
      fromLovelace: '1000000000',
      toLovelace: '2000000000',
      growthPct: 100,
      series: ['1000000000', '2000000000'],
      sinceMonth: 'March',
      endMonth: 'September',
      delegatorDelta: 3,
    });
  });

  it('treats a start below 1,000 ada like a zero start and shows the ada gain', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 10)],
      power: [
        // Half an ada to 5M ada would read as an absurd percent or "Infinityx".
        { drepId: 'a', epoch: 100, lovelace: ADA / 2n, delegators: 1 },
        { drepId: 'a', epoch: 170, lovelace: 5_000_000n * ADA, delegators: 9 },
        { drepId: 'b', epoch: 100, lovelace: 999n * ADA, delegators: 1 },
        { drepId: 'b', epoch: 170, lovelace: 2_000n * ADA, delegators: 2 },
      ],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.growth?.growthPct).toBeNull();
    expect(payloads.get('a')?.growth?.endMonth).toBe('December');
    expect(payloads.get('a')?.summary.find((s) => s.key === 'growth')?.value).toBe('4999999500000');
    expect(payloads.get('b')?.growth?.growthPct).toBeNull();
  });

  it('hides growth below 1 ada or below 1 %', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b'), drep('c')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 10), ...yearVotes('c', 10)],
      power: [
        // Less than one ada gained from a zero start.
        { drepId: 'a', epoch: 100, lovelace: 0n, delegators: 0 },
        { drepId: 'a', epoch: 150, lovelace: ADA - 1n, delegators: 1 },
        // 0.5 % from a large start.
        { drepId: 'b', epoch: 100, lovelace: 1_000_000n * ADA, delegators: 5 },
        { drepId: 'b', epoch: 150, lovelace: 1_005_000n * ADA, delegators: 5 },
        // Exactly 1 % and exactly 1 ada from zero are shown.
        { drepId: 'c', epoch: 100, lovelace: 1_000n * ADA, delegators: 5 },
        { drepId: 'c', epoch: 150, lovelace: 1_010n * ADA, delegators: 5 },
      ],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.growth).toBeNull();
    expect(payloads.get('b')?.growth).toBeNull();
    expect(payloads.get('c')?.growth?.growthPct).toBe(1);
    const one = computeRecaps(
      makeInput({
        dreps: [drep('d')],
        votes: yearVotes('d', 10),
        power: [
          { drepId: 'd', epoch: 100, lovelace: 0n, delegators: 0 },
          { drepId: 'd', epoch: 150, lovelace: ADA, delegators: 1 },
        ],
      }),
      NOW,
    ).payloads.get('d');
    expect(one?.growth?.growthPct).toBeNull();
    expect(one?.summary.find((s) => s.key === 'growth')?.value).toBe('1000000');
  });

  it('shows growth from a zero start without a percent', () => {
    const input = makeInput({
      dreps: [drep('a')],
      votes: yearVotes('a', 10),
      power: [
        { drepId: 'a', epoch: 100, lovelace: 0n, delegators: 0 },
        { drepId: 'a', epoch: 150, lovelace: 500_000_000n, delegators: 4 },
      ],
    });
    const p = computeRecaps(input, NOW).payloads.get('a');
    expect(p?.growth?.growthPct).toBeNull();
    expect(p?.growth?.sinceMonth).toBeNull();
    expect(p?.growth?.toLovelace).toBe('500000000');
    // The raw gain in lovelace, the page prints it as "+500 ada".
    const stat = p?.summary.find((s) => s.key === 'growth');
    expect(stat?.value).toBe('500000000');
  });

  it('ignores a power row in an epoch that starts in 2027', () => {
    const input = makeInput({
      dreps: [drep('a')],
      votes: yearVotes('a', 10),
      power: [
        { drepId: 'a', epoch: 173, lovelace: 50n * ADA, delegators: 1 },
        { drepId: 'a', epoch: 100, lovelace: 100n * ADA, delegators: 1 },
        { drepId: 'a', epoch: 170, lovelace: 200n * ADA, delegators: 1 },
      ],
    });
    const g = computeRecaps(input, NOW).payloads.get('a')?.growth;
    expect(g?.toLovelace).toBe('200000000');
    expect(g?.series).toEqual(['100000000', '200000000']);
    expect(g?.endMonth).toBe('December');
  });

  it('counts a Dec 2025 vote on an action decided in Jan 2026 for participation', () => {
    const qualifyingActions = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, decidedEpoch: 101 }));
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      qualifyingActions,
      votes: [
        vote('a', 'q0', { blockTimeMs: YEAR_START_MS - 5 * DAY }),
        ...qualifyingActions.slice(1).map((q) => vote('a', q.id)),
        ...yearVotes('a', 10),
        ...yearVotes('b', 10),
      ],
    });
    const p = computeRecaps(input, NOW).payloads.get('a');
    expect(p?.participation).toEqual({ voted: 5, eligible: 5, shareBelow: 50 });
    // the Dec 2025 cast is not a 2026 vote, the four 2026 casts on q1..q4 are
    expect(p?.votes.total).toBe(14);
  });

  it('does not count a vote on a dropped action for participation', () => {
    const qualifyingActions = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, decidedEpoch: 110 }));
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      qualifyingActions,
      actions: [action('dropped', { status: 'dropped', decidedEpoch: 110 })],
      votes: [
        ...qualifyingActions.slice(0, 5).map((q) => vote('a', q.id)),
        vote('a', 'dropped'),
        ...yearVotes('a', 10),
        ...yearVotes('b', 10),
      ],
    });
    const p = computeRecaps(input, NOW).payloads.get('a');
    expect(p?.participation).toEqual({ voted: 5, eligible: 6, shareBelow: 50 });
  });

  it('gives no participation card below 5 eligible actions or with a NULL registered epoch', () => {
    const qualifyingActions = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, decidedEpoch: 101 + i }));
    const input = makeInput({
      dreps: [drep('a', { registeredEpoch: 103 }), drep('b', { registeredEpoch: null }), drep('c'), drep('d')],
      qualifyingActions,
      votes: [
        ...['a', 'b', 'c'].flatMap((d) => qualifyingActions.map((q) => vote(d, q.id))),
        ...['a', 'b', 'c', 'd'].flatMap((d) => yearVotes(d, 10)),
      ],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.participation).toBeNull();
    expect(payloads.get('b')?.participation).toBeNull();
    // only c and d have a value, so c ranks ahead of half of them
    expect(payloads.get('c')?.participation).toEqual({ voted: 6, eligible: 6, shareBelow: 50 });
  });

  it('hides participation when the printed strict share is below 50 even at a high mid-rank', () => {
    const setup = participationSetup(['a', 'b', 'c'], ['d']);
    const input = makeInput({ dreps: ['a', 'b', 'c', 'd'].map((d) => drep(d)), ...setup });
    const { payloads } = computeRecaps(input, NOW);
    // values [1, 1, 1, 0.5]: mid-rank of a is 0.625, strict share only 25
    expect(payloads.get('a')?.participation).toBeNull();
  });

  it('hides speed when the median is above the network median', () => {
    const slow = yearVotes('a', 10, 'a-ga', { blockTimeMs: T0 + 200 * HOUR });
    const fast = yearVotes('b', 10, 'b-ga', { blockTimeMs: T0 + HOUR });
    const actions = [...slow, ...fast].map((v) => action(v.gaId, { submittedAtMs: T0 }));
    const { payloads } = computeRecaps(makeInput({ dreps: [drep('a'), drep('b')], votes: [...slow, ...fast], actions }), NOW);
    expect(payloads.get('a')?.speed).toBeNull();
    expect(payloads.get('b')?.speed?.networkMedianHours).toBe(100.5);
  });

  it('gives no treasury card without a withdrawal vote', () => {
    const tw = Array.from({ length: 7 }, (_, i) =>
      action(`b-ga${i}`, { type: 'TreasuryWithdrawals', withdrawalLovelace: BigInt((i + 1) * 1_000_000) }),
    );
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 10), vote('b', 'b-ga6', { vote: 'No', blockTimeMs: T0 + DAY })],
      actions: tw,
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.treasury).toBeNull();
    const rows = payloads.get('b')?.treasury?.rows ?? [];
    expect(rows.map((r) => r.lovelace)).toEqual(['7000000', '6000000', '5000000', '4000000', '3000000', '2000000']);
    expect(rows[0]).toEqual({ gaId: 'b-ga6', title: 'Title b-ga6', lovelace: '7000000', vote: 'No' });
  });

  it('omits delegatorDelta when either end is null', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 10)],
      power: [
        { drepId: 'a', epoch: 100, lovelace: 1n * ADA, delegators: null },
        { drepId: 'a', epoch: 150, lovelace: 2n * ADA, delegators: 10 },
        { drepId: 'b', epoch: 100, lovelace: 1n * ADA, delegators: 3 },
        { drepId: 'b', epoch: 150, lovelace: 2n * ADA, delegators: null },
      ],
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.growth?.delegatorDelta).toBeNull();
    expect(payloads.get('b')?.growth?.delegatorDelta).toBeNull();
  });

  it('drops the community card with fewer than 3 posts and no badges', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b'), drep('c')],
      votes: [...yearVotes('a', 10), ...yearVotes('b', 10), ...yearVotes('c', 10)],
      posts: new Map([
        ['a', { posts: 2, upvotes: 9 }],
        ['b', { posts: 2, upvotes: 9 }],
        ['c', { posts: 3, upvotes: 7 }],
      ]),
      badges: new Map([['b', [{ id: 'first-post', tier: 0 }]]]),
    });
    const { payloads } = computeRecaps(input, NOW);
    expect(payloads.get('a')?.community).toBeNull();
    expect(payloads.get('b')?.community).toEqual({ posts: 0, upvotes: 0, badges: [{ id: 'first-post', tier: 0 }] });
    expect(payloads.get('c')?.community).toEqual({ posts: 3, upvotes: 7, badges: [] });
    expect(payloads.get('b')?.summary.map((s) => s.key)).toEqual(['votes']);
    expect(payloads.get('c')?.summary.map((s) => s.key)).toEqual(['votes', 'posts']);
  });

  it('takes at most four summary stats in the fixed order from shown cards', () => {
    const input = makeInput({
      dreps: [drep('a'), drep('b')],
      votes: [
        ...yearVotes('a', 10, 'a-ga', { hasRationale: true }),
        vote('a', 'tw', { vote: 'No' }),
        ...yearVotes('b', 12),
      ],
      actions: [action('tw', { type: 'TreasuryWithdrawals', withdrawalLovelace: 25_000_000_000_000n })],
      power: [
        { drepId: 'a', epoch: 100, lovelace: 10_000n * ADA, delegators: 1 },
        { drepId: 'a', epoch: 150, lovelace: 15_000n * ADA, delegators: 2 },
      ],
      posts: new Map([['a', { posts: 4, upvotes: 1 }]]),
    });
    const { payloads } = computeRecaps(input, NOW);
    const a = payloads.get('a');
    // Raw values only, the page formats them like the cards.
    expect(a?.summary).toEqual([
      { key: 'votes', value: 11 },
      { key: 'rationale', value: 90 },
      { key: 'growth', value: 50 },
      { key: 'treasury', value: '25000000000000' },
    ]);
    expect(payloads.get('b')?.summary).toEqual([{ key: 'votes', value: 12 }]);
  });

  it('handles a cohort of two DReps (preprod) without throwing, with empty dimensions', () => {
    const input = makeInput({
      dreps: [drep('drep1abcdefghijklmnopqrstuvwxyz', { name: null }), drep('b')],
      votes: [...yearVotes('drep1abcdefghijklmnopqrstuvwxyz', 10, 'x'), ...yearVotes('b', 10)],
    });
    const { cohort, payloads } = computeRecaps(input, NOW);
    expect(cohort).toHaveLength(2);
    const p = payloads.get('drep1abcdefghijklmnopqrstuvwxyz');
    expect(p?.name).toBe('drep1abcd...stuvwxyz');
    expect(p).toMatchObject({
      participation: null,
      rationale: null,
      speed: null,
      treasury: null,
      growth: null,
      community: null,
    });
    expect(p?.summary).toEqual([{ key: 'votes', value: 10 }]);
    expect(() => JSON.stringify(p)).not.toThrow();
  });
});
