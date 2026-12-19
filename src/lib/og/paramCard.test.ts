import { describe, expect, it } from 'vitest';
import { archiveBySlug, type ArchiveEntry } from '../params/archive.js';
import type { Overview, OverviewRow, ParamPage } from '../params/data.js';
import type { HistoryEvent } from '../params/history.js';
import {
  paramCardKey,
  paramCardModel,
  paramCardPath,
  paramCardVersion,
  paramsIndexCardModel,
  paramsIndexCardVersion,
  sampleSteps,
  SPARK_POINTS,
} from './paramCard.js';
import { paramCardHtml, paramValueSize } from './templates.js';

const entryOf = (slug: string): ArchiveEntry => {
  const e = archiveBySlug(slug);
  if (!e) throw new Error(`unknown slug ${slug}`);
  return e;
};

function ev(epoch: number, field: string, after: string | null, opts: Partial<HistoryEvent> = {}): HistoryEvent {
  return {
    epoch,
    era: 'Babbage',
    eraName: 'Vasil',
    changes: [{ field, before: null, after, rawBefore: null, rawAfter: after, rawUnit: null, rawUnitBefore: null }],
    decider: { kind: 'updateProposal', txIds: [] },
    bootstrap: false,
    retirement: false,
    ...opts,
  };
}

function page(slug: string, over: Partial<ParamPage> = {}): ParamPage {
  return {
    entry: entryOf(slug),
    current: { values: {}, retiredSince: null },
    events: [],
    open: [],
    freshness: { asOfEpoch: 600, currentEpoch: 600, behind: false },
    series: null,
    seriesMetric: null,
    latestTotals: null,
    inForce: {},
    eraMarks: [],
    ...over,
  };
}

const utxo = () =>
  page('utxo-cost-per-byte', {
    current: { values: { coins_per_utxo_size: '4310' }, retiredSince: null },
    events: [ev(290, 'coins_per_utxo_size', '4310.25'), ev(365, 'coins_per_utxo_size', '4310')],
    series: [
      { epoch: 290, value: 0.3 },
      { epoch: 365, value: 0.29 },
      { epoch: 600, value: 0.29 },
    ],
    seriesMetric: 'minAdaPlain',
  });

