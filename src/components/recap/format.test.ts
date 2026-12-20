import { describe, expect, it } from 'vitest';
import { adaShort, durationText, keepUnits, NBSP, pct } from './format.js';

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
