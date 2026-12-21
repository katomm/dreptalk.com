import { describe, expect, it } from 'vitest';
import { recapTypeCounts } from './typeCounts.js';

describe('recapTypeCounts', () => {
  it('counts per type, most common first, ties in the fixed archetype order, missing types left out', () => {
    expect(recapTypeCounts(['explainer', 'builder', 'explainer', 'rethinker', 'builder', 'in-sync'])).toEqual([
      { id: 'builder', count: 2 },
      { id: 'explainer', count: 2 },
      { id: 'in-sync', count: 1 },
      { id: 'rethinker', count: 1 },
    ]);
  });
});
