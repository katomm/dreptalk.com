import { describe, expect, it } from 'vitest';
import { parseGaTab } from './tab.js';

describe('governance detail tab parsing', () => {
  it('gates addendums tab behind allowAddendums and falls back to overview', () => {
    expect(parseGaTab('addendums')).toBe('overview');
    expect(parseGaTab('addendums', { allowAddendums: false })).toBe('overview');
    expect(parseGaTab('addendums', { allowAddendums: true })).toBe('addendums');
    expect(parseGaTab('positions')).toBe('positions');
    expect(parseGaTab('unknown')).toBe('overview');
  });
});
