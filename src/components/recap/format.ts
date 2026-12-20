// Number and text formatting for the recap cards. Pure, no React.

import type { RecapPayload } from '@/lib/recap/types.js';

/** Joins a number to its unit, so a line never breaks between "69" and "%". */
export const NBSP = '\u00a0';

export function pct(n: number): string {
  return `${n}${NBSP}%`;
}

/** Replaces the space between a number and its unit in copy built elsewhere (stored summary, archetype lines). */
export function keepUnits(text: string): string {
  return text.replace(/(\d[\d.,]*[kKMB]?) (%|ada\b|days?\b|hours?\b|minutes?\b|h\b|min\b)/g, `$1${NBSP}$2`);
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Whole ada from a lovelace decimal string. */
export function lovelaceToAda(lovelace: string): number {
  return Number(BigInt(lovelace) / 1_000_000n);
}

/** "120M ada", "500 ada". */
export function adaShort(ada: number): string {
  return `${compact.format(ada)}${NBSP}ada`;
}

/** A compact amount with the ada symbol in front, for tight columns: ₳120M. */
export function adaSymbol(ada: number): string {
  return `₳${compact.format(ada)}`;
}

/** A duration in the unit that reads best: minutes below an hour, hours below two days, else days. */
export function duration(hours: number): { value: number; decimals: number; unit: string } {
  if (hours < 1) {
    const minutes = Math.max(1, Math.round(hours * 60));
    return { value: minutes, decimals: 0, unit: minutes === 1 ? 'minute' : 'minutes' };
  }
  if (hours < 48) {
    const h = Math.round(hours);
    return { value: h, decimals: 0, unit: h === 1 ? 'hour' : 'hours' };
  }
  return { value: Math.round((hours / 24) * 10) / 10, decimals: 1, unit: 'days' };
}

export function durationText(hours: number): string {
  const d = duration(hours);
  return `${d.value.toFixed(d.decimals)}${NBSP}${d.unit}`;
}

/**
 * Growth headline, shared by the growth card and the summary. A number is a
 * percent (a multiplier from +100 % on), a string is the gain in lovelace.
 */
export function growthText(value: number | string): string {
  if (typeof value === 'string') return `+${adaShort(lovelaceToAda(value))}`;
  return value >= 100 ? `${((value + 100) / 100).toFixed(1)}x` : `+${pct(value)}`;
}

/** The growth value as the summary stores it: the percent, or the gain in lovelace from a start without one. */
export function growthValue(g: NonNullable<RecapPayload['growth']>): number | string {
  return g.growthPct ?? (BigInt(g.toLovelace) - BigInt(g.fromLovelace)).toString();
}

const SUMMARY_LABELS: Record<RecapPayload['summary'][number]['key'], string> = {
  votes: 'votes cast',
  participation: 'decided actions voted on',
  rationale: 'votes with a rationale',
  speed: 'typical time to vote',
  growth: 'voting power growth',
  treasury: 'largest withdrawal voted on',
  posts: 'posts on DRepTalk',
};

/** One summary stat as printed, with the same formatters the cards use. */
export function summaryStat(s: RecapPayload['summary'][number], p: RecapPayload): { value: string; label: string } {
  const label = SUMMARY_LABELS[s.key];
  const v = s.value;
  switch (s.key) {
    case 'participation':
      return { value: `${v} of ${p.participation?.eligible ?? v}`, label };
    case 'rationale':
      return { value: pct(Number(v)), label };
    case 'speed':
      return { value: durationText(Number(v)), label };
    case 'growth':
      return { value: growthText(v), label };
    case 'treasury':
      return { value: adaShort(lovelaceToAda(String(v))), label };
    default:
      return { value: String(v), label };
  }
}

/** Shortens a title to `max` characters at a word boundary where possible. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.:]+$/, '')}…`;
}

export { initial } from '@/lib/recap/initial.js';

/** Polyline points for the growth line in a 300 by 140 box. A single point or a flat series draws a level line. */
export function sparkPoints(series: number[]): string {
  const values = series.length === 1 ? [series[0], series[0]] : series;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 300;
      const y = span === 0 ? 70 : 130 - ((v - min) / span) * 120;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
