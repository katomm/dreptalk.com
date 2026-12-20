// Number and text formatting for the recap cards. Pure, no React.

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

/** Shortens a title to `max` characters at a word boundary where possible. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.:]+$/, '')}…`;
}

/** First character of a name for the avatar fallback, safe for emoji and CJK. */
export function initial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '';
}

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
