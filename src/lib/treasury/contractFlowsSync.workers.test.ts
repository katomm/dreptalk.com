import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import { resolveNetwork } from '../config/network.js';
import { getContractFlow, listFlowAddresses } from '../db/treasuryContractFlows.js';
import { saveContractName } from '../db/treasuryContractNames.js';
import { createFlowSource, syncContractFlows, type FlowKoios } from './contractFlowsSync.js';
import { ADDRESS, C1, C2, DEFI, rawSource, snap } from './fixtures/flows.js';
import koiosFlows from './fixtures/koios-flows.json';

const cfg = resolveNetwork('mainnet');
const NOW = 1_798_000_000_000;
const HOUR = 3_600_000;

async function seedNames(ids: string[]) {
  for (const id of ids) await saveContractName(env.DB, ADDRESS[id], { status: 'named', instance: id, label: 'x', publishTx: 't' }, 0);
}

function koios(change: (rows: typeof koiosFlows) => void = () => {}): FlowKoios {
  const rows = structuredClone(koiosFlows);
  change(rows);
  return {
    accountBalances: vi.fn(async (a: string[]) => rows.account_info.filter((r) => a.includes(r.stake_address)).map((r) => ({ stakeAddress: r.stake_address, utxo: r.utxo, rewards: r.rewards_available }))),
    accountAssetsOf: vi.fn(async (a: string[]) => rows.account_assets.filter((r) => a.includes(r.stake_address)).map((r) => ({ stakeAddress: r.stake_address, assetId: `${r.policy_id}.${r.asset_name}`, quantity: r.quantity }))),
    txDonations: vi.fn(async (h: string[]) => rows.tx_info.filter((r) => h.includes(r.tx_hash)).map((r) => ({ txHash: r.tx_hash, donation: r.treasury_donation }))),
  };
}
const source = (raw: unknown = rawSource()) => ({ load: vi.fn(async () => raw) });
const deps = (over: Partial<Parameters<typeof syncContractFlows>[0]> = {}) => ({ db: env.DB, koios: koios(), source: source(), cfg, now: NOW, ...over });
const errorOf = (id: string) => env.DB.prepare('SELECT last_error FROM treasury_contract_flows WHERE stake_address = ?').bind(ADDRESS[id]).first<string | null>('last_error');

