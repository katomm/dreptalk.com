import { describe, expect, it } from 'vitest';
import { ARCHETYPE_COPY, ARCHETYPE_GROUPS, ARCHETYPE_WEIGHTS, assignArchetypes, dimensionValues } from './archetype.js';
import { computeRecaps } from './compute.js';
import type { ArchetypeId, RecapAction, RecapInput, RecapVoteEvent } from './types.js';
import { YEAR_START_MS } from './year.js';

const DAY = 86_400_000;
const T0 = YEAR_START_MS + 10 * DAY;

function action(id: string, over: Partial<RecapAction> = {}): RecapAction {
  return { id, type: 'ParameterChange', status: 'active', submittedAtMs: null, decidedEpoch: null, withdrawalLovelace: null, title: null, ...over };
}

function vote(voterId: string, gaId: string, over: Partial<RecapVoteEvent> = {}): RecapVoteEvent {
  return { gaId, voterId, vote: 'Yes', blockTimeMs: T0, hasRationale: false, ...over };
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
    epochStartMs: (epoch) => YEAR_START_MS + (epoch - 100) * 5 * DAY,
    ...over,
  };
}

// One dimension map from [drepId, value] pairs.
function dim(entries: [string, number][]): Map<string, number> {
  return new Map(entries);
}

describe('dimensionValues', () => {
  it('a rationale-only anchor change is not a Rethinker change', () => {
    const votes = ['a1', 'a2', 'a3'].flatMap((ga) => [
      vote('d1', ga, { blockTimeMs: T0 }),
      vote('d1', ga, { blockTimeMs: T0 + DAY, hasRationale: true }),
    ]);
    const values = dimensionValues(makeInput({ votes }), ['d1']);
    expect(values.get('rethinker')?.has('d1')).toBe(false);
  });

  it('a Dec 2025 vote changed in Jan 2026 counts one Rethinker change', () => {
    const dec = YEAR_START_MS - 4 * DAY;
    const jan = YEAR_START_MS + 4 * DAY;
    const votes = [
      // One change dated by the later cast in Jan 2026.
      vote('d1', 'a1', { vote: 'Yes', blockTimeMs: dec }),
      vote('d1', 'a1', { vote: 'No', blockTimeMs: jan }),
      // A change inside Dec 2025 does not count.
      vote('d1', 'a2', { vote: 'Yes', blockTimeMs: dec - DAY }),
      vote('d1', 'a2', { vote: 'No', blockTimeMs: dec }),
      // A second 2026 change reaches the minimum of 2.
      vote('d1', 'a3', { vote: 'No', blockTimeMs: T0 }),
      vote('d1', 'a3', { vote: 'Abstain', blockTimeMs: T0 + DAY }),
    ];
    expect(dimensionValues(makeInput({ votes }), ['d1']).get('rethinker')?.get('d1')).toBe(2);
    // Without the Jan change only one 2026 change is left, below the minimum.
    const withoutJan = votes.filter((v) => !(v.gaId === 'a1' && v.blockTimeMs === jan));
    expect(dimensionValues(makeInput({ votes: withoutJan }), ['d1']).get('rethinker')?.has('d1')).toBe(false);
  });

  it('counts the same Rethinker changes whatever the input order of casts at the same time', () => {
    const votes = ['a1', 'a2'].flatMap((ga) => [
      vote('d1', ga, { vote: 'Yes', blockTimeMs: T0 }),
      vote('d1', ga, { vote: 'No', blockTimeMs: T0 + DAY }),
      vote('d1', ga, { vote: 'Yes', blockTimeMs: T0 + DAY }),
    ]);
    const forward = dimensionValues(makeInput({ votes }), ['d1']).get('rethinker')?.get('d1');
    const backward = dimensionValues(makeInput({ votes: [...votes].reverse() }), ['d1']).get('rethinker')?.get('d1');
    expect(forward).toBe(backward);
  });

  it('a majority decided by votes of non-cohort DReps still counts for Independent', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `a${i}`);
    const votes = [
      ...ids.map((ga) => vote('d1', ga, { vote: 'Yes' })),
      // Two DReps outside the cohort vote No, so the majority is No.
      ...ids.flatMap((ga) => [vote('x1', ga, { vote: 'No' }), vote('x2', ga, { vote: 'No' })]),
    ];
    expect(dimensionValues(makeInput({ votes }), ['d1']).get('independent')?.get('d1')).toBe(1);
  });

  it('ties in the majority are left out for Independent', () => {
    const ids = Array.from({ length: 11 }, (_, i) => `a${i}`);
    const votes = [
      ...ids.map((ga) => vote('d1', ga, { vote: 'Yes' })),
      // a0 is a tie (d1 Yes, x1 No) and is left out, the rest have a No majority.
      vote('x1', 'a0', { vote: 'No' }),
      ...ids.slice(1).flatMap((ga) => [vote('x1', ga, { vote: 'No' }), vote('x2', ga, { vote: 'No' })]),
    ];
    expect(dimensionValues(makeInput({ votes }), ['d1']).get('independent')?.get('d1')).toBe(1);
    // With a tie on a second action only 9 votes are left, below the minimum.
    const twoTies = votes.filter((v) => !(v.gaId === 'a1' && v.voterId === 'x2'));
    expect(dimensionValues(makeInput({ votes: twoTies }), ['d1']).get('independent')?.has('d1')).toBe(false);
  });

  it('dropped actions do not count for In Sync', () => {
    const passed = Array.from({ length: 9 }, (_, i) => action(`p${i}`, { status: 'enacted' }));
    const dropped = Array.from({ length: 5 }, (_, i) => action(`x${i}`, { status: 'dropped' }));
    const info = action('i0', { type: 'InfoAction', status: 'closed' });
    const actions = [...passed, ...dropped, info];
    const votes = actions.map((a) => vote('d1', a.id, { vote: 'Yes' }));
    // 9 passed votes, the dropped and info votes do not reach the minimum of 10.
    expect(dimensionValues(makeInput({ votes, actions }), ['d1']).get('in-sync')?.has('d1')).toBe(false);
    const expired = action('e0', { status: 'expired' });
    const more = makeInput({ votes: [...votes, vote('d1', 'e0', { vote: 'Yes' })], actions: [...actions, expired] });
    // 9 Yes on passed match, 1 Yes on expired does not.
    expect(dimensionValues(more, ['d1']).get('in-sync')?.get('d1')).toBeCloseTo(0.9);
  });

  it('gives Treasury Guardian, Deliberator and Early Bird values only above their minimums', () => {
    const tw = Array.from({ length: 5 }, (_, i) =>
      action(`t${i}`, { type: 'TreasuryWithdrawals', submittedAtMs: T0 - (i + 1) * 3_600_000 }),
    );
    const votes = tw.map((a, i) => vote('d1', a.id, { vote: i < 2 ? 'No' : 'Yes' }));
    const input = makeInput({
      votes: [...votes, vote('d2', 't0', { vote: 'No' })],
      actions: tw,
      rationaleWords: new Map([
        ['d1', { count: 5, words: 1000 }],
        ['d2', { count: 4, words: 4000 }],
      ]),
    });
    const values = dimensionValues(input, ['d1', 'd2']);
    expect(values.get('treasury-guardian')?.get('d1')).toBeCloseTo(0.4);
    expect(values.get('treasury-guardian')?.has('d2')).toBe(false);
    expect(values.get('deliberator')?.get('d1')).toBe(200);
    expect(values.get('deliberator')?.has('d2')).toBe(false);
    expect(values.get('early-bird')?.get('d1')).toBe(-3);
    expect(values.get('early-bird')?.has('d2')).toBe(false);
    expect(values.get('builder')?.get('d1')).toBeCloseTo(0.6);
    expect(values.get('explainer')?.get('d2')).toBe(0);
  });
});

