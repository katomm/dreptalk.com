import { describe, it, expect } from 'vitest';
import { assembleTrendInputs, votingEndEpoch, classificationEndEpoch, type TrendAssemblyInputs } from './voteTrendAssembly.js';
import { resolveNetwork, epochStartUnix } from '@/lib/config/network.js';
import type { TrendVoteRow } from '@/lib/db/drepVotes.js';
import type { CcVote } from '@/lib/koios/corrections.js';
import type { CommitteeMemberTerm } from '@/lib/koios/committeeTimeline.js';

const cfg = resolveNetwork('preprod');

const action = (over: Partial<TrendAssemblyInputs['action']> = {}): TrendAssemblyInputs['action'] => ({
  status: 'closed',
  submittedEpoch: 10,
  expiryEpoch: 20,
  decidedEpoch: 15,
  ratifiedEpoch: null,
  drepYesPct: 60,
  spoYesPct: 70,
  ccYesPct: 80,
  ...over,
});

const voteRow = (over: Partial<TrendVoteRow> = {}): TrendVoteRow => ({
  voter_role: 'DRep',
  voter_id: 'drep1',
  block_time: epochStartUnix(11, cfg),
  vote: 'Yes',
  voted_power: 100,
  ...over,
});

const member = (over: Partial<CommitteeMemberTerm> = {}): CommitteeMemberTerm => ({
  coldKeyHex: 'cold1',
  versionFrom: 0,
  versionTo: null,
  termExpiration: 100,
  authorizedFrom: 0,
  resignedAt: null,
  ...over,
});

describe('assembleTrendInputs', () => {
  it('uses epoch-start bounds for the window when both epochs are present', () => {
    const result = assembleTrendInputs({
      action: action(),
      trendRows: [voteRow()],
      ccVotes: [],
      committee: { members: [], hotToCold: new Map() },
      cfg,
    });
    expect(result.window.start).toBe(epochStartUnix(10, cfg));
    expect(result.window.end).toBe(epochStartUnix(15, cfg));
  });

  it('clamps the window end to the expiry epoch when the decision epoch is later', () => {
    // An enacted action can carry a decision epoch one past its expiry (enactment,
    // not ratification). Voting still ended at the start of the expiry epoch, so the
    // window must not stretch to the later epoch.
    const result = assembleTrendInputs({
      action: action({ decidedEpoch: 21, expiryEpoch: 20 }),
      trendRows: [voteRow()],
      ccVotes: [],
      committee: { members: [], hotToCold: new Map() },
      cfg,
    });
    expect(result.window.end).toBe(epochStartUnix(20, cfg));
  });

  it('falls back to the span of observed vote times when submittedEpoch is absent', () => {
    const earliestVote = epochStartUnix(10, cfg) + 1000;
    const latestVote = epochStartUnix(10, cfg) + 9000;
    const result = assembleTrendInputs({
      action: action({ submittedEpoch: null, decidedEpoch: null, expiryEpoch: null }),
      trendRows: [
        voteRow({ block_time: earliestVote }),
        voteRow({ block_time: latestVote, voter_id: 'drep2' }),
      ],
      ccVotes: [{ hotKeyHex: 'hot1', vote: 'Yes', blockTime: latestVote - 500 } satisfies CcVote],
      committee: { members: [], hotToCold: new Map() },
      cfg,
    });
    // Must span the observed vote times, not collapse to the {start:0, end:1} teaser bug.
    expect(result.window.start).toBe(earliestVote);
    expect(result.window.end).toBe(latestVote);
    expect(result.window.end).toBeGreaterThan(result.window.start);
  });

  it('computes body weights and ccSize for a small fixture', () => {
    const decidedEpoch = 15;
    const hotToCold = new Map([['hot1', 'cold1'], ['hot2', 'cold2']]);
    const members = [member({ coldKeyHex: 'cold1' }), member({ coldKeyHex: 'cold2' })];
    const ccVotes: CcVote[] = [
      { hotKeyHex: 'hot1', vote: 'Yes', blockTime: epochStartUnix(12, cfg) },
      { hotKeyHex: 'hot2', vote: 'No', blockTime: epochStartUnix(12, cfg) },
    ];
    const trendRows: TrendVoteRow[] = [
      voteRow({ voter_role: 'DRep', voted_power: 30, block_time: epochStartUnix(11, cfg) }),
      voteRow({ voter_role: 'DRep', voted_power: 70, voter_id: 'drep2', block_time: epochStartUnix(12, cfg) }),
      voteRow({ voter_role: 'SPO', voted_power: 40, voter_id: 'pool1', block_time: epochStartUnix(13, cfg) }),
    ];

    const result = assembleTrendInputs({
      action: action({ decidedEpoch }),
      trendRows,
      ccVotes,
      committee: { members, hotToCold },
      cfg,
    });

    expect(result.ccSize).toBe(2);
    expect(result.inputs.find((b) => b.key === 'CC')!.yesVotes).toHaveLength(1);

    const drep = result.inputs.find((b) => b.key === 'DRep')!;
    expect(drep.yesVotes).toHaveLength(2);
    expect(drep.yesVotes.reduce((s, v) => s + v.weight, 0)).toBe(100);
    expect(drep.finalPct).toBe(60);
    expect(drep.thresholdPct).toBeNull();
    expect(drep.finalLabel).toBe('');

    const spo = result.inputs.find((b) => b.key === 'SPO')!;
    expect(spo.yesVotes).toHaveLength(1);
    expect(spo.yesVotes[0].weight).toBe(40);

    const cc = result.inputs.find((b) => b.key === 'CC')!;
    expect(cc.yesVotes).toHaveLength(1);
    expect(cc.yesVotes[0].weight).toBe(1);
  });

  it('keeps the full window on the axis but stops the line at nowSec for an active action', () => {
    const nowSec = epochStartUnix(15, cfg);
    const result = assembleTrendInputs({
      // Active: not decided, expiry epoch 20 is still in the future relative to now.
      action: action({ decidedEpoch: null, expiryEpoch: 20 }),
      trendRows: [voteRow()],
      ccVotes: [],
      committee: { members: [], hotToCold: new Map() },
      cfg,
      nowSec,
    });
    // Axis domain spans to the expiry epoch, the deadline stays visible on the right.
    expect(result.window.end).toBe(epochStartUnix(20, cfg));
    // The line stops at now, not the future expiry.
    expect(result.lineEnd).toBe(nowSec);
    expect(result.lineEnd).toBeLessThan(result.window.end);
  });

  it('has lineEnd equal to the window end for a terminal action even with nowSec set', () => {
    const result = assembleTrendInputs({
      action: action({ decidedEpoch: 15 }),
      trendRows: [voteRow()],
      ccVotes: [],
      committee: { members: [], hotToCold: new Map() },
      cfg,
      nowSec: epochStartUnix(30, cfg), // well after the decision epoch
    });
    expect(result.window.end).toBe(epochStartUnix(15, cfg));
    expect(result.lineEnd).toBe(epochStartUnix(15, cfg));
  });
});

