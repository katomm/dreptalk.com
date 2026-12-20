import { describe, expect, it } from 'vitest';
import { ARCHIVE, archiveBySlug } from './archive.js';
import { adaText, fieldText, forYouText, overviewLines, hasSubValues, headlineValue, plainName, railModel, shortValueText, valueText } from './display.js';

const entry = (slug: string) => {
  const e = archiveBySlug(slug);
  if (!e) throw new Error(slug);
  return e;
};

// Today's mainnet values as the log normalises them (2026-12).
const VALUES: Record<string, string> = {
  min_fee_a: '44',
  min_fee_b: '155381',
  min_fee_ref_script_cost_per_byte: '15',
  coins_per_utxo_size: '4310',
  min_utxo_value: '1000000',
  key_deposit: '2000000',
  pool_deposit: '500000000',
  drep_deposit: '500000000',
  gov_action_deposit: '100000000000',
  monetary_expand_rate: '0.003',
  treasury_growth_rate: '0.2',
  optimal_pool_count: '500',
  min_pool_cost: '170000000',
  influence: '0.3',
  max_epoch: '18',
  max_block_size: '90112',
  max_tx_size: '16384',
  max_bh_size: '1100',
  max_val_size: '5000',
  max_tx_ex_mem: '16500000',
  max_tx_ex_steps: '10000000000',
  max_block_ex_mem: '72000000',
  max_block_ex_steps: '20000000000',
  price_mem: '0.0577',
  price_step: '0.0000721',
  max_collateral_inputs: '3',
  collateral_percent: '150',
  gov_action_lifetime: '6',
  drep_activity: '20',
  committee_min_size: '7',
  committee_max_term_length: '146',
  decentralisation: '0',
  protocol_major: '10',
  protocol_minor: '0',
};
for (const e of ARCHIVE) for (const f of e.koiosFields) if (f.startsWith('dvt_') || f.startsWith('pvt_')) VALUES[f] = '0.67';

describe('plainName', () => {
  it('reads the name by slug and falls back to the ledger key', () => {
    const names = { 'drep-deposit': 'Deposit to register as a DRep' };
    expect(plainName(entry('drep-deposit'), names)).toBe('Deposit to register as a DRep');
    expect(plainName(entry('protocol-version'), names)).toBe('protocolVersion');
  });
});

describe('values', () => {
  it('shows each field with its unit, ada lowercase', () => {
    expect(fieldText('min_fee_a', '44')).toBe('44 lovelace per byte');
    expect(fieldText('min_pool_cost', '170000000')).toBe('170 ada');
    expect(fieldText('gov_action_deposit', '100000000000')).toBe('100,000 ada');
    expect(fieldText('monetary_expand_rate', '0.003')).toBe('0.3%');
    expect(fieldText('collateral_percent', '150')).toBe('150%');
    expect(fieldText('max_block_size', '90112')).toBe('90,112 bytes');
    expect(fieldText('gov_action_lifetime', '6')).toBe('6 epochs');
    expect(fieldText('coins_per_utxo_size', '4310.25')).toBe('4,310.25 lovelace per byte');
    expect(fieldText('dvt_hard_fork_initiation', '0.6')).toBe('60%');
    expect(fieldText('pvtpp_security_group', '0.51')).toBe('51%');
    expect(adaText('44')).toBe('0.000044 ada');
  });

  it('summarises composites on the overview', () => {
    expect(shortValueText(entry('drep-voting-thresholds'), VALUES)).toBe('10 thresholds');
    expect(shortValueText(entry('max-tx-execution-units'), VALUES)).toBe('memory and steps');
    expect(shortValueText(entry('cost-models'), VALUES)).toBe('one table per Plutus version');
    expect(valueText(entry('max-tx-execution-units'), VALUES)).toBe('16,500,000 memory units and 10,000,000,000 steps');
    expect(valueText(entry('protocol-version'), VALUES)).toBe('10.0');
    expect(shortValueText(entry('max-tx-execution-units'), {})).toBeNull();
    expect(shortValueText(entry('drep-voting-thresholds'), {})).toBeNull();
  });

  it('fills every for you sentence with no placeholder left', () => {
    for (const e of ARCHIVE) {
      const text = forYouText(e, VALUES);
      expect(text, e.slug).not.toBeNull();
      expect(text, e.slug).not.toMatch(/[{}]|ADA|₳/);
    }
    expect(forYouText(entry('tx-fee-fixed'), VALUES)).toBe('Every transaction pays 0.155381 ada plus a fee per byte.');
  });

  it('never repeats a unit word after the filled value', () => {
    for (const e of ARCHIVE) {
      for (const values of [VALUES, { ...VALUES, gov_action_lifetime: '1', max_epoch: '1' }]) {
        const text = forYouText(e, values) ?? '';
        expect(text, e.slug).not.toMatch(/\b(\w+) \1\b/i);
        expect(text, e.slug).not.toMatch(/\b(epochs?|bytes?|ada|lovelace) (epochs?|bytes?|ada|lovelace)\b/i);
      }
    }
    expect(forYouText(entry('gov-action-lifetime'), VALUES)).toBe('A governance action can be voted on for 6 epochs before it expires.');
    expect(forYouText(entry('execution-unit-prices'), { price_mem: '0.0577', price_step: '0.0000721' })).toBe(
      'Running Plutus scripts costs 0.0577 lovelace per memory unit and 0.0000721 lovelace per step.',
    );
  });

  it('gives no sentence when the value is missing', () => {
    expect(forYouText(entry('tx-fee-fixed'), {})).toBeNull();
  });
});