describe('assignArchetypes', () => {
  it('weighted builder loses a 0.95 mid-rank tie against a 0.9 other dimension', () => {
    expect(ARCHETYPE_WEIGHTS.builder).toBe(0.92);
    // d1 is the unique top of 10 builder values (mid-rank 0.95) and of 5 explainer values (0.9).
    const builder = dim(Array.from({ length: 10 }, (_, i) => [`d${i + 1}`, i === 0 ? 1 : 0.1 * i] as [string, number]));
    const explainer = dim(Array.from({ length: 5 }, (_, i) => [`d${i + 1}`, i === 0 ? 1 : 0.1 * i] as [string, number]));
    const result = assignArchetypes(new Map<ArchetypeId, Map<string, number>>([['builder', builder], ['explainer', explainer]]));
    expect(result.get('d1')?.id).toBe('explainer');
  });

  it('breaks an exact tie towards the archetype with fewer DReps', () => {
    // d1 ties at mid-rank 0.75 in In Sync and Explainer. Untied, d2 and d3 go to In Sync
    // and d4 to Explainer, so Explainer has fewer DReps and takes d1.
    const sync = dim([['d1', 2], ['d2', 2], ['d3', 1], ['d4', 0.5]]);
    const explainer = dim([['d1', 1], ['d4', 0.5]]);
    const result = assignArchetypes(new Map<ArchetypeId, Map<string, number>>([['in-sync', sync], ['explainer', explainer]]));
    expect(result.get('d2')?.id).toBe('in-sync');
    expect(result.get('d3')?.id).toBe('in-sync');
    expect(result.get('d4')?.id).toBe('explainer');
    expect(result.get('d1')?.id).toBe('explainer');
  });

  it('shareBelow is null under 50 and the why line has no number', () => {
    // d1 has the lowest of 4 builder values and is alone elsewhere: no dimension puts it ahead.
    const builder = dim([['d1', 0.5], ['d2', 1], ['d3', 2], ['d4', 3]]);
    const result = assignArchetypes(new Map<ArchetypeId, Map<string, number>>([['builder', builder]]));
    const a = result.get('d1');
    expect(a?.shareBelow).toBeNull();
    const why = ARCHETYPE_COPY.builder.why(a?.shareBelow ?? null, ARCHETYPE_GROUPS.builder);
    expect(why).not.toMatch(/\d/);
    expect(result.get('d3')?.shareBelow).toBe(50);
    expect(ARCHETYPE_COPY.builder.why(50, 'DReps')).toBe('Voted Yes more often than 50 % of DReps.');
  });

  it('the group names the cohort, the participation group or the qualifying subset', () => {
    expect(ARCHETYPE_GROUPS.builder).toBe('DReps with 10 or more votes in 2026');
    expect(ARCHETYPE_GROUPS.explainer).toBe('DReps with 10 or more votes in 2026');
    expect(ARCHETYPE_GROUPS.independent).toBe('DReps with 10 or more Yes or No votes on contested actions in 2026');
    expect(ARCHETYPE_GROUPS['ever-present']).toBe('DReps with 10 or more votes and 5 or more decided actions in 2026');
    expect(ARCHETYPE_GROUPS['treasury-guardian']).toBe('DReps with 5 or more withdrawal votes');
    expect(ARCHETYPE_GROUPS.deliberator).toBe('DReps with 5 or more rationales on DRepTalk');
    expect(ARCHETYPE_GROUPS.rethinker).toBe('DReps with 2 or more vote changes');
    // The result carries no group text, it is derived from the id at render time.
    const a = assignArchetypes(new Map<ArchetypeId, Map<string, number>>([['builder', dim([['d1', 1]])]])).get('d1');
    expect(a).toEqual({ id: 'builder', shareBelow: null });
  });

  it('a zero never wins Builder, Explainer, Independent or Treasury Guardian but still counts in the share', () => {
    for (const id of ['builder', 'explainer', 'independent', 'treasury-guardian'] as ArchetypeId[]) {
      const result = assignArchetypes(new Map<ArchetypeId, Map<string, number>>([[id, dim([['d0', 0], ['d1', 1]])]]));
      expect(result.has('d0')).toBe(false);
      // d1 is ahead of the zero, so 50 % of the group lies below it.
      expect(result.get('d1')).toEqual({ id, shareBelow: 50 });
    }
  });

  it('has copy for every archetype with the exact names', () => {
    expect(Object.values(ARCHETYPE_COPY).map((c) => c.name)).toEqual([
      'The Builder',
      'The Early Bird',
      'In Sync',
      'The Ever-Present',
      'The Independent',
      'The Explainer',
      'The Treasury Guardian',
      'The Rethinker',
      'The Deliberator',
    ]);
    for (const c of Object.values(ARCHETYPE_COPY)) {
      for (const text of [c.line, c.why(80, 'DReps'), c.why(null, 'DReps')]) {
        expect(text).not.toMatch(/[;\u2013\u2014]/);
        expect(text).not.toMatch(/ADA/);
      }
    }
  });
});