describe('paramCardModel', () => {
  it('carries the ledger name, the plain name and the normalised value', () => {
    const m = paramCardModel(utxo(), 'Minimum ada per byte');
    expect(m.ledgerKey).toBe('utxoCostPerByte');
    expect(m.plainName).toBe('Minimum ada per byte');
    expect(m.value).toBe('4,310 lovelace per byte');
    expect(m.retiredSince).toBeNull();
  });

  it('draws the value steps of the parameter itself, never the effect series', () => {
    const m = paramCardModel(utxo(), 'x');
    expect(m.spark).toHaveLength(SPARK_POINTS);
    expect(m.spark[0]).toBe(4310.25);
    expect(m.spark.at(-1)).toBe(4310);
  });

  it('draws a flat line for a rate that never changed while the rewards fall', () => {
    const p = page('monetary-expansion', {
      current: { values: { monetary_expand_rate: '0.003' }, retiredSince: null },
      events: [ev(208, 'monetary_expand_rate', '0.003')],
      series: [
        { epoch: 210, value: 40 },
        { epoch: 600, value: 10 },
      ],
      seriesMetric: 'yearlyReturnPer10k',
    });
    const m = paramCardModel(p, 'x');
    expect(m.spark).toHaveLength(SPARK_POINTS);
    expect(new Set(m.spark)).toEqual(new Set([0.003]));
  });

  it('follows every change of a numeric field up to the epoch the log has reached', () => {
    const p = page('max-tx-size', {
      current: { values: { max_tx_size: '16384' }, retiredSince: null },
      events: [ev(208, 'max_tx_size', '16384'), ev(300, 'max_tx_size', '32768'), ev(400, 'max_tx_size', '16384')],
    });
    const m = paramCardModel(p, 'x');
    expect(m.spark).toHaveLength(SPARK_POINTS);
    expect(m.spark[0]).toBe(16384);
    expect(Math.max(...m.spark)).toBe(32768);
    // The step series runs on to the epoch the log has reached.
    expect(m.spark.at(-1)).toBe(16384);
  });

  it('shows a retired parameter with its last value and the era that removed it', () => {
    const p = page('min-utxo-value', {
      current: { values: { min_utxo_value: '1000000' }, retiredSince: 'Alonzo' },
      events: [ev(208, 'min_utxo_value', '1000000'), ev(290, 'min_utxo_value', null, { retirement: true })],
    });
    const m = paramCardModel(p, 'Minimum ada per output');
    expect(m.value).toBe('1 ada');
    expect(m.retiredSince).toBe('Alonzo');
  });

  it('never puts a cost model value on the card', () => {
    const p = page('cost-models', {
      current: { values: { cost_models: '987654321' }, retiredSince: null },
      events: [ev(290, 'cost_models', null, { era: 'Alonzo' }), ev(537, 'cost_models', null, { era: 'Conway' })],
    });
    const m = paramCardModel(p, 'Script cost tables');
    expect(m.value).toBe('one table per Plutus version');
    expect(m.spark).toEqual([]);
    expect(m.subValues).toEqual([
      { label: 'Plutus versions', value: 'V1, V2, V3' },
      { label: 'Last change', value: 'Epoch 537' },
    ]);
    expect(JSON.stringify(m)).not.toContain('987654321');
    expect(paramCardHtml(m)).not.toContain('987654321');
  });

  it('names only the Plutus versions of an era it knows', () => {
    const p = page('cost-models', { events: [ev(400, 'cost_models', null, { era: 'Babbage' })] });
    expect(paramCardModel(p, 'x').subValues[0]).toEqual({ label: 'Plutus versions', value: 'V1, V2' });
    const future = page('cost-models', { events: [ev(900, 'cost_models', null, { era: 'Dijkstra' })] });
    expect(paramCardModel(future, 'x').subValues).toEqual([{ label: 'Last change', value: 'Epoch 900' }]);
  });

  it('lists the key DRep thresholds in a fixed order with the page labels', () => {
    const p = page('drep-voting-thresholds', {
      current: {
        values: {
          dvt_p_p_gov_group: '0.75',
          dvt_treasury_withdrawal: '0.67',
          dvt_hard_fork_initiation: '0.6',
          dvt_motion_no_confidence: '0.67',
          dvt_update_to_constitution: '0.75',
        },
        retiredSince: null,
      },
      events: [ev(507, 'dvt_p_p_gov_group', '0.75')],
    });
    expect(paramCardModel(p, 'x').subValues).toEqual([
      { label: 'Motion of no confidence', value: '67%' },
      { label: 'Hard fork initiation', value: '60%' },
      { label: 'Treasury withdrawal', value: '67%' },
      { label: 'New constitution', value: '75%' },
    ]);
  });

  it('lists the key pool thresholds and skips the ones without a value', () => {
    const p = page('pool-voting-thresholds', {
      current: { values: { pvt_hard_fork_initiation: '0.51', pvtpp_security_group: '0.51' }, retiredSince: null },
      events: [ev(507, 'pvt_hard_fork_initiation', '0.51')],
    });
    expect(paramCardModel(p, 'x').subValues).toEqual([
      { label: 'Hard fork initiation', value: '51%' },
      { label: 'Security relevant parameter changes', value: '51%' },
    ]);
  });

  it('shows both halves of the execution unit limits', () => {
    const p = page('max-tx-execution-units', {
      current: { values: { max_tx_ex_mem: '14000000', max_tx_ex_steps: '10000000000' }, retiredSince: null },
      events: [ev(290, 'max_tx_ex_mem', '14000000')],
    });
    expect(paramCardModel(p, 'x').subValues).toEqual([
      { label: 'Memory', value: '14,000,000' },
      { label: 'Steps', value: '10,000,000,000' },
    ]);
  });

  it('keeps a single value parameter and the protocol version free of sub-values', () => {
    expect(paramCardModel(utxo(), 'x').subValues).toEqual([]);
    const pv = page('protocol-version', {
      current: { values: { protocol_major: '10', protocol_minor: '0' }, retiredSince: null },
      events: [ev(537, 'protocol_major', '10')],
    });
    expect(paramCardModel(pv, 'x').subValues).toEqual([]);
  });

  it('summarises a composite and draws no line for it', () => {
    const p = page('drep-voting-thresholds', {
      current: { values: { dvt_p_p_gov_group: '0.75', dvt_motion_no_confidence: '0.67' }, retiredSince: null },
      events: [ev(507, 'dvt_p_p_gov_group', '0.75')],
    });
    const m = paramCardModel(p, 'x');
    expect(m.value).toBe('2 thresholds');
    expect(m.spark).toEqual([]);
  });

  it('says so when the log holds no value', () => {
    expect(paramCardModel(page('max-tx-size'), 'x').value).toBe('No value logged yet');
  });
});

