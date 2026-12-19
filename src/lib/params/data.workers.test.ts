/// <reference types="@cloudflare/workers-types" />
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { epochStartUnix, resolveNetwork } from '../config/network.js';
import { paramCardPath, paramCardVersion } from '../og/paramCard.js';
import { ARCHIVE } from './archive.js';
import { loadChangeSummaries, loadOpenProposals, loadOverview, loadParamPage, payloadFieldValues } from './data.js';
import { loadEpochTotals } from './epochTotals.js';

const mainnet = resolveNetwork('mainnet');
const preprod = resolveNetwork('preprod');

// One hour into the given epoch, in unix ms.
const nowIn = (epoch: number, cfg = mainnet) => (epochStartUnix(epoch, cfg) + 3600) * 1000;

// A cost model value that must never reach the client.
const COST_MODEL_MARKER = 987654321;

// [param_key, epoch, value_json, gov_action_id]
type Seed = [string, number, string, string | null];

const MAINNET_LOG: Seed[] = [
  ['protocol_major', 208, '"2"', null],
  ['protocol_minor', 208, '"0"', null],
  ['protocol_major', 236, '"3"', null],
  ['protocol_major', 251, '"4"', null],
  ['protocol_major', 290, '"5"', null],
  ['protocol_major', 298, '"6"', null],
  ['protocol_major', 365, '"7"', null],
  ['protocol_major', 394, '"8"', null],
  ['protocol_major', 507, '"9"', null],
  ['protocol_major', 537, '"10"', 'hf537#0'],
  ['min_fee_a', 208, '"44"', null],
  ['min_fee_b', 208, '"155381"', null],
  ['min_utxo_value', 208, '"1000000"', null],
  ['min_utxo_value', 290, '"0"', null],
  ['key_deposit', 208, '"2000000"', null],
  ['monetary_expand_rate', 208, '0.003', null],
  ['treasury_growth_rate', 208, '0.2', null],
  ['influence', 208, '0.3', null],
  ['optimal_pool_count', 208, '"150"', null],
  ['optimal_pool_count', 234, '"500"', null],
  ['min_pool_cost', 208, '"340000000"', null],
  ['coins_per_utxo_size', 290, '"34482"', null],
  ['coins_per_utxo_size', 365, '"4310"', null],
  ['cost_models', 290, `{"PlutusV1":[${COST_MODEL_MARKER}]}`, null],
  ['gov_action_lifetime', 507, '"6"', null],
  ['min_fee_ref_script_cost_per_byte', 507, '15', null],
  ['dvt_p_p_gov_group', 507, '0.75', null],
  ['dvt_p_p_gov_group', 600, '0.8', 'pc600#0'],
];

async function seedLog(rows: Seed[], lastEpoch: number) {
  await env.DB.batch(
    rows.map(([k, e, v, g]) =>
      env.DB.prepare('INSERT INTO param_changes (param_key, epoch, value_json, gov_action_id) VALUES (?, ?, ?, ?)').bind(k, e, v, g),
    ),
  );
  await env.DB.prepare('INSERT INTO param_log_state (id, last_epoch) VALUES (1, ?)').bind(lastEpoch).run();
}

async function seedProposal(id: string, status: string, contents: Record<string, unknown>, type = 'ParameterChange') {
  const payload = JSON.stringify({ tag: type, contents: [null, contents, null] });
  await env.DB.prepare(
    `INSERT INTO governance_actions (id, type, title, status, onchain_payload, created_at, last_synced_at)
     VALUES (?, ?, ?, ?, ?, 0, 0)`,
  )
    .bind(id, type, `Proposal ${id}`, status, payload)
    .run();
}

async function seedTotals(fromEpoch: number, toEpoch: number) {
  const stmts = [];
  for (let e = fromEpoch; e <= toEpoch; e++) {
    stmts.push(
      env.DB.prepare('INSERT INTO epoch_totals (epoch, reserves, treasury, supply, computed_at) VALUES (?, ?, ?, ?, 0)').bind(
        e,
        `${7_000_000_000_000_000n - BigInt(e) * 1_000_000_000_000n}`,
        '1000000000000000',
        `${38_000_000_000_000_000n + BigInt(e) * 1_000_000_000_000n}`,
      ),
    );
  }
  await env.DB.batch(stmts);
}

