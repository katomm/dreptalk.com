import { afterEach, describe, expect, test, vi } from 'vitest';
import mainnetProtocolMajor from './__fixtures__/mainnetProtocolMajor.json';
import { archiveBySlug } from './archive.js';
import { updateProposalTxIds } from './eras.js';
import {
  changeCount,
  currentValue,
  historyEvents,
  type LogRow,
  majorAt,
  majorTimeline,
  normaliseValue,
} from './history.js';

function row(paramKey: string, epoch: number, valueJson: string): LogRow {
  return { paramKey, epoch, valueJson, govActionId: null };
}

const TIMELINE = majorTimeline(mainnetProtocolMajor.map(([epoch, major]) => row('protocol_major', epoch, `"${major}"`)));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('history', () => {
  test('the major timeline and lookups', () => {
    expect(TIMELINE).toEqual(mainnetProtocolMajor);
    expect(majorAt(TIMELINE, 208)).toBe(2);
    expect(majorAt(TIMELINE, 364)).toBe(6);
    expect(majorAt(TIMELINE, 507)).toBe(9);
    expect(majorAt(TIMELINE, 700)).toBe(11);
    expect(majorAt(TIMELINE, 100)).toBe(0);
  });

  test('per word values become per byte before Babbage', () => {
    expect(normaliseValue('coins_per_utxo_size', '"34482"', 5)).toBe('4310.25');
    expect(normaliseValue('coins_per_utxo_size', '"4310"', 7)).toBe('4310');
    expect(normaliseValue('min_utxo_value', 'null', 5)).toBeNull();
  });

  test('decimals are written without exponent notation', () => {
    expect(normaliseValue('decentralisation', '0.02', 4)).toBe('0.02');
    expect(normaliseValue('price_step', '7.21e-05', 9)).toBe('0.0000721');
    expect(normaliseValue('price_mem', '5.77e-2', 9)).toBe('0.0577');
    expect(normaliseValue('min_fee_a', '"44"', 9)).toBe('44');
    expect(normaliseValue('cost_models', '{"PlutusV1":[1]}', 9)).toBeNull();
  });

  test('min utxo value is retired at Alonzo, not zero', () => {
    const rows = [row('min_utxo_value', 208, '"1000000"'), row('min_utxo_value', 290, '"0"')];
    const cur = currentValue(archiveBySlug('min-utxo-value')!, rows, TIMELINE);
    expect(cur.values.min_utxo_value).toBe('1000000');
    expect(cur.retiredSince).toBe('Alonzo');
    const ev = historyEvents(archiveBySlug('min-utxo-value')!, rows, TIMELINE, 'mainnet');
    expect(ev.at(-1)!.retirement).toBe(true);
    expect(ev.at(-1)!.changes[0]).toMatchObject({ before: '1000000', after: null });
    expect(changeCount(ev)).toBe(0);
  });

  test('decentralisation keeps 0 from 257 and is retired at Babbage without a log row', () => {
    const rows = [row('decentralisation', 208, '"1"'), row('decentralisation', 256, '0.02'), row('decentralisation', 257, '"0"')];
    const cur = currentValue(archiveBySlug('decentralisation-param')!, rows, TIMELINE);
    expect(cur.values.decentralisation).toBe('0');
    expect(cur.retiredSince).toBe('Babbage');
    const before = currentValue(archiveBySlug('decentralisation-param')!, rows, TIMELINE.filter(([e]) => e < 365));
    expect(before.retiredSince).toBeNull();
  });

  test('Chang epoch rows without a link are Conway genesis', () => {
    const ev = historyEvents(archiveBySlug('drep-deposit')!, [row('drep_deposit', 507, '"500000000"')], TIMELINE, 'mainnet');
    expect(ev[0].decider).toEqual({ kind: 'conwayGenesis' });
    expect(ev[0]).toMatchObject({ era: 'Conway', eraName: 'Chang', bootstrap: false, retirement: false });
    expect(changeCount(ev)).toBe(0);
  });

  test('hard fork rows before Chang carry the roadmap transactions, preprod none', () => {
    const pv = archiveBySlug('protocol-version')!;
    const rows = [row('protocol_major', 208, '"2"'), row('protocol_major', 507, '"9"')];
    const main = historyEvents(pv, rows, TIMELINE, 'mainnet');
    expect(main[0].decider).toEqual({ kind: 'updateProposal', txIds: [] });
    expect(main[1].decider).toEqual({ kind: 'updateProposal', txIds: updateProposalTxIds('mainnet', 9) });
    expect(main[1].bootstrap).toBe(false);
    expect(historyEvents(pv, rows, TIMELINE, 'preprod')[1].decider).toEqual({ kind: 'updateProposal', txIds: [] });
  });

  test('a first logged value is first at Shelley, Alonzo and after Chang', () => {
    expect(historyEvents(archiveBySlug('tx-fee-per-byte')!, [row('min_fee_a', 208, '"44"')], TIMELINE, 'mainnet')[0].decider).toEqual({ kind: 'first' });
    const alonzo = historyEvents(archiveBySlug('utxo-cost-per-byte')!, [row('coins_per_utxo_size', 290, '"34482"'), row('coins_per_utxo_size', 365, '"4310"')], TIMELINE, 'mainnet');
    expect(alonzo[0].decider).toEqual({ kind: 'first' });
    expect(alonzo[1].decider).toEqual({ kind: 'updateProposal', txIds: [] });
    const later = historyEvents(archiveBySlug('drep-deposit')!, [row('drep_deposit', 600, '"500000000"')], TIMELINE, 'mainnet');
    expect(later[0].decider).toEqual({ kind: 'first' });
    expect(later[0]).toMatchObject({ era: 'Conway', eraName: 'Plomin' });
  });

  test('a linked Conway row and the bootstrap window', () => {
    const ev = historyEvents(archiveBySlug('tx-fee-per-byte')!, [row('min_fee_a', 208, '"44"'), { ...row('min_fee_a', 526, '"45"'), govActionId: 'x#0' }], TIMELINE, 'mainnet');
    expect(ev[1].decider).toEqual({ kind: 'govAction', id: 'x#0' });
    expect(ev[1].bootstrap).toBe(true);
    expect(ev[0].bootstrap).toBe(false);
    expect(changeCount(ev)).toBe(1);
  });

  test('a Conway row without a link is unlinked and warned once per event', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rows = [row('min_fee_a', 208, '"44"'), row('min_fee_a', 600, '"46"')];
    const ev = historyEvents(archiveBySlug('tx-fee-per-byte')!, rows, TIMELINE, 'mainnet');
    expect(ev[1].decider).toEqual({ kind: 'unlinked' });
    expect(ev[1].bootstrap).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('two sub-values in one epoch are one event', () => {
    const rows = [row('max_tx_ex_mem', 290, '"10000000"'), row('max_tx_ex_steps', 290, '"10000000000"'), row('max_tx_ex_mem', 319, '"14000000"'), row('max_tx_ex_steps', 319, '"10000000000"')];
    const ev = historyEvents(archiveBySlug('max-tx-execution-units')!, rows, TIMELINE, 'mainnet');
    expect(ev).toHaveLength(2);
    expect(ev[1].changes).toHaveLength(2);
    expect(changeCount(ev)).toBe(1);
  });

  test('per word raw values are kept for the timeline', () => {
    const ev = historyEvents(archiveBySlug('utxo-cost-per-byte')!, [row('coins_per_utxo_size', 290, '"34482"'), row('coins_per_utxo_size', 365, '"4310"')], TIMELINE, 'mainnet');
    expect(ev[0].changes[0]).toMatchObject({ after: '4310.25', rawAfter: '34482', rawUnit: 'perWord' });
    expect(ev[1].changes[0]).toMatchObject({ before: '4310.25', after: '4310', rawUnit: null });
    expect(ev[0].changes[0].rawUnitBefore).toBeNull();
    expect(ev[1].changes[0]).toMatchObject({ rawBefore: '34482', rawUnitBefore: 'perWord' });
  });

  test('retirement events take the hard fork decider', () => {
    const minUtxo = historyEvents(archiveBySlug('min-utxo-value')!, [row('min_utxo_value', 208, '"1000000"'), row('min_utxo_value', 290, '"0"')], TIMELINE, 'mainnet');
    expect(minUtxo.map((e) => [e.epoch, e.retirement])).toEqual([[208, false], [290, true]]);
    expect(minUtxo[1].decider).toEqual({ kind: 'updateProposal', txIds: [] });

    const dec = archiveBySlug('decentralisation-param')!;
    const rows = [row('decentralisation', 208, '"1"'), row('decentralisation', 256, '0.02'), row('decentralisation', 257, '"0"')];
    const main = historyEvents(dec, rows, TIMELINE, 'mainnet');
    expect(main.map((e) => [e.epoch, e.retirement])).toEqual([[208, false], [256, false], [257, false], [365, true]]);
    expect(main[3]).toMatchObject({ era: 'Babbage', eraName: 'Vasil', bootstrap: false });
    expect(main[3].changes).toEqual([{ field: 'decentralisation', before: '0', after: null, rawBefore: '0', rawAfter: null, rawUnit: null, rawUnitBefore: null }]);
    expect(main[3].decider).toEqual({ kind: 'updateProposal', txIds: updateProposalTxIds('mainnet', 7) });
    expect(updateProposalTxIds('mainnet', 7)).toHaveLength(2);
    expect(changeCount(main)).toBe(2);
    expect(historyEvents(dec, rows, TIMELINE, 'preprod')[3].decider).toEqual({ kind: 'updateProposal', txIds: [] });
    expect(historyEvents(dec, rows, TIMELINE.filter(([e]) => e < 365), 'mainnet')).toHaveLength(3);
  });

  test('a lone protocol minor row before Chang is an update proposal without IDs', () => {
    const ev = historyEvents(archiveBySlug('protocol-version')!, [row('protocol_minor', 365, '"0"'), row('protocol_minor', 400, '"1"')], TIMELINE, 'mainnet');
    expect(ev[1].decider).toEqual({ kind: 'updateProposal', txIds: [] });
  });

  test('cost model events carry no values', () => {
    const ev = historyEvents(archiveBySlug('cost-models')!, [row('cost_models', 290, '{"PlutusV1":[1]}'), row('cost_models', 507, '{"PlutusV1":[2]}')], TIMELINE, 'mainnet');
    expect(ev[1].changes[0]).toMatchObject({ before: null, after: null, rawBefore: null, rawAfter: null });
    expect(ev[1].decider).toEqual({ kind: 'conwayGenesis' });
  });
});
