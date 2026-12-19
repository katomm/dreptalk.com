import { describe, expect, it } from 'vitest';
import type { StripPoint } from '@/lib/params/data.js';
import { bandLabels, foldStrip, placeLabels } from './strip.js';

const D = 'decentralisation-param';
const NAMES = { [D]: 'Decentralisation' };

function point(epoch: number, slugs: string[], single: StripPoint['single'], eraName = 'Shelley'): StripPoint {
  return { epoch, eraName, slugs, changes: slugs.length, decidedOnChain: false, hardFork: false, single };
}

// The mainnet decentralisation steps (change epochs from the log): 211 to 234,
// 242 to 254, 256 and 257. Epoch 234 also changes k, and the Mary hard fork in
// epoch 251 shares its epoch with a step, so neither is a lone change. The
// Allegra hard fork in epoch 236 sits between the runs.
const D_EPOCHS = [...Array.from({ length: 24 }, (_, i) => 211 + i), ...Array.from({ length: 13 }, (_, i) => 242 + i), 256, 257];

function mainnetStrip(): StripPoint[] {
  const out: StripPoint[] = [];
  let d = 1;
  for (const epoch of D_EPOCHS) {
    const before = d;
    d = epoch === 257 ? 0 : Math.round((d - 0.02) * 100) / 100;
    if (epoch === 234) {
      out.push(point(epoch, [D, 'stake-pool-target-num'], null));
    } else if (epoch === 251) {
      out.push({ ...point(epoch, [D, 'protocol-version'], null, 'Mary'), hardFork: true });
    } else {
      out.push(point(epoch, [D], { slug: D, before: String(before), after: String(d) }));
    }
    if (epoch === 234) out.push({ ...point(236, ['protocol-version'], { slug: 'protocol-version', before: '2', after: '3' }, 'Allegra'), hardFork: true });
  }
  out.push(point(290, ['min-utxo-value', 'utxo-cost-per-byte', 'cost-models'], null, 'Alonzo'));
  return out;
}

describe('foldStrip', () => {
  it('folds the decentralisation steps into bands, split where another change shares the epoch', () => {
    const folded = foldStrip(mainnetStrip(), NAMES);
    const bands = folded.filter((f) => f.kind === 'band');
    expect(bands.map((b) => [b.from, b.to, b.steps])).toEqual([
      [211, 233, 23],
      [242, 250, 9],
      [252, 257, 5],
    ]);
    expect(bands[0].label).toBe('Decentralisation 1 to 0.54');
    expect(bands[2].label).toMatch(/ to 0$/);

    const points = folded.filter((f) => f.kind === 'point').map((f) => (f.kind === 'point' ? f.point.epoch : null));
    expect(points).toEqual([234, 236, 251, 290]);
    // Order follows the strip.
    expect(folded.map((f) => (f.kind === 'band' ? f.from : f.point.epoch))).toEqual([211, 234, 236, 242, 251, 252, 290]);
  });

  it('labels bands split by a shared epoch once, counting the shared step, and keeps a run apart after another change', () => {
    expect(bandLabels(foldStrip(mainnetStrip(), NAMES), NAMES)).toEqual([
      { from: 211, to: 233, label: 'Decentralisation 1 to 0.54', steps: 23 },
      // 251 also changes the protocol version, its step counts.
      { from: 242, to: 257, label: 'Decentralisation 0.52 to 0', steps: 15 },
    ]);
  });

  it('merges across every shared step when nothing else sits between the bands', () => {
    const strip = mainnetStrip().filter((p) => p.epoch !== 236);
    expect(bandLabels(foldStrip(strip, NAMES), NAMES)).toEqual([{ from: 211, to: 257, label: 'Decentralisation 1 to 0', steps: 39 }]);
  });

  it('labels a whole run from 1 to 0 by its first before and last after', () => {
    const strip = D_EPOCHS.filter((e) => e !== 234).map((epoch, i, all) =>
      point(epoch, [D], { slug: D, before: i === 0 ? '1' : '0.5', after: i === all.length - 1 ? '0' : '0.5' }),
    );
    const folded = foldStrip(strip, NAMES);
    expect(folded).toHaveLength(1);
    expect(folded[0]).toMatchObject({ kind: 'band', from: 211, to: 257, label: 'Decentralisation 1 to 0' });
  });

  it('does not fold six lone changes of different parameters', () => {
    const slugs = ['tx-fee-per-byte', 'tx-fee-fixed', 'min-pool-cost', 'stake-pool-target-num', 'max-tx-size', 'max-block-body-size'];
    const strip = slugs.map((slug, i) => point(300 + i, [slug], { slug, before: '1', after: '2' }));
    const folded = foldStrip(strip, NAMES);
    expect(folded.every((f) => f.kind === 'point')).toBe(true);
    expect(folded).toHaveLength(6);
  });

  it('keeps a run shorter than minRun as points', () => {
    const strip = [211, 212, 213, 214].map((epoch) => point(epoch, [D], { slug: D, before: '1', after: '0.9' }));
    expect(foldStrip(strip, NAMES).every((f) => f.kind === 'point')).toBe(true);
    expect(foldStrip(strip, NAMES, 4).map((f) => f.kind)).toEqual(['band']);
  });
});

describe('placeLabels', () => {
  it('anchors labels at the edges instead of clipping them', () => {
    const [left, right] = placeLabels(
      [
        { x: 2, text: 'Allegra', anchor: 'middle' },
        { x: 995, text: 'van Rossem', anchor: 'middle' },
      ],
      1000,
      { pad: 12 },
    );
    expect(left).toMatchObject({ anchor: 'start', x: 12, row: 0 });
    expect(right).toMatchObject({ anchor: 'end', x: 988, row: 0 });
  });

  it('moves a close neighbour to the second row and drops a third', () => {
    const placed = placeLabels(
      [
        { x: 100, text: 'Allegra', anchor: 'middle' },
        { x: 120, text: 'Mary', anchor: 'middle' },
        { x: 130, text: 'Alonzo', anchor: 'middle' },
      ],
      1000,
    );
    expect(placed.map((p) => [p.text, p.row])).toEqual([
      ['Allegra', 0],
      ['Mary', 1],
    ]);
  });
});

