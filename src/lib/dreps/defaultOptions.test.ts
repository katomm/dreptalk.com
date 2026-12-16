import { describe, it, expect } from 'vitest';
import { DEFAULT_OPTION_LIST, defaultOptionByDrepId, defaultOptionFor, defaultOptionHref } from './defaultOptions.js';
import { SPECIAL_DREP_IDS } from './special.js';

describe('defaultOptions', () => {
  it('covers exactly the two special DRep ids', () => {
    expect(DEFAULT_OPTION_LIST.map((o) => o.drepId).sort()).toEqual([...SPECIAL_DREP_IDS].sort());
  });

  it('resolves both the raw id and the page slug', () => {
    expect(defaultOptionFor('drep_always_abstain')?.option).toBe('abstain');
    expect(defaultOptionFor('always-abstain')?.option).toBe('abstain');
    expect(defaultOptionFor('drep_always_no_confidence')?.option).toBe('no_confidence');
    expect(defaultOptionFor('always-no-confidence')?.option).toBe('no_confidence');
  });

  it('returns null for a regular DRep id or slug', () => {
    expect(defaultOptionFor('drep1yf7hpl8q50dksr9zc7myvup5wqz2udzl3pzplmtuz9xprlsh0ye4s')).toBeNull();
    expect(defaultOptionFor('mira-lindqvist')).toBeNull();
    expect(defaultOptionByDrepId('always-abstain')).toBeNull();
  });

  it('builds the canonical page path', () => {
    expect(defaultOptionHref('abstain')).toBe('/dreps/always-abstain/');
    expect(defaultOptionHref('no_confidence')).toBe('/dreps/always-no-confidence/');
  });

  // Slugs share the /dreps/ namespace with DRep profile slugs, which always end
  // in a 5 or 10 character tail from the bech32 id. The bech32 charset has no
  // b, i or o, so no real profile slug can ever end in "abstain" or "confidence".
  it('uses slugs no DRep profile slug can collide with', () => {
    const bech32Tail = /-[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{5}$|-[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{10}$/;
    for (const o of DEFAULT_OPTION_LIST) expect(o.slug).not.toMatch(bech32Tail);
  });
});
