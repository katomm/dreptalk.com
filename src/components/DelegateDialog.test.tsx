import { describe, it, expect } from 'vitest';
import { delegationTargetOf, isOptionTarget, targetCopy, type DrepTarget } from './DelegateDialog.js';

const DREP: DrepTarget = {
  drepId: 'drep1yf7hpl8q50dksr9zc7myvup5wqz2udzl3pzplmtuz9xprlsh0ye4s',
  slug: 'mira-lindqvist-0ye4s',
  name: 'Mira Lindqvist',
  credentialHex: '7d70fce0a3db680ca2c7b64670347004ae345f88441fed7c114c11fe',
  isScript: false,
};

describe('delegationTargetOf', () => {
  it('maps a DRep to its credential', () => {
    expect(delegationTargetOf(DREP)).toEqual({ kind: 'drep', credentialHex: DREP.credentialHex, isScript: false });
  });

  it('returns null for a DRep without a resolved credential', () => {
    expect(delegationTargetOf({ ...DREP, credentialHex: null })).toBeNull();
  });

  it('maps the two options to their own kinds, with no credential', () => {
    expect(delegationTargetOf({ option: 'abstain' })).toEqual({ kind: 'abstain' });
    expect(delegationTargetOf({ option: 'no_confidence' })).toEqual({ kind: 'no_confidence' });
  });
});

describe('targetCopy', () => {
  it('keeps the DRep copy and id line for a DRep', () => {
    const c = targetCopy(DREP);
    expect(isOptionTarget(DREP)).toBe(false);
    expect(c.name).toBe('Mira Lindqvist');
    expect(c.drepId).toBe(DREP.drepId);
    expect(c.shortId).not.toBeNull();
    expect(c.confirmLabel).toBe('Delegate to this DRep');
    expect(c.followButton).toBe('Follow how this DRep votes');
    expect(c.helpHref).toBe('/help/delegate-to-a-drep/');
  });

  it('names the option, hides the id line and sends the Koios spelling as expectation', () => {
    const c = targetCopy({ option: 'abstain' });
    expect(c.name).toBe('Always abstain');
    expect(c.shortId).toBeNull();
    expect(c.drepId).toBe('drep_always_abstain');
    expect(c.confirmLabel).toBe('Delegate to always abstain');
    expect(c.movesTo).toContain('always abstain');
    expect(c.followButton).toBe('Track my delegation');
    expect(c.helpHref).toBe('/help/default-delegation-options/');
    expect(c.effect).toBeTruthy();
  });

  it('uses the no confidence copy and id for that option', () => {
    const c = targetCopy({ option: 'no_confidence' });
    expect(c.drepId).toBe('drep_always_no_confidence');
    expect(c.confirmLabel).toBe('Delegate to always no confidence');
  });

  // House style for every new string: no typographic dashes, no semicolons, and
  // the currency spelled lowercase.
  it('keeps the copy free of dashes, semicolons and an uppercase ADA', () => {
    for (const t of [DREP, { option: 'abstain' as const }, { option: 'no_confidence' as const }]) {
      for (const v of Object.values(targetCopy(t))) {
        if (typeof v !== 'string') continue;
        expect(v).not.toMatch(/[\u2013\u2014\u2015;]|\bADA\b/);
      }
    }
  });
});