describe('votingEndEpoch', () => {
  it('uses the decision epoch when it is within the voting window', () => {
    expect(votingEndEpoch(15, 20)).toBe(15);
  });

  it('clamps an enactment-epoch decision back to the expiry epoch', () => {
    expect(votingEndEpoch(21, 20)).toBe(20);
  });

  it('falls back to the expiry epoch when there is no decision epoch', () => {
    expect(votingEndEpoch(null, 20)).toBe(20);
  });

  it('keeps a bare decision epoch when the expiry is unknown', () => {
    expect(votingEndEpoch(15, null)).toBe(15);
  });

  it('is null when neither epoch is known', () => {
    expect(votingEndEpoch(null, null)).toBeNull();
  });
});

describe('ratification epoch', () => {
  // An enacted action's decidedEpoch is the enactment epoch, one or more past
  // ratification. Selecting the committee at that later epoch can pick up a
  // membership change made after the tally froze.
  it('classifies against ratified_epoch when it is known', () => {
    expect(classificationEndEpoch({ status: 'enacted', decidedEpoch: 18, ratifiedEpoch: 15, expiryEpoch: 20 })).toBe(15);
  });

  it('falls back to the decided-1 approximation for pre-0093 rows', () => {
    expect(classificationEndEpoch({ status: 'enacted', decidedEpoch: 18, ratifiedEpoch: null, expiryEpoch: 20 })).toBe(17);
  });

  it('uses ratified_epoch as-is while still ratified', () => {
    expect(classificationEndEpoch({ status: 'ratified', decidedEpoch: 15, ratifiedEpoch: 15, expiryEpoch: 20 })).toBe(15);
  });
});

describe('classificationEndEpoch', () => {
  it('adjusts an enacted actions decided epoch back to the ratification epoch before the min', () => {
    expect(classificationEndEpoch({ status: 'enacted', decidedEpoch: 602, expiryEpoch: 605 })).toBe(601);
  });

  it('leaves an expired actions min unchanged', () => {
    expect(classificationEndEpoch({ status: 'expired', decidedEpoch: 602, expiryEpoch: 605 })).toBe(602);
  });

  it('leaves a closed actions min unchanged', () => {
    expect(classificationEndEpoch({ status: 'closed', decidedEpoch: 602, expiryEpoch: 605 })).toBe(602);
  });

  it('leaves an enacted action with a null decided epoch unchanged', () => {
    expect(classificationEndEpoch({ status: 'enacted', decidedEpoch: null, expiryEpoch: 605 })).toBe(605);
  });
});

describe('explicit no share', () => {
  const base = {
    trendRows: [
      voteRow({ voter_id: 'a', vote: 'Yes', voted_power: 30 }),
      voteRow({ voter_id: 'b', vote: 'No', voted_power: 10 }),
    ],
    ccVotes: [],
    committee: { members: [], hotToCold: new Map() },
    cfg,
  };

  it('uses the tally buckets: active no over active yes plus the whole no side', () => {
    const r = assembleTrendInputs({
      ...base,
      action: action({ type: 'TreasuryWithdrawals', drepYesPower: 20, drepNoPower: 10, drepNoSidePower: '80' }),
    });
    // 10 / (20 + 80): the 70 that never voted stays out of the no share.
    expect(r.inputs[0].noFinalPct).toBeCloseTo(10);
    expect(r.inputs[0].noVotes).toEqual([{ blockTime: epochStartUnix(11, cfg), weight: 10 }]);
  });

  it('falls back to the voters own power ratio without buckets', () => {
    const r = assembleTrendInputs({ ...base, action: action({ drepYesPct: 60 }) });
    expect(r.inputs[0].noFinalPct).toBeCloseTo(20);
  });

  it('gives no share when neither buckets nor yes weight exist', () => {
    const r = assembleTrendInputs({ ...base, trendRows: [voteRow({ vote: 'No' })], action: action() });
    expect(r.inputs[0].noFinalPct).toBeNull();
  });
});
