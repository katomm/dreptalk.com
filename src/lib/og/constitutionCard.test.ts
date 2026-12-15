import { describe, it, expect } from 'vitest';
import { parseConstitution } from '../constitution/parse.js';
import { constitutionCardModel } from './constitutionCard.js';
import { constitutionCardHtml } from './templates.js';

const TEXT = `**PREAMBLE**
------------

Text.

**DEFINED TERMS**
-----------------

1.  Active Voting Stake. Delegated lovelace.

**ARTICLE I. TENETS**
---------------------

TENET 1 Fast.

**ARTICLE II. COMMUNITY**
-------------------------

Text.

**APPENDIX I. GUARDRAILS**
--------------------------

PARAM-01 (y) A guardrail.

PARAM-02a (x) Another one.
`;

describe('constitutionCardModel', () => {
  it('counts articles, guardrails and defined terms of the version in force', () => {
    const m = constitutionCardModel(parseConstitution(TEXT), 609);
    expect(m.subtitle).toContain('epoch 609');
    expect(m.stats).toEqual([
      { value: '2', label: 'articles' },
      { value: '2', label: 'guardrails' },
      { value: '1', label: 'defined term' },
    ]);
  });

  it('renders a card with the short name and no dashes', () => {
    const html = constitutionCardHtml(constitutionCardModel(parseConstitution(TEXT), 609));
    expect(html).toContain('Cardano Constitution');
    expect(html).not.toMatch(/[–—]/);
  });
});