describe('syncContractFlows', () => {
  it('stores a snapshot for every known contract', async () => {
    await seedNames([C1, C2, DEFI]);
    expect(await syncContractFlows(deps())).toEqual({ checked: 3, failed: 0 });
    expect(await getContractFlow(env.DB, ADDRESS[C1])).toEqual({ snapshot: snap(C1), verifiedAt: NOW });
    expect((await listFlowAddresses(env.DB)).size).toBe(3);
  });

  it('makes no second request within the interval', async () => {
    await seedNames([DEFI]);
    const d = deps();
    await syncContractFlows(d);
    expect(await syncContractFlows({ ...d, now: NOW + 23 * HOUR })).toEqual({ checked: 0, failed: 0 });
    expect(d.source.load).toHaveBeenCalledTimes(1);
    await syncContractFlows({ ...d, now: NOW + 24 * HOUR });
    expect(d.source.load).toHaveBeenCalledTimes(2);
  });

  const broken = (change: (raw: ReturnType<typeof rawSource>) => void) => {
    const raw = rawSource();
    change(raw);
    return source(raw);
  };
  const firstRuns: Record<string, () => { load: ReturnType<typeof vi.fn<() => Promise<unknown>>> }> = {
    timeout: () => ({ load: vi.fn(async (): Promise<unknown> => { throw new Error('timed out'); }) }),
    'a schema error': () => source({ data: null }),
    'an unhealthy indexer': () => broken((r) => { r.data.indexerStatus.healthy = false; }),
    'a stale indexer': () => broken((r) => { r.data.indexerStatus.secondsSinceLastBlock = 601; }),
  };
  it.each(Object.keys(firstRuns))('waits after a first run with %s', async (name) => {
    await seedNames([C1, DEFI]);
    const s = firstRuns[name]();
    expect(await syncContractFlows(deps({ source: s }))).toEqual({ checked: 0, failed: 1 });
    expect(await errorOf(C1)).toBeTruthy();
    expect(await errorOf(DEFI)).toBeTruthy();
    await syncContractFlows(deps({ source: s, now: NOW + 1 * HOUR }));
    expect(s.load).toHaveBeenCalledTimes(1);
  });

  it('makes no request without a named contract', async () => {
    await saveContractName(env.DB, ADDRESS[C1], { status: 'none', instance: null, reason: 'no-candidate' }, 0);
    const d = deps();
    expect(await syncContractFlows(d)).toEqual({ checked: 0, failed: 0 });
    expect(d.source.load).not.toHaveBeenCalled();
    expect(d.koios.accountBalances).not.toHaveBeenCalled();
  });

  it('ignores a source instance without a named row', async () => {
    await seedNames([C1, C2]);
    expect(await syncContractFlows(deps())).toEqual({ checked: 2, failed: 0 });
    expect(await listFlowAddresses(env.DB)).toEqual(new Set([ADDRESS[C1], ADDRESS[C2]]));
  });

  it('ignores an instance whose script hash is not the address', async () => {
    await seedNames([C1, DEFI]);
    const s = broken((r) => {
      const i = r.data.instances.find((x) => x.identifier === DEFI);
      if (i) i.registry.treasuryScript.scriptHash = 'a'.repeat(56);
    });
    expect(await syncContractFlows(deps({ source: s }))).toEqual({ checked: 1, failed: 0 });
    expect(await getContractFlow(env.DB, ADDRESS[DEFI])).toBeNull();
  });

  it('does not count a contract the source does not know as failed', async () => {
    await seedNames([C1, DEFI]);
    const s = broken((r) => { r.data.instances = r.data.instances.filter((i) => i.identifier === DEFI); });
    expect(await syncContractFlows(deps({ source: s }))).toEqual({ checked: 1, failed: 0 });
    expect(await errorOf(C1)).toBe('not in the source');
  });

  it('counts a contract that had data and vanished from the source as failed', async () => {
    await seedNames([C1, DEFI]);
    await syncContractFlows(deps());
    const s = broken((r) => { r.data.instances = []; });
    expect(await syncContractFlows(deps({ source: s, now: NOW + 24 * HOUR }))).toEqual({ checked: 0, failed: 2 });
    expect((await getContractFlow(env.DB, ADDRESS[C1]))?.verifiedAt).toBe(NOW);
  });

  it('keeps the old snapshot and date when a later check fails, and the others go on', async () => {
    await seedNames([C1, C2, DEFI]);
    await syncContractFlows(deps());
    const off = koios((r) => { r.account_info = r.account_info.map((a) => (a.stake_address === ADDRESS[C1] ? { ...a, utxo: '1' } : a)); });
    const later = NOW + 24 * HOUR;
    expect(await syncContractFlows(deps({ koios: off, now: later }))).toEqual({ checked: 3, failed: 1 });
    expect((await getContractFlow(env.DB, ADDRESS[C1]))?.verifiedAt).toBe(NOW);
    expect((await getContractFlow(env.DB, ADDRESS[C2]))?.verifiedAt).toBe(later);
    expect(await errorOf(C1)).toContain('balance');
  });

  it('fails only the contract Koios has no balance for', async () => {
    await seedNames([C1, DEFI]);
    const gone = koios((r) => { r.account_info = r.account_info.filter((a) => a.stake_address !== ADDRESS[C1]); });
    expect(await syncContractFlows(deps({ koios: gone }))).toEqual({ checked: 2, failed: 1 });
  });

  it('stores the reason when Koios fails', async () => {
    await seedNames([DEFI]);
    const down = { ...koios(), accountBalances: vi.fn(async () => { throw new Error('koios down'); }) };
    expect(await syncContractFlows(deps({ koios: down }))).toEqual({ checked: 0, failed: 1 });
    expect(await errorOf(DEFI)).toBe('koios down');
  });
});

describe('createFlowSource', () => {
  it('posts the query', async () => {
    const f = vi.fn<typeof fetch>(async () => Response.json({ data: 1 }));
    expect(await createFlowSource('https://s.test/graphql', f).load()).toEqual({ data: 1 });
    expect(f.mock.calls[0][0]).toBe('https://s.test/graphql');
    expect(JSON.parse(String(f.mock.calls[0][1]?.body)).query).toContain('instances');
  });

  it('throws on an error status and stops reading a body over 2 MB', async () => {
    await expect(createFlowSource('https://s.test', async () => new Response('no', { status: 503 })).load()).rejects.toThrow('503');
    await expect(createFlowSource('https://s.test', async () => new Response('x'.repeat(2_000_001))).load()).rejects.toThrow('too large');
  });

  it('times out when headers arrive and the body hangs', async () => {
    const hanging: typeof fetch = async (_url, init) =>
      new Response(new ReadableStream({ start: (c) => init?.signal?.addEventListener('abort', () => c.error(init.signal?.reason)) }));
    await expect(createFlowSource('https://s.test', hanging, 20).load()).rejects.toThrow();
  });
});