describe('railModel', () => {
  it('draws a two sided limit with the value inside', () => {
    const r = railModel(entry('tx-fee-per-byte'), VALUES)!;
    expect(r.text).toBe('30 lovelace per byte to 1,000 lovelace per byte');
    expect(r.dot).toBeGreaterThan(r.zoneFrom);
    expect(r.dot).toBeLessThan(r.zoneFrom + r.zoneWidth);
  });

  it('draws a minimum only limit open to the right', () => {
    const r = railModel(entry('max-collateral-inputs'), VALUES)!;
    expect(r.text).toBe('at least 1');
    expect(r.zoneFrom + r.zoneWidth).toBe(100);
  });

  it('names the zero floor of a "not negative" rule as the lower end', () => {
    expect(railModel(entry('min-pool-cost'), { ...VALUES, min_pool_cost: '170000000' })?.text).toBe('0 ada to 500 ada');
    const r = railModel(entry('pool-retire-max-epoch'), { ...VALUES, max_epoch: '18' })!;
    expect(r.text).toBe('at least 0 epochs');
    expect(r.zoneFrom).toBe(0);
    expect(r.zoneFrom + r.zoneWidth).toBe(100);
  });

  it('starts the zone at today\'s value when the parameter must not be decreased', () => {
    const r = railModel(entry('max-tx-size'), VALUES)!;
    expect(r.text).toBe('16,384 bytes to 32,768 bytes, no decrease');
    expect(r.dot).toBeCloseTo(r.zoneFrom, 5);
    expect(railModel(entry('max-value-size'), VALUES)?.text).toBe('5,000 bytes to 12,288 bytes, no decrease');
  });

  it('has no rail for composites, retired parameters or a missing value', () => {
    expect(railModel(entry('cost-models'), VALUES)).toBeNull();
    expect(railModel(entry('drep-voting-thresholds'), VALUES)).toBeNull();
    expect(railModel(entry('min-utxo-value'), VALUES)).toBeNull();
    expect(railModel(entry('tx-fee-per-byte'), {})).toBeNull();
  });
});

describe('overviewLines', () => {
  it('lists the script limits and prices as labelled lines', () => {
    expect(overviewLines(entry('max-tx-execution-units'), VALUES)).toEqual([
      { label: 'Memory', value: '16,500,000' },
      { label: 'Steps', value: '10,000,000,000' },
    ]);
    expect(overviewLines(entry('execution-unit-prices'), { price_mem: '0.0577', price_step: '0.0000721' })).toEqual([
      { label: 'Price per memory unit', value: '0.0577 lovelace' },
      { label: 'Price per step', value: '0.0000721 lovelace' },
    ]);
  });

  it('has no lines for other parameters or a missing value', () => {
    expect(overviewLines(entry('tx-fee-per-byte'), VALUES)).toBeNull();
    expect(overviewLines(entry('drep-voting-thresholds'), VALUES)).toBeNull();
    expect(overviewLines(entry('max-tx-execution-units'), { max_tx_ex_mem: '1' })).toBeNull();
  });
});

describe('headlineValue', () => {
  it('shows a composite as its summary and a single value in full', () => {
    expect(headlineValue(entry('max-tx-execution-units'), { max_tx_ex_mem: '14000000', max_tx_ex_steps: '10000000000' }, true)).toBe('memory and steps');
    expect(headlineValue(entry('protocol-version'), { protocol_major: '10', protocol_minor: '0' }, true)).toBe('10.0');
    expect(headlineValue(entry('tx-fee-per-byte'), { min_fee_a: '44' }, true)).toBe(valueText(entry('tx-fee-per-byte'), { min_fee_a: '44' }));
  });

  it('shows the cost model summary only once the log has a row', () => {
    expect(headlineValue(entry('cost-models'), {}, true)).toBe('one table per Plutus version');
    expect(headlineValue(entry('cost-models'), {}, false)).toBeNull();
  });
});

describe('hasSubValues', () => {
  it('lists sub-values for composites but reads the protocol version as one value', () => {
    expect(hasSubValues(entry('drep-voting-thresholds'))).toBe(true);
    expect(hasSubValues(entry('protocol-version'))).toBe(false);
    expect(hasSubValues(entry('cost-models'))).toBe(false);
  });
});
