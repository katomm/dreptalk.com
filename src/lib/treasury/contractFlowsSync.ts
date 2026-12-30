// One run of the treasury-flows sync: read what SundaeSwap's treasury API says
// about the contracts we know by name, check it against Koios and store one
// snapshot per contract. A contract that fails its check keeps the snapshot it
// had, so the page never shows figures that did not add up.
import type { NetworkConfig } from '../config/network.js';
import { lastFlowAttempt, listFlowAddresses, markFlowAttempts, saveFlowError, saveFlowSnapshot } from '../db/treasuryContractFlows.js';
import { listContractNames } from '../db/treasuryContractNames.js';
import { parseStakeAddress } from '../governance/treasuryWithdrawals.js';
import { readBodyLimited } from '../http/bodyLimit.js';
import type { createKoiosClient } from '../koios/client.js';
import { evaluateInstance, FLOW_ASSETS, FLOWS_QUERY, parseSource, type SourceInstance } from './contractFlows.js';

/** Daily, contracts pay out a few times a month. The five minutes absorb the drift of the cron clock, which would otherwise push each run a quarter hour later. */
export const FLOWS_INTERVAL_MS = 24 * 3_600_000 - 5 * 60_000;
const SOURCE_TIMEOUT_MS = 15_000;
const SOURCE_MAX_BYTES = 2_000_000;
const MAX_INDEXER_LAG_S = 600;

export type FlowKoios = Pick<ReturnType<typeof createKoiosClient>, 'accountBalances' | 'accountAssetsOf' | 'txDonations'>;

export interface FlowSource {
  load(): Promise<unknown>;
}

/** The treasury API. One signal covers headers and body, so a stalled body cannot hold up the phases behind. */
export function createFlowSource(url: string, fetchImpl: typeof fetch = (...args) => fetch(...args), timeoutMs = SOURCE_TIMEOUT_MS): FlowSource {
  return {
    async load() {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ query: FLOWS_QUERY }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`treasury source answered ${res.status}`);
      const body = await readBodyLimited(res.body, SOURCE_MAX_BYTES);
      if (!body.ok) throw new Error('treasury source answer is too large');
      return JSON.parse(new TextDecoder().decode(body.bytes));
    },
  };
}

interface Candidate {
  stakeAddress: string;
  instance: string;
  scriptHash: string;
}

/** Script addresses whose contract instance is proven by its on-chain name. */
async function candidates(db: D1Database, cfg: NetworkConfig): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const row of (await listContractNames(db)).values()) {
    if (row.status !== 'named' || !row.instance) continue;
    const parsed = parseStakeAddress(row.stakeAddress, cfg.network);
    if (!parsed.ok || parsed.value.credential.kind !== 'script') continue;
    out.push({ stakeAddress: row.stakeAddress, instance: row.instance, scriptHash: parsed.value.credential.hashHex.toLowerCase() });
  }
  return out;
}

export interface SyncContractFlowsDeps {
  db: D1Database;
  koios: FlowKoios;
  source: FlowSource;
  cfg: NetworkConfig;
  now: number;
}

export async function syncContractFlows({ db, koios, source, cfg, now }: SyncContractFlowsDeps): Promise<{ checked: number; failed: number }> {
  const last = await lastFlowAttempt(db);
  if (last != null && now - last < FLOWS_INTERVAL_MS) return { checked: 0, failed: 0 };
  const known = await candidates(db, cfg);
  if (known.length === 0) return { checked: 0, failed: 0 };
  // Before the first request, so every kind of failure waits for the interval too.
  await markFlowAttempts(db, known, now);

  try {
    const answer = parseSource(await source.load());
    if (!answer.healthy || answer.secondsSinceLastBlock > MAX_INDEXER_LAG_S) {
      throw new Error(`treasury source is behind (healthy ${answer.healthy}, ${answer.secondsSinceLastBlock} s)`);
    }
    const matched: { address: string; instance: SourceInstance }[] = [];
    const absent: string[] = [];
    for (const c of known) {
      const instance = answer.instances.find((i) => i.identifier === c.instance && i.registry.treasuryScript.scriptHash === c.scriptHash);
      if (instance) matched.push({ address: c.stakeAddress, instance });
      else absent.push(c.stakeAddress);
    }
    await saveFlowError(db, absent, 'not in the source');
    // Most contracts were never in the source. One that had data and is gone
    // means the source changed, and its page would quietly grow old.
    const withData = absent.length > 0 ? await listFlowAddresses(db) : new Set<string>();
    const vanished = absent.filter((a) => withData.has(a));
    if (vanished.length > 0) console.warn(`[treasury-flows] no longer in the source: ${vanished.join(', ')}`);
    let failed = vanished.length;
    if (matched.length === 0) return { checked: 0, failed };

    const addresses = matched.map((m) => m.address);
    const sweeps = matched.flatMap((m) => m.instance.treasuryHistory.outflows.filter((o) => o.kind === 'Sweep').map((o) => o.transaction));
    const [balances, assets, donationRows] = await Promise.all([
      koios.accountBalances(addresses),
      koios.accountAssetsOf(addresses, FLOW_ASSETS.flatMap((a) => a.policyId ?? [])),
      koios.txDonations([...new Set(sweeps)]),
    ]);
    const donations = new Map(donationRows.map((d) => [d.txHash, d.donation]));

    for (const { address, instance } of matched) {
      const balance = balances.find((b) => b.stakeAddress === address);
      const result = balance
        ? evaluateInstance(instance, {
            utxo: balance.utxo,
            rewards: balance.rewards,
            assets: new Map(assets.filter((a) => a.stakeAddress === address).map((a) => [a.assetId, a.quantity])),
            donations,
          })
        : { ok: false as const, reason: 'no balance from Koios' };
      if (result.ok) {
        await saveFlowSnapshot(db, address, result.snapshot, now);
      } else {
        failed++;
        await saveFlowError(db, [address], result.reason);
        console.warn(`[treasury-flows] ${address}: ${result.reason}`);
      }
    }
    return { checked: matched.length, failed };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    await saveFlowError(db, known.map((c) => c.stakeAddress), reason);
    console.warn(`[treasury-flows] ${reason.slice(0, 300)}`);
    return { checked: 0, failed: 1 };
  }
}
