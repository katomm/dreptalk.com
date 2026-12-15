// Builds the "On this page" outline of a help guide from the H2 headings
// Astro's markdown pipeline reports. The trailing Related list is left out
// (a plain link list), and the frontmatter FAQ section the route renders
// after the prose is added as its own entry. A guide with a single chapter
// gets no outline, a one line list has nothing to navigate.

import type { OutlineHeading } from '@/components/PageOutline.astro';
import type { MarkdownHeading } from 'astro';
import { RELATED_SLUG } from './related.js';

// Fewest chapters a guide needs before the outline is shown.
const MIN_OUTLINE_ENTRIES = 2;

export const FAQ_HEADING: OutlineHeading = { slug: 'frequently-asked-questions', text: 'Frequently asked questions' };

export function guideOutline(headings: readonly MarkdownHeading[], hasFaqs: boolean): OutlineHeading[] {
  const outline: OutlineHeading[] = headings.filter((h) => h.depth === 2 && h.slug !== RELATED_SLUG);
  if (hasFaqs) outline.push(FAQ_HEADING);
  return outline.length >= MIN_OUTLINE_ENTRIES ? outline : [];
}