describe('payloadFieldValues', () => {
  it('splits execution units into their memory and steps fields', () => {
    expect(payloadFieldValues('maxTxExecutionUnits', { memory: 14000000, steps: 10000000000 })).toEqual({
      max_tx_ex_mem: 14000000,
      max_tx_ex_steps: 10000000000,
    });
  });

  it('maps a DRep threshold to its dvt_ field', () => {
    expect(payloadFieldValues('dRepVotingThresholds', { ppGovGroup: 0.8 })).toEqual({ dvt_p_p_gov_group: 0.8 });
  });

  it('maps pool thresholds, prices and old payload names', () => {
    expect(payloadFieldValues('poolVotingThresholds', { ppSecurityGroup: 0.6, motionNoConfidence: { numerator: 51, denominator: 100 } })).toEqual({
      pvtpp_security_group: 0.6,
      pvt_motion_no_confidence: 0.51,
    });
    expect(payloadFieldValues('executionUnitPrices', { priceMemory: 0.0577, priceSteps: { numerator: 721, denominator: 10000000 } })).toEqual({
      price_mem: 0.0577,
      price_step: 0.0000721,
    });
    expect(payloadFieldValues('minFeeA', 50)).toEqual({ min_fee_a: 50 });
    expect(payloadFieldValues('costModels', { PlutusV1: [1, 2, 3] })).toEqual({});
  });
});

