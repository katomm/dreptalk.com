import { describe, expect, it } from 'vitest';
import type { RecapPayload } from '../recap/types.js';
import { recapCardHtml, recapCardVersion } from './recapCard.js';

const M = { name: 'Lisa Cardano', avatarDataUrl: null, archetypeName: 'The Builder', year: 2026 };

const PAYLOAD: RecapPayload = {
  drepId: 'drep1abc',
  name: 'Lisa Cardano',
  votes: { total: 40, yes: 30, no: 5, abstain: 5 },
  participation: null,
  rationale: null,
  speed: null,
  treasury: null,
  growth: null,
  community: null,
  archetype: { id: 'builder', shareBelow: 80 },
  summary: [],
  asOf: 1_700_000_000_000,
};

/** The visible text of the card: tags (and with them styles and data URLs) dropped. */
const text = (html: string) => html.replace(/<[^>]*>/g, ' ');

describe('recap share card', () => {
  it('escapes the name', () => {
    const html = recapCardHtml({ ...M, name: '<b>Evil</b>' });
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;b&gt;Evil');
  });

  it('contains the archetype name and no digits besides the year', () => {
    const html = recapCardHtml(M);
    const t = text(html);
    expect(t).toContain("Lisa Cardano's 2026 in Cardano governance");
    expect(t).toContain('The Builder');
    expect(t).toContain('DRepTalk');
    expect(t.match(/\d+/g)).toEqual(['2026']);
    expect(t).not.toMatch(/dreptalk\.com|https?:/i);
  });

  it('shows the avatar when there is one and the initial otherwise', () => {
    expect(recapCardHtml({ ...M, avatarDataUrl: 'data:image/png;base64,AAA' })).toContain('src="data:image/png;base64,AAA"');
    const t = text(recapCardHtml(M));
    expect(t).toMatch(/\bL\b/);
  });

  it('version changes when the archetype or the avatar hash changes', () => {
    const v = recapCardVersion(PAYLOAD, 'Lisa Cardano', null);
    expect(recapCardVersion({ ...PAYLOAD, archetype: { ...PAYLOAD.archetype, id: 'explainer' } }, 'Lisa Cardano', null)).not.toBe(v);
    expect(recapCardVersion(PAYLOAD, 'Lisa Cardano', 'abc123')).not.toBe(v);
  });

  it('version follows the displayed name, not the stored one', () => {
    const v = recapCardVersion(PAYLOAD, 'Lisa Cardano', null);
    expect(recapCardVersion(PAYLOAD, 'Lisa Renamed', null)).not.toBe(v);
    expect(recapCardVersion({ ...PAYLOAD, name: 'Stored Other' }, 'Lisa Cardano', null)).toBe(v);
  });

  it('version stays when only asOf changes', () => {
    expect(recapCardVersion({ ...PAYLOAD, asOf: PAYLOAD.asOf + 86_400_000 }, 'Lisa Cardano', 'h')).toBe(
      recapCardVersion(PAYLOAD, 'Lisa Cardano', 'h'),
    );
  });
});
