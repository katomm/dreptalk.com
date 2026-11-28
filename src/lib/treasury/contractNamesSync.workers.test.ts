import { describe, it, expect, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { resolveNetwork } from '../config/network.js';
import { listContractNames } from '../db/treasuryContractNames.js';
import { KoiosHttpError } from '../koios/client.js';
import { syncContractNames, type ContractNameKoios } from './contractNamesSync.js';
import { HLABS_INIT_TX_METADATA, HLABS_REGISTRY_ASSET, HLABS_REGISTRY_DATUM, HLABS_SCRIPT_HASH } from './contractNames.fixtures.js';

const cfg = resolveNetwork('mainnet');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const OTHER = 'c'.repeat(56);
const NOW = 1_800_000_000_000;

async function seed(id: string, hash: string, lovelace: number) {
  const payload = JSON.stringify({ tag: 'TreasuryWithdrawals', contents: [[[{ credential: { scriptHash: hash } }, lovelace]], null] });
  await env.DB.prepare(
    `INSERT INTO governance_actions (id, type, anchor_status, status, created_at, last_synced_at, onchain_payload, enacted_epoch)
     VALUES (?, 'TreasuryWithdrawals', 'ok', 'enacted', 0, 0, ?, 600)`,
  ).bind(id, payload).run();
}

function koios(over: Partial<ContractNameKoios> = {}): ContractNameKoios {
  // The initialize transaction withdraws from whichever address is being checked.
  let checking = '';
  return {
    accountTxHashes: vi.fn(async (a: string) => {
      checking = a;
      return ['t1'];
    }),
    txMetadata: vi.fn(async () => [{ tx_hash: 't1', metadata: clone(HLABS_INIT_TX_METADATA).metadata as Record<string, unknown> }]),
    assetUtxos: vi.fn(async () => [{ datum_hash: 'dh', inline_datum: null }]),
    datumValue: vi.fn(async () => clone(HLABS_REGISTRY_DATUM)),
    txWithdrawals: vi.fn(async (txs: string[]) => txs.map((t) => ({ tx_hash: t, stakeAddresses: [checking] }))),
    registryMint: vi.fn(async () => ({ mintTx: HLABS_REGISTRY_ASSET.minting_tx_hash, mintMetadata: clone(HLABS_REGISTRY_ASSET.minting_tx_metadata) as Record<string, unknown> })),
    ...over,
  };
}

describe('syncContractNames', () => {
  it('names the largest unchecked script recipient and skips when all are fresh', async () => {
    await seed('a#0', HLABS_SCRIPT_HASH, 9_000_000);
    const r = await syncContractNames({ db: env.DB, koios: koios(), cfg, now: NOW });
    expect(r.failed).toBe(0);
    const rows = await listContractNames(env.DB);
    expect([...rows.values()][0]).toMatchObject({ status: 'named', label: 'Hlabs Treasury' });
    expect(await syncContractNames({ db: env.DB, koios: koios(), cfg, now: NOW })).toEqual({ checked: null, failed: 0 });
  });

  it('defers on a transient failure, so the next run takes another address', async () => {
    await seed('a#0', HLABS_SCRIPT_HASH, 9_000_000);
    await seed('b#0', OTHER, 1_000_000);
    const failing = koios({ datumValue: vi.fn(async () => { throw new KoiosHttpError(503, null); }) });
    const first = await syncContractNames({ db: env.DB, koios: failing, cfg, now: NOW });
    expect(first.failed).toBe(1);
    expect((await listContractNames(env.DB)).get(first.checked as string)?.status).toBe('deferred');
    const second = await syncContractNames({ db: env.DB, koios: koios(), cfg, now: NOW });
    expect(second.checked).not.toBe(first.checked);
  });

  it('defers an unreadable datum instead of storing no name', async () => {
    await seed('a#0', HLABS_SCRIPT_HASH, 9_000_000);
    await syncContractNames({ db: env.DB, koios: koios({ datumValue: vi.fn(async () => null) }), cfg, now: NOW });
    expect([...(await listContractNames(env.DB)).values()][0]?.status).toBe('deferred');
  });

  it('defers an address over budget and checks the next one on the following run', async () => {
    await seed('big#0', HLABS_SCRIPT_HASH, 9_000_000);
    await seed('small#0', OTHER, 1_000_000);
    const heavy = koios({ accountTxHashes: vi.fn(async (_a: string, offset = 0) => (offset < 20_000 ? Array.from({ length: 1000 }, (_, i) => `t${offset + i}`) : [])) });
    const first = await syncContractNames({ db: env.DB, koios: heavy, cfg, now: NOW });
    expect(first.failed).toBe(1);
    const rows = await listContractNames(env.DB);
    expect(rows.get(first.checked as string)?.status).toBe('deferred');
    const second = await syncContractNames({ db: env.DB, koios: koios(), cfg, now: NOW });
    expect(second.checked).not.toBe(first.checked);
  });

  it('defers an address on a permanent 4xx', async () => {
    await seed('a#0', HLABS_SCRIPT_HASH, 9_000_000);
    await syncContractNames({ db: env.DB, koios: koios({ assetUtxos: vi.fn(async () => { throw new KoiosHttpError(400, null); }) }), cfg, now: NOW });
    expect([...(await listContractNames(env.DB)).values()][0]?.status).toBe('deferred');
  });
});