describe('loadOverview', () => {
  it('shows a log behind the clock, open proposals and retired values', async () => {
    await seedLog(MAINNET_LOG, 670);
    await seedProposal('ratified#0', 'ratified', { txFeePerByte: 47 });
    await seedProposal('enacted#0', 'enacted', { txFeePerByte: 50 });
    await seedProposal('info#0', 'active', { txFeePerByte: 51 }, 'InfoAction');

    const o = await loadOverview(env.DB, mainnet, nowIn(674));
    expect(o.freshness).toEqual({ asOfEpoch: 670, currentEpoch: 674, behind: true });
    expect(o.firstYear).toBe(2020);
    expect(o.protocol).toEqual({ major: 10, minor: 0, name: 'Plomin' });

    const fee = o.rows.find((r) => r.entry.slug === 'tx-fee-per-byte')!;
    expect(fee.open).toEqual([{ id: 'ratified#0', title: 'Proposal ratified#0', status: 'ratified', values: { min_fee_a: 47 } }]);
    expect(fee.current.values).toEqual({ min_fee_a: '44' });
    expect(fee.lastChange).toBeNull();
    expect(fee.changeCount).toBe(0);
    expect(fee.first).toEqual({ epoch: 208, eraName: 'Shelley' });
    expect(o.firstEpoch).toBe(208);
    // A parameter that first appears at Chang is unchanged since Chang, not since the log's start.
    expect(o.rows.find((r) => r.entry.slug === 'gov-action-lifetime')!.first).toEqual({ epoch: 507, eraName: 'Chang' });

    const minUtxo = o.rows.find((r) => r.entry.slug === 'min-utxo-value')!;
    expect(minUtxo.current).toEqual({ values: { min_utxo_value: '1000000' }, retiredSince: 'Alonzo' });
    expect(minUtxo.retirement).toEqual({ epoch: 290, era: 'Alonzo' });
    expect(fee.retirement).toBeNull();

    const k = o.rows.find((r) => r.entry.slug === 'stake-pool-target-num')!;
    expect(k.lastChange).toEqual({ epoch: 234, eraName: 'Shelley' });
    expect(k.changeCount).toBe(1);
  });

  it('builds the strip from change epochs only', async () => {
    await seedLog(MAINNET_LOG, 670);
    const o = await loadOverview(env.DB, mainnet, nowIn(670));
    expect(o.freshness.behind).toBe(false);
    const epochs = o.strip.map((p) => p.epoch);
    expect(epochs).not.toContain(208);
    expect(epochs).toEqual([...epochs].sort((a, b) => a - b));

    const k = o.strip.find((p) => p.epoch === 234)!;
    expect(k).toMatchObject({ eraName: 'Shelley', slugs: ['stake-pool-target-num'], changes: 1, decidedOnChain: false, hardFork: false });
    expect(k.single).toEqual({ slug: 'stake-pool-target-num', before: '150', after: '500' });

    const plomin = o.strip.find((p) => p.epoch === 537)!;
    expect(plomin).toMatchObject({ eraName: 'Plomin', slugs: ['protocol-version'], changes: 1, hardFork: true, decidedOnChain: true });

    const gov = o.strip.find((p) => p.epoch === 600)!;
    expect(gov).toMatchObject({ slugs: ['drep-voting-thresholds'], decidedOnChain: true, hardFork: false });
    expect(gov.single).toEqual({ slug: 'drep-voting-thresholds', before: '0.75', after: '0.8' });
  });

  it('counts one change per parameter in a strip epoch', async () => {
    await seedLog(
      [
        ...MAINNET_LOG,
        ['dvt_p_p_network_group', 507, '0.67', null],
        ['dvt_p_p_network_group', 600, '0.7', 'pc600#0'],
        ['min_fee_a', 600, '"45"', 'pc600#0'],
      ],
      670,
    );
    const o = await loadOverview(env.DB, mainnet, nowIn(670));
    const p = o.strip.find((x) => x.epoch === 600)!;
    expect(p.slugs.sort()).toEqual(['drep-voting-thresholds', 'tx-fee-per-byte']);
    expect(p.changes).toBe(2);
    expect(p.single).toBeNull();
  });

  it('places an open execution units proposal on both sub-fields', async () => {
    await seedLog(MAINNET_LOG, 670);
    await seedProposal('exu#0', 'active', { maxTxExecutionUnits: { steps: 10000000000, memory: 16500000 } });
    const o = await loadOverview(env.DB, mainnet, nowIn(670));
    expect(o.rows.find((r) => r.entry.slug === 'max-tx-execution-units')!.open).toEqual([
      { id: 'exu#0', title: 'Proposal exu#0', status: 'active', values: { max_tx_ex_mem: 16500000, max_tx_ex_steps: 10000000000 } },
    ]);
  });

  it('never returns a cost model value', async () => {
    await seedLog(MAINNET_LOG, 670);
    await seedProposal('cm#0', 'active', { costModels: { PlutusV2: [COST_MODEL_MARKER] } });
    const o = await loadOverview(env.DB, mainnet, nowIn(674));
    expect(JSON.stringify(o)).not.toContain(String(COST_MODEL_MARKER));
    expect(o.rows.find((r) => r.entry.slug === 'cost-models')!.open).toHaveLength(1);
  });

  it('ignores log rows beyond the logged epoch', async () => {
    await seedLog([...MAINNET_LOG, ['min_fee_a', 671, '"45"', null]], 670);
    const o = await loadOverview(env.DB, mainnet, nowIn(674));
    expect(o.rows.find((r) => r.entry.slug === 'tx-fee-per-byte')!.current.values).toEqual({ min_fee_a: '44' });
  });

  it('starts preprod in 2022', async () => {
    await seedLog(
      [
        ['protocol_major', 4, '"7"', null],
        ['protocol_minor', 4, '"0"', null],
        ['min_fee_a', 4, '"44"', null],
      ],
      200,
    );
    const o = await loadOverview(env.DB, preprod, nowIn(200, preprod));
    expect(o.firstYear).toBe(2022);
    expect(o.protocol).toEqual({ major: 7, minor: 0, name: 'Vasil' });
  });

  it('is empty without a log', async () => {
    const o = await loadOverview(env.DB, mainnet, nowIn(674));
    expect(o).toEqual({
      rows: [],
      strip: [],
      firstYear: null,
      firstEpoch: null,
      freshness: { asOfEpoch: null, currentEpoch: 674, behind: false },
      protocol: null,
    });
  });
});