describe('sampleSteps', () => {
  it('holds each value until the next point, evenly over the epochs', () => {
    expect(
      sampleSteps(
        [
          { epoch: 0, value: 1 },
          { epoch: 9, value: 3 },
          { epoch: 10, value: 3 },
        ],
        11,
      ),
    ).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3]);
  });

  it('gives nothing for fewer than two points', () => {
    expect(sampleSteps([{ epoch: 3, value: 1 }], 10)).toEqual([]);
  });
});

describe('paramCardVersion', () => {
  it('is stable for the same page', () => {
    expect(paramCardVersion(utxo(), 'a')).toBe(paramCardVersion(utxo(), 'a'));
  });

  it('changes with the last event epoch', () => {
    const p = utxo();
    const later = { ...p, events: [...p.events, ev(620, 'coins_per_utxo_size', '4310')] };
    expect(paramCardVersion(later, 'a')).not.toBe(paramCardVersion(p, 'a'));
  });

  it('changes with the current value', () => {
    const p = utxo();
    const other = { ...p, current: { values: { coins_per_utxo_size: '4311' }, retiredSince: null } };
    expect(paramCardVersion(other, 'a')).not.toBe(paramCardVersion(p, 'a'));
  });

  it('changes with the plain name', () => {
    expect(paramCardVersion(utxo(), 'a')).not.toBe(paramCardVersion(utxo(), 'b'));
  });

  const totals = (epoch: number) => ({ epoch, reservesAda: 1, treasuryAda: 1, supplyAda: 1 }) as ParamPage['latestTotals'];

  it('ignores the reward series and the totals epoch', () => {
    const rho = (epoch: number) =>
      page('monetary-expansion', {
        current: { values: { monetary_expand_rate: '0.003' }, retiredSince: null },
        events: [ev(208, 'monetary_expand_rate', '0.003')],
        series: [
          { epoch: 210, value: 4 },
          { epoch: epoch, value: 3 },
        ],
        seriesMetric: 'yearlyReturnPer10k',
        latestTotals: totals(epoch),
      });
    expect(paramCardVersion(rho(600), 'a')).toBe(paramCardVersion(rho(601), 'a'));
  });

  it('does not turn over when only the epoch the log has reached moves on', () => {
    const a = utxo();
    const b = { ...a, freshness: { asOfEpoch: 650, currentEpoch: 650, behind: false } };
    expect(paramCardVersion(a, 'a')).toBe(paramCardVersion(b, 'a'));
  });

  it('changes with an earlier step of the line', () => {
    const a = utxo();
    const b = { ...a, events: [ev(290, 'coins_per_utxo_size', '4000'), a.events[1]] };
    expect(paramCardVersion(a, 'a')).not.toBe(paramCardVersion(b, 'a'));
  });
});

