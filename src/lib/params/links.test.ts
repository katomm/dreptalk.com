import { describe, expect, it } from 'vitest';
import { decodeOnchainChanges } from '../governance/onchain.js';
import { changeSentence, guardrailParam, paramArchiveLink, type ChangeSummary } from './links.js';

const summaries = new Map<string, ChangeSummary>([
  ['utxoCostPerByte', { changes: 1, sinceEra: 'Alonzo', lastEra: 'Vasil' }],
  ['txFeePerByte', { changes: 3, sinceEra: 'Shelley', lastEra: 'Alonzo' }],
  ['govActionLifetime', { changes: 0, sinceEra: 'Chang', lastEra: null }],
]);

describe('changeSentence', () => {
  it('says once for a single change', () => {
    expect(changeSentence(summaries.get('utxoCostPerByte'))).toBe('changed once since Alonzo, last in Vasil');
  });

  it('counts several changes', () => {
    expect(changeSentence(summaries.get('txFeePerByte'))).toBe('changed 3 times since Shelley, last in Alonzo');
  });

  it('says unchanged for a parameter that never changed before', () => {
    expect(changeSentence(summaries.get('govActionLifetime'))).toBe('unchanged since Chang');
  });

  it('says nothing without a summary', () => {
    expect(changeSentence(undefined)).toBeNull();
    expect(changeSentence(null)).toBeNull();
  });
});

describe('paramArchiveLink', () => {
  it('links a utxoCostPerByte row of a proposal to its archive page, old payload name included', () => {
    const payload = JSON.stringify({ tag: 'ParameterChange', contents: [null, { coinsPerUTxOByte: 4000 }, null] });
    const changes = decodeOnchainChanges(payload, JSON.stringify({ coins_per_utxo_size: 4310 }), 'preprod');
    expect(changes?.kind).toBe('params');
    const row = changes?.kind === 'params' ? changes.rows[0] : null;
    expect(row?.registryKey).toBe('utxoCostPerByte');
    expect(paramArchiveLink(row?.registryKey ?? null, summaries)).toEqual({
      href: '/protocol-parameters/utxo-cost-per-byte/',
      note: 'changed once since Alonzo, last in Vasil',
    });
  });

  it('still links without loaded history, and never links an unknown parameter', () => {
    expect(paramArchiveLink('txFeeFixed', null)).toEqual({ href: '/protocol-parameters/tx-fee-fixed/', note: null });
    expect(paramArchiveLink(null, summaries)).toBeNull();
    expect(paramArchiveLink('someNewParam', summaries)).toBeNull();
  });
});

describe('guardrailParam', () => {
  it('maps a guardrail of one parameter to its archive entry', () => {
    expect(guardrailParam('TFPB-01')?.slug).toBe('tx-fee-per-byte');
    expect(guardrailParam('UCPB-02')?.slug).toBe('utxo-cost-per-byte');
  });

  it('leaves out guardrails shared by several parameters and unknown ids', () => {
    expect(guardrailParam('NETWORK-01')).toBeNull();
    expect(guardrailParam('TFGEN-01')).toBeNull();
    expect(guardrailParam('VT-GEN-01')).toBeNull();
    expect(guardrailParam('PARAM-01')).toBeNull();
    expect(guardrailParam('XYZ-99')).toBeNull();
  });
});
