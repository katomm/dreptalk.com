import { describe, expect, it } from 'vitest';
import { midRank, strictShareBelow } from './rank.js';

describe('recap ranks', () => {
  it('counts half of the ties below for the mid-rank', () => {
    expect(midRank([1, 2, 2, 3], 2)).toBe(0.5);
  });

  it('gives the floored percent strictly below', () => {
    expect(strictShareBelow([1, 2, 2, 3], 2)).toBe(25);
    expect(strictShareBelow([100, 100, 100, 90], 100)).toBe(25);
  });

  it('returns 0 for an empty list', () => {
    expect(midRank([], 1)).toBe(0);
    expect(strictShareBelow([], 1)).toBe(0);
  });
});
