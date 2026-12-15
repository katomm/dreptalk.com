import { describe, expect, it } from 'vitest';
import { FAQ_HEADING, guideOutline } from './outline.js';
import { RELATED_SLUG } from './related.js';

const h2 = (slug: string) => ({ depth: 2, slug, text: slug.toUpperCase() });

describe('guideOutline', () => {
  it('lists the H2 chapters and leaves out H3 and the Related list', () => {
    const headings = [h2('a'), { depth: 3, slug: 'a-1', text: 'A1' }, h2('b'), h2('c'), h2('d'), h2(RELATED_SLUG)];
    expect(guideOutline(headings, false).map((h) => h.slug)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('appends the FAQ section and counts it toward the minimum', () => {
    const outline = guideOutline([h2('a'), h2(RELATED_SLUG)], true);
    expect(outline.map((h) => h.slug)).toEqual(['a', FAQ_HEADING.slug]);
  });

  it('shows an outline from two chapters on', () => {
    expect(guideOutline([h2('a'), h2('b'), h2(RELATED_SLUG)], false).map((h) => h.slug)).toEqual(['a', 'b']);
  });

  it('shows no outline for a single chapter', () => {
    expect(guideOutline([h2('a'), h2(RELATED_SLUG)], false)).toEqual([]);
  });
});