describe('loadParamPage', () => {
  it('is null for an unknown slug', async () => {
    await seedLog(MAINNET_LOG, 670);
    expect(await loadParamPage(env.DB, mainnet, 'nope', nowIn(674))).toBeNull();
  });

  it('loads a fee page with its partner field and a step series in ada', async () => {
    await seedLog([...MAINNET_LOG, ['min_fee_b', 400, '"155000"', null]], 670);
    await seedProposal('ratified#0', 'ratified', { txFeePerByte: 47 });
    const p = (await loadParamPage(env.DB, mainnet, 'tx-fee-per-byte', nowIn(674)))!;
    expect(p.freshness).toEqual({ asOfEpoch: 670, currentEpoch: 674, behind: true });
    expect(p.inForce).toMatchObject({ min_fee_a: '44', min_fee_b: '155000' });
    expect(p.inForce).not.toHaveProperty('cost_models');
    expect(p.open).toHaveLength(1);
    expect(p.seriesMetric).toBe('feeSimpleTransfer');
    expect(p.series).toEqual([
      { epoch: 208, value: (44 * 300 + 155381) / 1e6 },
      { epoch: 400, value: (44 * 300 + 155000) / 1e6 },
      { epoch: 670, value: (44 * 300 + 155000) / 1e6 },
    ]);
    expect(p.latestTotals).toBeNull();
    const fixed = (await loadParamPage(env.DB, mainnet, 'tx-fee-fixed', nowIn(674)))!;
    expect(fixed.seriesMetric).toBe('feeSimpleTransfer');
    expect(fixed.series).toEqual(p.series);
  });

  it('leaves a retired parameter\'s own value out of inForce', async () => {
    await seedLog(MAINNET_LOG, 670);
    const p = (await loadParamPage(env.DB, mainnet, 'min-utxo-value', nowIn(674)))!;
    expect(p.inForce).not.toHaveProperty('min_utxo_value');
    expect(p.current).toEqual({ values: { min_utxo_value: '1000000' }, retiredSince: 'Alonzo' });
  });

  it('builds the yearly return series of monetary expansion from the epoch totals', async () => {
    await seedLog(MAINNET_LOG, 670);
    await seedTotals(600, 672);
    const p = (await loadParamPage(env.DB, mainnet, 'monetary-expansion', nowIn(674)))!;
    expect(p.seriesMetric).toBe('yearlyReturnPer10k');
    expect(p.series!.length).toBe(71);
    expect(p.series!.at(-1)!.epoch).toBe(670);
    expect(p.series!.every((s) => s.value > 0)).toBe(true);
    expect(p.latestTotals?.epoch).toBe(670);
    expect(p.inForce).toMatchObject({ optimal_pool_count: '500', influence: '0.3', treasury_growth_rate: '0.2', min_pool_cost: '340000000' });
  });

  it('gives treasury cut and k their own metrics', async () => {
    await seedLog(MAINNET_LOG, 670);
    await seedTotals(660, 670);
    const tau = (await loadParamPage(env.DB, mainnet, 'treasury-cut', nowIn(674)))!;
    expect(tau.seriesMetric).toBe('treasuryPerEpoch');
    expect(tau.series!.length).toBe(11);
    const k = (await loadParamPage(env.DB, mainnet, 'stake-pool-target-num', nowIn(674)))!;
    expect(k.seriesMetric).toBe('saturationPointAda');
    expect(k.series![0].value).toBeCloseTo((38_000_000_000 + 660 * 1_000_000) / 500);
  });

  it('prices a plain output by its Alonzo size per word and by bytes since Babbage', async () => {
    await seedLog(MAINNET_LOG, 670);
    const p = (await loadParamPage(env.DB, mainnet, 'utxo-cost-per-byte', nowIn(674)))!;
    expect(p.seriesMetric).toBe('minAdaPlain');
    expect(p.series![0]).toEqual({ epoch: 290, value: 0.999978 });
    expect(p.series![1]).toEqual({ epoch: 365, value: 0.99561 });
    expect(p.series!.at(-1)).toEqual({ epoch: 670, value: (231 * 4310) / 1e6 });
    expect(p.eraMarks).toContainEqual({ epoch: 290, name: 'Alonzo' });
    expect(p.eraMarks.at(-1)).toEqual({ epoch: 537, name: 'Plomin' });
  });

  it('gives sentence and epoch parameters no series', async () => {
    await seedLog(MAINNET_LOG, 670);
    const p = (await loadParamPage(env.DB, mainnet, 'gov-action-lifetime', nowIn(674)))!;
    expect(p.series).toBeNull();
    expect(p.seriesMetric).toBeNull();
    expect(p.current.values).toEqual({ gov_action_lifetime: '6' });
  });

  it('never returns a cost model value on the cost model page', async () => {
    await seedLog(MAINNET_LOG, 670);
    const p = (await loadParamPage(env.DB, mainnet, 'cost-models', nowIn(674)))!;
    expect(p.events).toHaveLength(1);
    expect(JSON.stringify(p)).not.toContain(String(COST_MODEL_MARKER));
  });

  it('gives every page and card path the same with the reads shared by the card list', async () => {
    await seedLog([...MAINNET_LOG, ['dvt_treasury_withdrawal', 600, '0.7', 'pc600#0']], 670);
    await seedTotals(660, 670);
    await seedProposal('ratified#0', 'ratified', { txFeePerByte: 47 });
    const overview = await loadOverview(env.DB, mainnet, nowIn(674));
    const shared = { lastEpoch: overview.freshness.asOfEpoch, open: await loadOpenProposals(env.DB), totals: await loadEpochTotals(env.DB) };
    for (const entry of ARCHIVE) {
      const own = await loadParamPage(env.DB, mainnet, entry.slug, nowIn(674));
      const withShared = await loadParamPage(env.DB, mainnet, entry.slug, nowIn(674), shared);
      expect(withShared, entry.slug).toEqual(own);
      expect(paramCardPath(entry.slug, paramCardVersion(withShared!, 'name')), entry.slug).toBe(paramCardPath(entry.slug, paramCardVersion(own!, 'name')));
    }
  });

  it('shares an empty log state as well', async () => {
    const own = await loadParamPage(env.DB, mainnet, 'monetary-expansion', nowIn(674));
    expect(await loadParamPage(env.DB, mainnet, 'monetary-expansion', nowIn(674), { lastEpoch: null })).toEqual(own);
  });

  it('renders an empty page without a log', async () => {
    const p = (await loadParamPage(env.DB, mainnet, 'tx-fee-per-byte', nowIn(674)))!;
    expect(p.events).toEqual([]);
    expect(p.freshness.asOfEpoch).toBeNull();
    expect(p.series).toEqual([]);
    expect(p.inForce).toEqual({});
  });
});

