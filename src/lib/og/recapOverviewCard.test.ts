import { describe, expect, it } from 'vitest';
import { recapOverviewCardHtml, recapOverviewCardVersion } from './recapOverviewCard.js';

const TYPES = [
  { id: 'builder', count: 51 },
  { id: 'in-sync', count: 39 },
  { id: 'rethinker', count: 5 },
] as const;

const text = (html: string) => html.replace(/<[^>]*>/g, ' ');

describe('recap overview share card', () => {
  it('shows the title, the total and every type with its count, without the article', () => {
    const t = text(recapOverviewCardHtml({ year: 2026, types: TYPES }));
    expect(t).toContain('Recaps 2026');
    expect(t).not.toContain('DRep recaps');
    expect(t).toContain('95 DReps by governance type');
    expect(t).toContain('Builder');
    expect(t).toContain('Rethinker');
    expect(t).not.toContain('The Builder');
    expect(t).toContain('51');
  });

  it('changes the version only when a count changes', () => {
    const v = recapOverviewCardVersion(TYPES);
    expect(recapOverviewCardVersion([...TYPES])).toBe(v);
    expect(recapOverviewCardVersion([{ id: 'builder', count: 52 }, ...TYPES.slice(1)])).not.toBe(v);
  });
});
