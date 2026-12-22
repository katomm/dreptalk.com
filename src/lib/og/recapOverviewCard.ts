// The share image of the recap overview /recap/<year>/: the violet look of the
// recap cards, the title on the left and how the governance types split across
// all recaps on the right. Same satori rules as templates.ts: explicit
// display:flex, literal colours, inter-tag whitespace stripped.
import { ARCHETYPE_COPY } from '../recap/archetype.js';
import type { ArchetypeId } from '../recap/types.js';
import { compact, esc } from './templates.js';
import { OG_HEIGHT, OG_WIDTH } from './theme.js';
import { ogCardVersion } from './version.js';

const VIOLET = '#6d28d9';
const VIOLET_LIGHT = '#8b5cf6';
const VIOLET_DEEP = '#5b21b6';
const LIME = '#d9f99d';
const WHITE = '#ffffff';
const TRACK = 'rgba(255,255,255,0.16)';
const BAR_MAX = 250;

export type RecapTypeCount = { id: ArchetypeId; count: number };
export type RecapOverviewCardModel = { year: number; types: readonly RecapTypeCount[] };

function bars(types: readonly RecapTypeCount[]): string {
  const max = types[0]?.count ?? 1;
  return types
    .map((t) => {
      const w = Math.max(6, Math.round((t.count / max) * BAR_MAX));
      const name = ARCHETYPE_COPY[t.id].name.replace(/^The /, '');
      return `<div style="display:flex;align-items:center;height:46px;">
        <div style="display:flex;width:240px;font-size:24px;font-weight:700;">${esc(name)}</div>
        <div style="display:flex;width:${BAR_MAX}px;height:22px;border-radius:11px;background:${TRACK};">
          <div style="display:flex;width:${w}px;height:22px;border-radius:11px;background:${LIME};"></div>
        </div>
        <div style="display:flex;width:56px;justify-content:flex-end;font-size:24px;font-weight:800;">${t.count}</div>
      </div>`;
    })
    .join('');
}

export function recapOverviewCardHtml(m: RecapOverviewCardModel): string {
  const total = m.types.reduce((n, t) => n + t.count, 0);
  return compact(`<div style="display:flex;position:relative;width:${OG_WIDTH}px;height:${OG_HEIGHT}px;background:${VIOLET};font-family:'Plus Jakarta Sans','Ada';color:${WHITE};overflow:hidden;">
    <div style="display:flex;position:absolute;width:560px;height:560px;right:-260px;top:-260px;border-radius:280px;background:${VIOLET_LIGHT};"></div>
    <div style="display:flex;position:absolute;width:360px;height:360px;left:-130px;bottom:-150px;border-radius:180px;background:${VIOLET_DEEP};"></div>
    <div style="display:flex;position:absolute;top:44px;right:56px;font-size:30px;font-weight:800;letter-spacing:-0.3px;color:${WHITE};">DRepTalk</div>
    <div style="display:flex;align-items:center;width:${OG_WIDTH}px;height:${OG_HEIGHT}px;padding:0 64px 0 80px;">
      <div style="display:flex;flex-direction:column;width:470px;">
        <div style="display:flex;font-size:72px;font-weight:800;line-height:1.04;letter-spacing:-1.5px;">Recaps ${m.year}</div>
        <div style="display:flex;font-size:30px;font-weight:700;line-height:1.25;margin-top:24px;">Votes, rationales and types of every DRep</div>
        <div style="display:flex;font-size:30px;font-weight:800;color:${LIME};margin-top:28px;">Find your DRep</div>
      </div>
      <div style="display:flex;flex-direction:column;flex:1;margin-left:24px;margin-top:40px;">
        <div style="display:flex;font-size:22px;font-weight:700;opacity:0.85;margin-bottom:10px;">${total} DReps by governance type</div>
        ${bars(m.types)}
      </div>
    </div>
  </div>`);
}

/** Cache-busting token: the image changes only when the counts per type change. */
export function recapOverviewCardVersion(types: readonly RecapTypeCount[]): string {
  return ogCardVersion(['recap-overview', 'title-2', ...types.map((t) => `${t.id}:${t.count}`)]);
}
