import { describe, it, expect, vi } from 'vitest';
import { KoiosHttpError } from '../koios/client.js';
import { BudgetExceeded, CallBudget, checkContractName, isPermanentKoiosError, type ContractNameKoios } from './contractNamesSync.js';
import { DatumUnreadable } from './contractNames.js';
import {
  HLABS_INIT_TX_METADATA,
  HLABS_INSTANCE,
  HLABS_REGISTRY_ASSET,
  HLABS_REGISTRY_DATUM,
  HLABS_SCRIPT_HASH,
  INTERSECT1_FUND_TX_METADATA,
} from './contractNames.fixtures.js';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const OTHER_DATUM = (() => {
  const d = clone(HLABS_REGISTRY_DATUM) as unknown as { fields: { fields: { bytes: string }[] }[] };
  d.fields[0].fields[0].bytes = 'b'.repeat(56);
  return d;
})();

function fakeKoios(over: Partial<ContractNameKoios> = {}, txCount = 3): ContractNameKoios {
  const hashes = Array.from({ length: txCount }, (_, i) => `tx${i}`);
  return {
    accountTxHashes: vi.fn(async (_a: string, offset = 0) => hashes.slice(offset, offset + 1000)),
    txMetadata: vi.fn(async (txs: string[]) =>
      txs.map((t, i) => ({ tx_hash: t, metadata: clone(i % 2 === 0 ? HLABS_INIT_TX_METADATA : INTERSECT1_FUND_TX_METADATA).metadata as Record<string, unknown> })),
    ),
    assetUtxos: vi.fn(async (policy: string) => [{ datum_hash: `dh-${policy}`, inline_datum: null }]),
    datumValue: vi.fn(async (h: string) => clone(h === `dh-${HLABS_INSTANCE}` ? HLABS_REGISTRY_DATUM : OTHER_DATUM)),
    txWithdrawals: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, stakeAddresses: Number(t.slice(2)) % 2 === 0 ? ['stake1x'] : [] }))),
    registryMint: vi.fn(async () => ({
      mintTx: HLABS_REGISTRY_ASSET.minting_tx_hash,
      mintMetadata: clone(HLABS_REGISTRY_ASSET.minting_tx_metadata) as Record<string, unknown>,
    })),
    ...over,
  };
}

describe('checkContractName', () => {
  it('checks one address and names it within the budget of 12', async () => {
    const budget = new CallBudget(12);
    const r = await checkContractName(fakeKoios(), 'stake1x', HLABS_SCRIPT_HASH, budget);
    expect(r).toEqual({ status: 'named', instance: HLABS_INSTANCE, label: 'Hlabs Treasury', publishTx: HLABS_REGISTRY_ASSET.minting_tx_hash });
    // 1 account page, 1 metadata chunk, 1 withdrawal check, utxos + datum of the
    // verified instance only, 1 mint. The fund instance never withdraws, so it
    // is not even looked up.
    expect(budget.used).toBe(6);
  });

  it('pages account transactions and chunks metadata by 25', async () => {
    // No candidate matches, so the scan reads every chunk.
    const k = fakeKoios({ txMetadata: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, metadata: clone(INTERSECT1_FUND_TX_METADATA).metadata as Record<string, unknown> }))) }, 1001);
    const budget = new CallBudget(200);
    await checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, budget);
    expect(k.accountTxHashes).toHaveBeenCalledTimes(2);
    expect(k.txMetadata).toHaveBeenCalledTimes(Math.ceil(1001 / 25));
  });

  it('throws BudgetExceeded past the cap when no candidate matches', async () => {
    const k = fakeKoios({ txMetadata: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, metadata: clone(INTERSECT1_FUND_TX_METADATA).metadata as Record<string, unknown> }))) }, 400);
    await expect(checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12))).rejects.toThrow(BudgetExceeded);
  });

  it('stops at the first matching candidate in chronological order', async () => {
    // 400 transactions, the own instance in the first chunk: the scan ends there.
    const k = fakeKoios({}, 400);
    const budget = new CallBudget(12);
    const r = await checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, budget);
    expect(r.status).toBe('named');
    expect(k.txMetadata).toHaveBeenCalledTimes(1);
    expect(budget.used).toBeLessThanOrEqual(7);
  });

  it('throws DatumUnreadable for a null datum of a verified instance', async () => {
    const k = fakeKoios({ datumValue: vi.fn(async () => null) });
    await expect(checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12))).rejects.toThrow(DatumUnreadable);
  });

  it('ignores an instance whose transactions never withdraw from the address', async () => {
    // A forged registry naming the hash, sent early in a plain transaction: it
    // cannot withdraw from the treasury's stake account, so it never counts.
    const k = fakeKoios({
      txMetadata: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, metadata: clone(INTERSECT1_FUND_TX_METADATA).metadata as Record<string, unknown> }))),
      datumValue: vi.fn(async () => clone(HLABS_REGISTRY_DATUM)),
      txWithdrawals: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, stakeAddresses: [] }))),
    });
    const r = await checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12));
    expect(r).toEqual({ status: 'none', instance: null, reason: 'no-candidate' });
    expect(k.assetUtxos).not.toHaveBeenCalled();
  });

  it('throws DatumUnreadable for a registry UTxO without any datum', async () => {
    const k = fakeKoios({ assetUtxos: vi.fn(async () => [{ datum_hash: null, inline_datum: null }]) });
    await expect(checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12))).rejects.toThrow(DatumUnreadable);
  });

  it('counts a candidate with two registry UTxOs without reading its datum', async () => {
    const k = fakeKoios({ assetUtxos: vi.fn(async () => [{ datum_hash: 'a', inline_datum: null }, { datum_hash: 'b', inline_datum: null }]) });
    const r = await checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12));
    expect(r).toEqual({ status: 'none', instance: null, reason: 'no-match' });
    expect(k.datumValue).not.toHaveBeenCalled();
  });

  it('is none with no-candidate for an address without TOM metadata', async () => {
    const k = fakeKoios({ txMetadata: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, metadata: null }))) });
    expect(await checkContractName(k, 'stake1x', HLABS_SCRIPT_HASH, new CallBudget(12))).toEqual({ status: 'none', instance: null, reason: 'no-candidate' });
  });
});

describe('isPermanentKoiosError', () => {
  it('treats a 4xx other than 429 as permanent', () => {
    expect(isPermanentKoiosError(new KoiosHttpError(400, null))).toBe(true);
    expect(isPermanentKoiosError(new KoiosHttpError(429, null))).toBe(false);
    expect(isPermanentKoiosError(new KoiosHttpError(503, null))).toBe(false);
    expect(isPermanentKoiosError(new Error('network'))).toBe(false);
  });
});
