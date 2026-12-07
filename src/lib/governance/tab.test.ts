import { describe, expect, it } from 'vitest';
import { parseAddendumsBucket, parseGaTab } from './tab.js';

describe('governance detail tab & bucket parsing', () => {
  it('gates addendums tab behind allowAddendums and falls back to overview', () => {
    expect(parseGaTab('addendums')).toBe('overview');
    expect(parseGaTab('addendums', { allowAddendums: false })).toBe('overview');
    expect(parseGaTab('addendums', { allowAddendums: true })).toBe('addendums');
    expect(parseGaTab('positions')).toBe('positions');
    expect(parseGaTab('unknown')).toBe('overview');
  });

  it('defaults addendum bucket to verified unless explicitly unverified', () => {
    expect(parseAddendumsBucket(null)).toBe('verified');
    expect(parseAddendumsBucket('')).toBe('verified');
    expect(parseAddendumsBucket('verified')).toBe('verified');
    expect(parseAddendumsBucket('unverified')).toBe('unverified');
    expect(parseAddendumsBucket('anything-else')).toBe('verified');
  });
});
