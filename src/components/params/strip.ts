// Folding of the overview's history strip: a long run of lone changes to the
// same parameter (the decentralisation steps of the Shelley era) becomes one
// band, so it does not drown out the other changes.
import type { StripPoint } from '@/lib/params/data.js';
import { archiveBySlug } from '@/lib/params/archive.js';
import { fieldText, type PlainNames, plainName } from '@/lib/params/display.js';

export interface StripBand {
  kind: 'band';
  from: number;
  to: number;
  label: string;
  steps: number;
  slug: string;
  before: string | null;
  after: string | null;
  points: StripPoint[];
}

export type StripItem = { kind: 'point'; point: StripPoint } | StripBand;

/** A lone change's value as text, in the units of its field when the entry has one field. */
function valueLabel(slug: string, value: string | null): string {
  if (value === null) return 'none';
  const entry = archiveBySlug(slug);
  return entry && entry.koiosFields.length === 1 ? fieldText(entry.koiosFields[0], value) : value;
}

function bandLabel(slug: string, before: string | null, after: string | null, names: PlainNames): string {
  const entry = archiveBySlug(slug);
  return `${entry ? plainName(entry, names) : slug} ${valueLabel(slug, before)} to ${valueLabel(slug, after)}`;
}

function bandOf(run: StripPoint[], names: PlainNames): StripBand {
  const first = run[0];
  const last = run[run.length - 1];
  const slug = first.single?.slug ?? '';
  const before = first.single?.before ?? null;
  const after = last.single?.after ?? null;
  return { kind: 'band', from: first.epoch, to: last.epoch, label: bandLabel(slug, before, after, names), steps: run.length, slug, before, after, points: run };
}

/**
 * Adjacent strip points that each change only the same single parameter fold
 * into one band once the run is at least minRun long. Every other point stays.
 */
export function foldStrip(strip: readonly StripPoint[], names: PlainNames, minRun = 5): StripItem[] {
  const out: StripItem[] = [];
  let run: StripPoint[] = [];
  const flush = () => {
    if (run.length >= minRun) out.push(bandOf(run, names));
    else for (const point of run) out.push({ kind: 'point', point });
    run = [];
  };
  for (const point of strip) {
    const slug = point.single?.slug ?? null;
    if (slug !== null && run.length > 0 && run[0].single?.slug === slug) {
      run.push(point);
      continue;
    }
    flush();
    if (slug !== null) run.push(point);
    else out.push({ kind: 'point', point });
  }
  flush();
  return out;
}

/**
 * One label per run of bands of the same parameter. Two bands share a label
 * only when every point between them changes that parameter too (a step that
 * shares its epoch with another change), so runs years apart keep their own.
 * Steps count every strip point in the range that changes the parameter.
 */
export function bandLabels(items: readonly StripItem[], names: PlainNames): { from: number; to: number; label: string; steps: number }[] {
  const points = items.flatMap((i) => (i.kind === 'band' ? i.points : [i.point]));
  const groups: { from: number; to: number; slug: string; before: string | null; after: string | null }[] = [];
  let open: (typeof groups)[number] | null = null;
  let gapOk = true;
  for (const item of items) {
    if (item.kind === 'point') {
      if (open && !item.point.slugs.includes(open.slug)) gapOk = false;
      continue;
    }
    if (open && open.slug === item.slug && gapOk) {
      open.to = item.to;
      open.after = item.after;
    } else {
      open = { from: item.from, to: item.to, slug: item.slug, before: item.before, after: item.after };
      groups.push(open);
    }
    gapOk = true;
  }
  return groups.map((g) => ({
    from: g.from,
    to: g.to,
    label: bandLabel(g.slug, g.before, g.after, names),
    steps: points.filter((p) => p.epoch >= g.from && p.epoch <= g.to && p.slugs.includes(g.slug)).length,
  }));
}

export interface PlacedLabel {
  x: number;
  text: string;
  anchor: 'start' | 'middle' | 'end';
  row: number;
}

/**
 * Places labels on up to `rows` rows of a strip `width` wide without
 * overlap: a label that would cross the left or right edge is anchored at
 * that side, and one that fits in no row is left out. Widths are estimated
 * from the character count (charWidth per character).
 */
export function placeLabels(
  labels: readonly { x: number; text: string; anchor: 'start' | 'middle' }[],
  width: number,
  opts: { pad?: number; rows?: number; charWidth?: number; gap?: number } = {},
): PlacedLabel[] {
  const { pad = 0, rows = 2, charWidth = 6.2, gap = 8 } = opts;
  const rightOf = Array.from({ length: rows }, () => Number.NEGATIVE_INFINITY);
  const out: PlacedLabel[] = [];
  for (const l of [...labels].sort((a, b) => a.x - b.x)) {
    const w = l.text.length * charWidth;
    let anchor: PlacedLabel['anchor'] = l.anchor;
    let x = Math.max(pad, Math.min(width - pad, l.x));
    let left = anchor === 'middle' ? x - w / 2 : x;
    if (left < pad) {
      anchor = 'start';
      x = pad;
      left = pad;
    }
    if (left + w > width - pad) {
      anchor = 'end';
      x = width - pad;
      left = x - w;
    }
    const row = rightOf.findIndex((r) => left >= r + gap);
    if (row === -1) continue;
    rightOf[row] = left + w;
    out.push({ x, text: l.text, anchor, row });
  }
  return out;
}
