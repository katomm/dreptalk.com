import { readdirSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { GLOSSARY_PATTERNS, firstMatch, isAdvancedTerm } from './patterns.js';

describe('GLOSSARY_PATTERNS', () => {
  it('every key has a matching glossary entry file', () => {
    const slugs = new Set(readdirSync('src/content/glossary').map((f) => f.replace(/\.md$/, '')));
    for (const { key } of GLOSSARY_PATTERNS) {
      expect(slugs.has(key), `no glossary entry for pattern key "${key}"`).toBe(true);
    }
  });

  it('no pattern carries the /g flag', () => {
    for (const { key, regex } of GLOSSARY_PATTERNS) {
      expect(regex.global, `pattern "${key}" must not be global`).toBe(false);
    }
  });

  const matchKey = (text: string, seen?: ReadonlySet<string>) => firstMatch(text, seen)?.key;

  it('longer phrases win over their substrings', () => {
    expect(matchKey('to update the constitutional committee today')).toBe('update-constitutional-committee');
    expect(matchKey('the constitutional committee voted')).toBe('constitutional-committee');
    expect(matchKey('a motion of no confidence')).toBe('motion-of-no-confidence');
    expect(matchKey('this protocol parameter change')).toBe('protocol-parameter-change');
  });

  it('matches common inflections', () => {
    expect(matchKey('two treasury withdrawals passed')).toBe('treasury-withdrawal');
    expect(matchKey('most DReps abstained')).toBe('drep');
    expect(matchKey('they abstained')).toBe('abstain');
    expect(matchKey('read the rationale')).toBe('vote-rationale');
    expect(matchKey('after the hard fork')).toBe('hard-fork-initiation');
  });

  it('skips keys already seen and reports match position', () => {
    expect(matchKey('most DReps abstained', new Set(['drep']))).toBe('abstain');
    expect(firstMatch('most DReps abstained')).toMatchObject({ key: 'drep', index: 5, length: 5 });
  });

  it('does not match inside bech32 DRep ids', () => {
    expect(matchKey('drep1abcdefghijklmnop')).toBeUndefined();
  });

  it('marks exactly the governance action types DReps may not know as advanced', () => {
    const advanced = GLOSSARY_PATTERNS.filter((p) => p.tier === 'advanced').map((p) => p.key).sort();
    expect(advanced).toEqual(['hard-fork-initiation', 'info-action', 'motion-of-no-confidence', 'new-constitution', 'update-constitutional-committee']);
    for (const { key, tier } of GLOSSARY_PATTERNS) expect(['basic', 'advanced'], key).toContain(tier);
    expect(isAdvancedTerm('info-action')).toBe(true);
    expect(isAdvancedTerm('drep')).toBe(false);
  });

  it('matches only advanced terms at the advanced level', () => {
    const text = 'DReps voted on the info action and the hard fork';
    expect(firstMatch(text, undefined, 'advanced')).toMatchObject({ key: 'info-action', index: 19 });
    expect(firstMatch(text, new Set(['info-action']), 'advanced')?.key).toBe('hard-fork-initiation');
    expect(firstMatch('DReps and voting power', undefined, 'advanced')).toBeUndefined();
    expect(firstMatch(text, undefined, 'all')?.key).toBe('drep');
  });

  it('keeps longer phrases first at the advanced level', () => {
    expect(firstMatch('to update the constitutional committee', undefined, 'advanced')?.key).toBe('update-constitutional-committee');
    expect(firstMatch('the constitutional committee voted', undefined, 'advanced')).toBeUndefined();
  });
});