describe('card paths', () => {
  it('keys the stored card by network, slug and version', () => {
    expect(paramCardKey('mainnet', 'tx-fee-fixed', 'abc')).toBe('og-cards/mainnet/protocol-parameters/tx-fee-fixed-abc.png');
    expect(paramCardPath('tx-fee-fixed', 'abc')).toBe('/og/protocol-parameters/tx-fee-fixed.png?v=abc');
    expect(paramCardPath(null, 'abc')).toBe('/og/protocol-parameters.png?v=abc');
  });
});

describe('paramsIndexCardModel', () => {
  const row = (slug: string, changeCount: number, retiredSince: string | null = null): OverviewRow => ({
    entry: entryOf(slug),
    current: { values: {}, retiredSince },
    first: null,
    lastChange: null,
    retirement: null,
    changeCount,
    open: [],
  });
  const overview = (over: Partial<Overview> = {}): Overview => ({
    rows: [row('tx-fee-fixed', 2), row('max-tx-size', 3), row('min-utxo-value', 1, 'Alonzo')],
    strip: [],
    firstYear: 2020,
    firstEpoch: 208,
    freshness: { asOfEpoch: 600, currentEpoch: 600, behind: false },
    protocol: { major: 10, minor: 0, name: 'Plomin' },
    ...over,
  });

  it('counts the current parameters and every change, with the protocol version', () => {
    const m = paramsIndexCardModel(overview());
    expect(m.stats).toEqual([
      { value: '2', label: 'parameters in use' },
      { value: '6', label: 'changes since 2020' },
      { value: '10.0', label: 'protocol version, Plomin' },
    ]);
  });

  it('changes its version with the counts and the protocol version, not with the clock', () => {
    const base = paramsIndexCardVersion(overview());
    expect(paramsIndexCardVersion(overview({ freshness: { asOfEpoch: 601, currentEpoch: 601, behind: false } }))).toBe(base);
    expect(paramsIndexCardVersion(overview({ protocol: { major: 10, minor: 1, name: 'Plomin' } }))).not.toBe(base);
    expect(paramsIndexCardVersion(overview({ rows: [row('tx-fee-fixed', 3)] }))).not.toBe(base);
  });
});

describe('paramCardHtml', () => {
  it('shows the names, the value and the line', () => {
    const html = paramCardHtml(paramCardModel(utxo(), 'Minimum ada per byte'));
    expect(html).toContain('utxoCostPerByte');
    expect(html).toContain('Minimum ada per byte');
    expect(html).toContain('4,310 lovelace per byte');
    expect(html).toContain('data:image/svg+xml;base64,');
  });

  it('drops the line when there is nothing to draw and notes a retirement', () => {
    const html = paramCardHtml({ ledgerKey: 'minUTxOValue', plainName: 'x', value: '1 ada', spark: [], subValues: [], retiredSince: 'Alonzo' });
    expect(html).toContain('Last value, retired since Alonzo');
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  it('lists the sub-values in place of the line', () => {
    const html = paramCardHtml({
      ledgerKey: 'dRepVotingThresholds',
      plainName: 'x',
      value: '10 thresholds',
      spark: [],
      subValues: [{ label: 'Hard fork initiation', value: '60%' }],
      retiredSince: null,
    });
    expect(html).toContain('Hard fork initiation');
    expect(html).toContain('60%');
  });
});

describe('paramValueSize', () => {
  it('keeps short values at full size and shrinks long ones to fit one line', () => {
    expect(paramValueSize('0.3%', 560)).toBe(56);
    const long = paramValueSize('4,310 lovelace per byte', 560);
    expect(long).toBeLessThan(56);
    expect(long).toBeGreaterThanOrEqual(30);
    expect(paramValueSize('one table per Plutus version', 560)).toBeLessThanOrEqual(long);
  });

  it('gives a full width value the full size', () => {
    expect(paramValueSize('44 lovelace per byte', 1010)).toBe(56);
  });
});
