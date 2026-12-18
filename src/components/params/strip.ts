// Folding of the overview's history strip: a long run of lone changes to the
// same parameter (the decentralisation steps of the Shelley era) becomes one
// band, so it does not drown out the other changes.
import type { StripPoint } from '@/lib/params/data.js';
import { archiveBySlug } from '@/lib/params/archive.js';
import { fieldText, plainName } from '@/lib/params/display.js';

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

function bandLabel(slug: string, before: string | null, after: string | null): string {
  const entry = archiveBySlug(slug);
  return `${entry ? plainName(entry) : slug} ${valueLabel(slug, before)} to ${valueLabel(slug, after)}`;
}

function bandOf(run: StripPoint[]): StripBand {
  const first = run[0];
  const last = run[run.length - 1];
  const slug = first.single?.slug ?? '';
  const before = first.single?.before ?? null;
  const after = last.single?.after ?? null;
  return { kind: 'band', from: first.epoch, to: last.epoch, label: bandLabel(slug, before, after), steps: run.length, slug, before, after, points: run };
}

/**
 * Adjacent strip points that each change only the same single parameter fold
 * into one band once the run is at least minRun long. Every other point stays.
 */
export function foldStrip(strip: readonly StripPoint[], minRun = 5): StripItem[] {
  const out: StripItem[] = [];
  let run: StripPoint[] = [];
  const flush = () => {
    if (run.length >= minRun) out.push(bandOf(run));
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
 * One label per run of bands of the same parameter, so bands split by a
 * point in between (another parameter or a hard fork in the same epoch)
 * share one label from the first band's before to the last band's after.
 */
export function bandLabels(items: readonly StripItem[]): { from: number; to: number; label: string; steps: number }[] {
  const out: { from: number; to: number; label: string; steps: number; slug: string; before: string | null }[] = [];
  for (const item of items) {
    if (item.kind !== 'band') continue;
    const last = out[out.length - 1];
    if (last && last.slug === item.slug) {
      last.to = item.to;
      last.steps += item.steps;
      last.label = bandLabel(item.slug, last.before, item.after);
    } else {
      out.push({ from: item.from, to: item.to, label: item.label, steps: item.steps, slug: item.slug, before: item.before });
    }
  }
  return out.map(({ from, to, label, steps }) => ({ from, to, label, steps }));
}