describe('computeRecaps archetype', () => {
  it('assigns Ever-Present from the raw participation value', () => {
    const qualifyingActions = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, decidedEpoch: 110 }));
    const ids = ['d1', 'd2', 'd3', 'd4'];
    // Everyone votes Yes with no rationale on 10 own actions, so builder and explainer tie for all.
    const votes = ids.flatMap((d) => Array.from({ length: 10 }, (_, i) => vote(d, `${d}-ga${i}`)));
    // d1 voted on every qualifying action, the others on none.
    votes.push(...qualifyingActions.map((q) => vote('d1', q.id, { blockTimeMs: YEAR_START_MS - DAY })));
    const input = makeInput({
      dreps: ids.map((drepId) => ({ drepId, name: drepId, slug: null, registeredEpoch: 100, listed: true, registered: true })),
      votes,
      qualifyingActions,
    });
    const { payloads } = computeRecaps(input, T0);
    expect(payloads.get('d1')?.archetype).toEqual({ id: 'ever-present', shareBelow: 75 });
  });

  it('an abstain-only DRep without rationales is not Explainer, Builder or Treasury Guardian', () => {
    const tw = Array.from({ length: 5 }, (_, i) => action(`t${i}`, { type: 'TreasuryWithdrawals' }));
    const other = Array.from({ length: 5 }, (_, i) => action(`o${i}`));
    const actions = [...tw, ...other];
    // d1 abstains on everything without a reason. d2 votes Yes with reasons.
    const votes = [
      ...actions.map((a) => vote('d1', a.id, { vote: 'Abstain' })),
      ...actions.map((a) => vote('d2', a.id, { vote: 'Yes', hasRationale: true })),
    ];
    const input = makeInput({
      dreps: ['d1', 'd2'].map((drepId) => ({ drepId, name: drepId, slug: null, registeredEpoch: null, listed: true, registered: true })),
      votes,
      actions,
    });
    const { payloads } = computeRecaps(input, T0);
    const d1 = payloads.get('d1')?.archetype;
    expect(['explainer', 'builder', 'treasury-guardian']).not.toContain(d1?.id);
    // Left in no dimension, d1 gets Ever-Present with the neutral why line.
    expect(d1).toEqual({ id: 'ever-present', shareBelow: null });
    expect(ARCHETYPE_COPY['ever-present'].why(null, ARCHETYPE_GROUPS['ever-present'])).not.toMatch(/\d/);
  });
});
