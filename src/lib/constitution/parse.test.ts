import { describe, it, expect } from 'vitest';
import { blockIds, parseConstitution, slugify, unwrapLines, type ConstitutionBlock } from './parse.js';

// Synthetic documents in the two spellings the on-chain versions use. The real
// text is not part of this repository, so these cover every structure the
// parser has to recognise: setext (version 2) and ATX (version 1) headings,
// defined terms, tenets, numbered items with continuation paragraphs, appendix
// sub headings that repeat, parameter headings and guardrail codes.
const SETEXT = `**SAMPLE BLOCKCHAIN CONSTITUTION**
=================================

**PREAMBLE**
------------

We, the community, write this.

**DEFINED TERMS**
-----------------

1.  Active Voting Stake. The total amount of lovelace that is delegated
    to active DReps.

2.  Constitutional Committee (CC). The governing body.

**ARTICLE I. TENETS AND GUARDRAILS**
------------------------------------

### **Section 1 Guiding Tenets**

The following Tenets shall guide all members.

TENET 1 Transactions shall not be slowed down
or censored.

TENET 2 The cost of transactions shall be predictable.

### **Section 2 Implementation of Guardrails**

1.  The blockchain shall operate in accordance with the Guardrails.

    -   A nested point that belongs to item one.

2.  In the event there are inconsistencies, the deployed version prevails.

**ARTICLE III. CONSTITUTIONAL COMMITTEE**
-----------------------------------------

### **Section 5 Transparency**

1.  The CC shall publish its decisions.

**APPENDIX I. GUARDRAILS**
--------------------------

### **2.2. Economic Parameters**

#### **Triggers for Change**

1.  A trigger.

#### **UTxO cost per byte (utxoCostPerByte)**

##### **GUARDRAILS**

UCPB-01 (y) *utxoCostPerByte* must not be lower than 3,000 (0.003 ada)

UCPB-05a (x - "should") Changes should account for

1.  The acceptable cost of attack

2.  The sizes of UTxOs

### **2.3. Network Parameters**

#### **Triggers for Change**

1.  Another trigger.

#### **Memory Unit Limits (maxBlockExecutionUnits[memory], maxTxExecutionUnits[memory])**

##### **GUARDRAILS**

MBEU-M-04a (~ - no access to existing parameter values) Increases must be checked.

### **6. Guardrails and Guidelines on New Constitution actions**

##### **GUARDRAILS**

NEW-CONSTITUTION-01a (x) A New Constitution action must be signed off.
`;

const ATX = `# SAMPLE BLOCKCHAIN CONSTITUTION

## PREAMBLE

Older wording.

## ARTICLE I. TENETS AND GUARDRAILS

### Section 1

**TENET 1** Transactions shall not be slowed down.

## ARTICLE VII. CONSTITUTIONAL COMMITTEE

### Section 9

The committee keeps records.
`;

function byId(blocks: ConstitutionBlock[], id: string) {
  return blocks.find((b) => b.kind !== 'prose' && b.id === id);
}

describe('slugify', () => {
  it('lower cases, folds accents and joins words with single hyphens', () => {
    expect(slugify('2.2. Economic Parameters')).toBe('2-2-economic-parameters');
    expect(slugify('Constitutional Committee (CC)')).toBe('constitutional-committee-cc');
    expect(slugify('Café  Ünïcode!')).toBe('cafe-unicode');
  });
});