describe('loadChangeSummaries', () => {
  const KEYS = ['dRepVotingThresholds', 'utxoCostPerByte', 'govActionLifetime', 'txFeePerByte'];

  it('counts change epochs the way the overview does, a composite parameter once per epoch', async () => {
    await seedLog(
      [...MAINNET_LOG, ['dvt_treasury_withdrawal', 507, '0.67', null], ['dvt_treasury_withdrawal', 600, '0.7', 'pc600#0']],
      620,
    );
    const summaries = await loadChangeSummaries(env.DB, mainnet, [...KEYS, 'someNewParam']);
    expect(summaries.get('dRepVotingThresholds')).toEqual({ changes: 1, sinceEra: 'Chang', lastEra: 'Plomin' });
    expect(summaries.get('utxoCostPerByte')).toEqual({ changes: 1, sinceEra: 'Alonzo', lastEra: 'Vasil' });
    expect(summaries.get('govActionLifetime')).toEqual({ changes: 0, sinceEra: 'Chang', lastEra: null });
    expect(summaries.get('txFeePerByte')).toEqual({ changes: 0, sinceEra: 'Shelley', lastEra: null });
    expect(summaries.has('someNewParam')).toBe(false);

    const overview = await loadOverview(env.DB, mainnet, nowIn(620));
    for (const key of KEYS) {
      expect(overview.rows.find((r) => r.entry.ledgerKey === key)?.changeCount, key).toBe(summaries.get(key)?.changes);
    }
  });

  it('ignores log rows beyond the logged epoch', async () => {
    await seedLog(MAINNET_LOG, 590);
    const summaries = await loadChangeSummaries(env.DB, mainnet, ['dRepVotingThresholds']);
    expect(summaries.get('dRepVotingThresholds')).toEqual({ changes: 0, sinceEra: 'Chang', lastEra: null });
  });

  it('is empty without a log or without parameters', async () => {
    expect((await loadChangeSummaries(env.DB, mainnet, KEYS)).size).toBe(0);
    await seedLog(MAINNET_LOG, 620);
    expect((await loadChangeSummaries(env.DB, mainnet, [])).size).toBe(0);
  });
});
