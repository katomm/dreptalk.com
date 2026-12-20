import { describe, expect, it } from 'vitest';
import type { RecapPayload } from '@/lib/recap/types.js';
import { adaShort, durationText, growthText, keepUnits, NBSP, pct, summaryStat } from './format.js';

describe('number and unit spacing', () => {
  it('joins a percentage to its sign with a non-breaking space', () => {
    expect(pct(69)).toBe(`69${NBSP}%`);
  });

  it('joins amounts and durations to their units', () => {
    expect(adaShort(120_000_000)).toBe(`120M${NBSP}ada`);
    expect(durationText(240)).toBe(`10.0${NBSP}days`);
    expect(durationText(5)).toBe(`5${NBSP}hours`);
  });

  it('fixes the spacing in stored or shared copy', () => {
    expect(keepUnits('Added a rationale more often than 88 % of DReps.')).toBe(`Added a rationale more often than 88${NBSP}% of DReps.`);
    expect(keepUnits('31 h')).toBe(`31${NBSP}h`);
    expect(keepUnits('25M ada')).toBe(`25M${NBSP}ada`);
    expect(keepUnits('10 days and 3 min')).toBe(`10${NBSP}days and 3${NBSP}min`);
    expect(keepUnits('38 of 40')).toBe('38 of 40');
  });
});

describe('growth headline', () => {
  it('prints a percent below +100 %, a multiplier from there, and the ada gain for a string', () => {
    expect(growthText(50)).toBe(`+50${NBSP}%`);
    expect(growthText(1)).toBe(`+1${NBSP}%`);
    expect(growthText(150)).toBe('2.5x');
    expect(growthText(100)).toBe('2.0x');
    expect(growthText('500000000')).toBe(`+500${NBSP}ada`);
    expect(growthText('4999999500000')).toBe(`+5M${NBSP}ada`);
  });
});

describe('durations', () => {
  it('prints minutes exactly from hours with three decimals', () => {
    expect(durationText(0.133)).toBe(`8${NBSP}minutes`);
    expect(durationText(0.033)).toBe(`2${NBSP}minutes`);
    expect(durationText(0.017)).toBe(`1${NBSP}minute`);
  });
});

describe('summary stats', () => {
  const p = {
    participation: { voted: 38, eligible: 40, shareBelow: 81 },
  } as RecapPayload;

  it('formats raw values with the card formatters and labels them', () => {
    expect(summaryStat({ key: 'votes', value: 42 }, p)).toEqual({ value: '42', label: 'votes cast' });
    expect(summaryStat({ key: 'participation', value: 38 }, p)).toEqual({ value: '38 of 40', label: 'decided actions voted on' });
    expect(summaryStat({ key: 'rationale', value: 90 }, p)).toEqual({ value: pct(90), label: 'votes with a rationale' });
    // 60 hours is 2.5 days on the speed card, so it is here too.
    expect(summaryStat({ key: 'speed', value: 60 }, p)).toEqual({ value: durationText(60), label: 'typical time to vote' });
    expect(durationText(60)).toBe(`2.5${NBSP}days`);
    expect(summaryStat({ key: 'growth', value: 150 }, p)).toEqual({ value: '2.5x', label: 'voting power growth' });
    expect(summaryStat({ key: 'treasury', value: '25000000000000' }, p)).toEqual({ value: `25M${NBSP}ada`, label: 'largest withdrawal voted on' });
    expect(summaryStat({ key: 'posts', value: 5 }, p)).toEqual({ value: '5', label: 'posts on DRepTalk' });
  });
});