describe('parseConstitution, setext spelling (version 2)', () => {
  const parsed = parseConstitution(SETEXT);
  const ids = blockIds(parsed);

  it('reads the title in title case', () => {
    expect(parsed.title).toBe('Sample Blockchain Constitution');
  });

  it('gives every part, section and item a structural id', () => {
    expect(ids).toEqual([
      'preamble',
      'defined-terms',
      'term-active-voting-stake',
      'term-constitutional-committee-cc',
      'article-i',
      'article-i-section-1',
      'tenet-1',
      'tenet-2',
      'article-i-section-2',
      'article-i-section-2-1',
      'article-i-section-2-2',
      'article-iii',
      'article-iii-section-5',
      'article-iii-section-5-1',
      'appendix-i',
      'appendix-i-2-2-economic-parameters',
      'appendix-i-2-2-economic-parameters-triggers-for-change',
      'appendix-i-2-2-economic-parameters-triggers-for-change-1',
      'utxocostperbyte',
      'utxocostperbyte-guardrails',
      'ucpb-01',
      'ucpb-05a',
      'appendix-i-2-3-network-parameters',
      'appendix-i-2-3-network-parameters-triggers-for-change',
      'appendix-i-2-3-network-parameters-triggers-for-change-1',
      'maxblockexecutionunits-memory-maxtxexecutionunits-memory',
      'maxblockexecutionunits-memory-maxtxexecutionunits-memory-guardrails',
      'mbeu-m-04a',
      'appendix-i-6-guardrails-and-guidelines-on-new-constitution-actions',
      'appendix-i-6-guardrails-and-guidelines-on-new-constitution-actions-guardrails',
      'new-constitution-01a',
    ]);
  });

  it('never needs a counter suffix for repeated sub headings', () => {
    expect(ids.some((id) => /-\d+$/.test(id) && id.includes('guardrails-'))).toBe(false);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps headings readable, with roman numerals upper case', () => {
    const h = byId(parsed.blocks, 'article-iii');
    expect(h).toMatchObject({ kind: 'heading', level: 2, title: 'Article III. Constitutional Committee' });
    expect(byId(parsed.blocks, 'article-i-section-2')).toMatchObject({ title: 'Section 2 Implementation of Guardrails' });
  });

  it('splits a defined term from its definition', () => {
    expect(byId(parsed.blocks, 'term-active-voting-stake')).toMatchObject({
      itemKind: 'term',
      label: 'Active Voting Stake',
      markdown: 'The total amount of lovelace that is delegated\nto active DReps.',
    });
  });

  it('reads tenets across line breaks', () => {
    expect(byId(parsed.blocks, 'tenet-1')).toMatchObject({ label: 'Tenet 1', markdown: 'Transactions shall not be slowed down\nor censored.' });
  });

  it('keeps an indented continuation inside its numbered item', () => {
    const item = byId(parsed.blocks, 'article-i-section-2-1');
    expect(item).toMatchObject({ itemKind: 'numbered', label: '1' });
    expect((item as { markdown: string }).markdown).toContain('-   A nested point that belongs to item one.');
  });

  it('reads guardrail codes and what the script can check', () => {
    expect(byId(parsed.blocks, 'ucpb-01')).toMatchObject({ itemKind: 'guardrail', label: 'UCPB-01', check: 'script' });
    expect(byId(parsed.blocks, 'ucpb-01')).not.toHaveProperty('checkNote');
    expect(byId(parsed.blocks, 'ucpb-05a')).toMatchObject({
      check: 'not-script',
      checkNote: 'should',
      markdown: 'Changes should account for\n\n1.  The acceptable cost of attack\n\n2.  The sizes of UTxOs',
    });
    expect(byId(parsed.blocks, 'mbeu-m-04a')).toMatchObject({
      label: 'MBEU-M-04a',
      check: 'not-yet',
      checkNote: 'no access to existing parameter values',
      markdown: 'Increases must be checked.',
    });
    expect(byId(parsed.blocks, 'new-constitution-01a')).toMatchObject({ label: 'NEW-CONSTITUTION-01a' });
  });

  it('keeps ordinary paragraphs as prose', () => {
    const prose = parsed.blocks.filter((b) => b.kind === 'prose').map((b) => (b as { markdown: string }).markdown);
    expect(prose).toContain('We, the community, write this.');
    expect(prose).toContain('The following Tenets shall guide all members.');
  });
});

describe('parseConstitution, ATX spelling (version 1)', () => {
  const parsed = parseConstitution(ATX);

  it('reads the same structure from # headings and untitled sections', () => {
    expect(parsed.title).toBe('Sample Blockchain Constitution');
    expect(blockIds(parsed)).toEqual(['preamble', 'article-i', 'article-i-section-1', 'tenet-1', 'article-vii', 'article-vii-section-9']);
  });

  it('reads a bold tenet label', () => {
    expect(byId(parsed.blocks, 'tenet-1')).toMatchObject({ markdown: 'Transactions shall not be slowed down.' });
  });
});

describe('parseConstitution, unexpected input', () => {
  it('turns text without any known structure into prose, never throws', () => {
    const parsed = parseConstitution('Just a paragraph.\n\nAnd another one.');
    expect(parsed.title).toBeNull();
    expect(parsed.blocks).toEqual([{ kind: 'prose', markdown: 'Just a paragraph.\n\nAnd another one.' }]);
  });

  it('copes with CRLF line endings', () => {
    expect(blockIds(parseConstitution(ATX.replace(/\n/g, '\r\n')))).toContain('article-vii-section-9');
  });
});

describe('unwrapLines', () => {
  it('joins a hard wrapped paragraph into one line', () => {
    expect(unwrapLines('A parameter that is\ncritical to the chain.')).toBe('A parameter that is critical to the chain.');
  });

  it('keeps paragraphs apart', () => {
    expect(unwrapLines('One\nline.\n\nTwo\nlines.')).toBe('One line.\n\nTwo lines.');
  });

  it('keeps each list item on its own line and joins its continuation', () => {
    expect(unwrapLines('Intro:\n-   first item that\n    wraps\n-   second\n1.  numbered')).toBe(
      'Intro:\n-   first item that wraps\n-   second\n1.  numbered',
    );
  });
});
