import { describe, expect, it } from 'vitest';
import { badgeSplit } from './badges.js';
import { groupIdString } from './ids.js';
import { shortGroupId } from './view.js';

const g = (i: number, name: string | null) => ({
  groupId: groupIdString({ txHash: String(i).repeat(64).slice(0, 64), index: 0 }),
  name,
  image: null,
});

describe('badgeSplit', () => {
  it('shows up to two groups and counts the rest', () => {
    const r = badgeSplit([g(1, 'A'), g(2, null), g(3, 'C'), g(4, 'D')]);
    expect(r.shown.map((s) => s.label)).toEqual(['A', shortGroupId(g(2, null).groupId)]);
    expect(r.more).toBe(2);
    expect(r.rest).toEqual(['C', 'D']);
    expect(badgeSplit([g(1, 'A')])).toEqual({ shown: [{ ...g(1, 'A'), label: 'A' }], more: 0, rest: [] });
    expect(badgeSplit([])).toEqual({ shown: [], more: 0, rest: [] });
  });
});
