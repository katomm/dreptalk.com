import { describe, expect, it } from 'vitest';
import { sectionPageQuery } from './pageQuery.js';

describe('sectionPageQuery', () => {
  it('sets the section cursor, keeps the other cursors and drops the invite flag', () => {
    expect(sectionPageQuery(new URLSearchParams('invite&former=x'), 'active', 'c1')).toBe('?former=x&active=c1');
    expect(sectionPageQuery(new URLSearchParams('active=c0'), 'active', 'c1')).toBe('?active=c1');
  });

  it('never changes the params it reads', () => {
    const shared = new URLSearchParams('invite');
    expect(sectionPageQuery(shared, 'active', 'c1')).toBe('?active=c1');
    expect(sectionPageQuery(shared, 'pending', 'c2')).toBe('?pending=c2');
    expect(shared.toString()).toBe('invite=');
  });
});
