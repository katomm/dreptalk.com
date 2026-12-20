// The share image of the yearly DRep recap: the violet intro card of the story in
// a 1200x630 layout. Avatar, "<Name>'s <year> in Cardano governance" and the
// archetype name, deliberately without numbers, so it fits every DRep. Same
// satori rules as templates.ts: explicit display:flex, literal colours, images
// as data URLs, inter-tag whitespace stripped.
import type { RecapPayload } from '../recap/types.js';
import { OG_HEIGHT, OG_WIDTH } from './theme.js';
import { ogCardVersion } from './version.js';

const VIOLET = '#6d28d9';
const VIOLET_LIGHT = '#8b5cf6';
const VIOLET_DEEP = '#5b21b6';
const LIME = '#d9f99d';
const DARK = '#14101c';
const WHITE = '#ffffff';
const AVATAR = 240;
const RING = 8;

export type RecapCardModel = { name: string; avatarDataUrl: string | null; archetypeName: string; year: number };

// satori-html renders text verbatim, so only the tag opener is neutralized (see templates.ts).
function esc(s: string): string {
  return s.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function compact(html: string): string {
  return html.replace(/>\s+</g, '><').trim();
}

// Long names get a smaller title so it stays within three lines.
function titleSize(title: string): number {
  if (title.length <= 40) return 68;
  if (title.length <= 60) return 58;
  return 48;
}

// The lime ring is a wrapping circle, the picture inside uses only the
// border-radius pattern the shipped cards already use (no border on an img),
// on white like the story's avatar so transparent pictures stay legible.
function avatar(name: string, dataUrl: string | null): string {
  const inner = AVATAR - 2 * RING;
  const content = dataUrl
    ? `<div style="display:flex;width:${inner}px;height:${inner}px;border-radius:${inner / 2}px;background:${WHITE};"><img src="${dataUrl}" width="${inner}" height="${inner}" style="border-radius:${inner / 2}px;" /></div>`
    : `<div style="display:flex;align-items:center;justify-content:center;width:${inner}px;height:${inner}px;color:${DARK};font-size:96px;font-weight:800;">${esc(Array.from(name.trim())[0]?.toUpperCase() ?? '')}</div>`;
  return `<div style="display:flex;align-items:center;justify-content:center;width:${AVATAR}px;height:${AVATAR}px;border-radius:${AVATAR / 2}px;background:${LIME};">${content}</div>`;
}

export function recapCardHtml(m: RecapCardModel): string {
  const title = `${m.name}'s ${m.year} in Cardano governance`;
  return compact(`<div style="display:flex;position:relative;width:${OG_WIDTH}px;height:${OG_HEIGHT}px;background:${VIOLET};font-family:'Plus Jakarta Sans','Ada';color:${WHITE};overflow:hidden;">
    <div style="display:flex;position:absolute;width:560px;height:560px;right:-200px;top:-180px;border-radius:280px;background:${VIOLET_LIGHT};"></div>
    <div style="display:flex;position:absolute;width:360px;height:360px;left:-130px;bottom:-150px;border-radius:180px;background:${VIOLET_DEEP};"></div>
    <div style="display:flex;position:absolute;top:44px;right:56px;font-size:30px;font-weight:800;letter-spacing:-0.3px;color:${WHITE};">DRepTalk</div>
    <div style="display:flex;align-items:center;width:${OG_WIDTH}px;height:${OG_HEIGHT}px;padding:0 88px;">
      ${avatar(m.name, m.avatarDataUrl)}
      <div style="display:flex;flex-direction:column;flex:1;margin-left:64px;">
        <div style="display:flex;font-size:${titleSize(title)}px;font-weight:800;line-height:1.08;letter-spacing:-1.5px;">${esc(title)}</div>
        <div style="display:flex;font-size:44px;font-weight:800;letter-spacing:-0.5px;color:${LIME};margin-top:28px;">${esc(m.archetypeName)}</div>
      </div>
    </div>
  </div>`);
}

/** Cache-busting token for the share image URL. Leaves asOf out on purpose: the
    image only changes when what it shows changes, not on every recap run.
    `name` is the displayed name, the live DRep name before the stored one. */
export function recapCardVersion(payload: RecapPayload, name: string, imageContentHash: string | null): string {
  return ogCardVersion(['recap', payload.archetype.id, name, imageContentHash]);
}
