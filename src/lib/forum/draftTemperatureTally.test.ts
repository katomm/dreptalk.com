import { describe, it, expect } from 'vitest';
import { tallyTemperature } from './draftTemperatureTally.js';

const ADA = 1_000_000;

describe('tallyTemperature', () => {
  it('weights DReps by power and sets them against the active stake', () => {
    const t = tallyTemperature(
      [
        { voterRole: 'drep', voterId: 'drep1a', stance: 'support' },
        { voterRole: 'drep', voterId: 'drep1b', stance: 'oppose' },
        { voterRole: 'drep', voterId: 'drep1c', stance: 'support' },
        { voterRole: 'spo', voterId: 'pool1x', stance: 'neutral' },
        { voterRole: 'cc', voterId: 'cc1', stance: 'support' },
      ],
      new Map([
        ['drep1a', 30 * ADA],
        ['drep1b', 10 * ADA],
        ['drep1c', 20 * ADA],
      ]),
      600 * ADA,
    );
    expect(t.drepPower).toEqual({ support: 50 * ADA, neutral: 0, oppose: 10 * ADA });
    expect(t.drepCount).toEqual({ support: 2, neutral: 0, oppose: 1 });
    expect(t.drepSharePct.support).toBeCloseTo(83.33, 1);
    expect(t.respondedSharePct).toBeCloseTo(10, 5);
    expect(t.spoCount).toEqual({ support: 0, neutral: 1, oppose: 0 });
    expect(t.ccCount).toEqual({ support: 1, neutral: 0, oppose: 0 });
    expect(t.dreps.map((d) => d.drepId)).toEqual(['drep1a', 'drep1c', 'drep1b']);
    expect(t.total).toBe(5);
  });

  it('counts a DRep without known power with zero weight', () => {
    const t = tallyTemperature([{ voterRole: 'drep', voterId: 'drep1new', stance: 'support' }], new Map(), 100);
    expect(t.drepCount.support).toBe(1);
    expect(t.drepPower.support).toBe(0);
    expect(t.drepSharePct.support).toBe(0);
    expect(t.respondedSharePct).toBe(0);
  });

  it('has no responded share without an active stake total', () => {
    expect(tallyTemperature([], new Map(), null).respondedSharePct).toBeNull();
    expect(tallyTemperature([], new Map(), 0).respondedSharePct).toBeNull();
  });

  it('is empty without answers', () => {
    const t = tallyTemperature([], new Map(), 100);
    expect(t.total).toBe(0);
    expect(t.dreps).toEqual([]);
  });
});
