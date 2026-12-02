import { describe, it, expect } from 'vitest';
import { csvField } from './csv.js';

describe('csvField', () => {
  it('leaves plain values untouched', () => {
    expect(csvField('Reduce minPoolCost')).toBe('Reduce minPoolCost');
  });

  it('quotes and escapes values with commas, quotes, or newlines', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralizes values a spreadsheet would read as a formula', () => {
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('+1')).toBe("'+1");
    expect(csvField('-1')).toBe("'-1");
    expect(csvField('@x')).toBe("'@x");
    expect(csvField('\tx')).toBe("'\tx");
    expect(csvField('\rx')).toBe('"\'\rx"');
    expect(csvField('=a,b')).toBe('"\'=a,b"');
    expect(csvField('a-b')).toBe('a-b');
  });
});
