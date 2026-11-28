// One step of the treasury-contract-names sync: check one recipient address
// completely against Koios and store the outcome. Every HTTP request is paid
// for from a small budget, and the phase's Koios client does not retry, so the
// budget bounds the real requests and the wall time of a cron tick.
//
// Outcomes: a complete check stores 'named' or 'none'. Exceeding the budget or
// a permanent 4xx stores 'deferred', so one heavy address never blocks the
// queue. A transient failure or an unreadable datum writes nothing and the
// address comes back on the next run.
import type { NetworkConfig } from '../config/network.js';
import { deferContractName, nextContractNameAddress, saveContractName } from '../db/treasuryContractNames.js';
import { listAllTreasuryRows } from '../db/treasury.js';
import { KoiosHttpError } from '../koios/client.js';
import {
  candidateInstances,
  DatumUnreadable,
  REGISTRY_ASSET_HEX,
  registryTreasuryHash,
  resolveContractName,
  type CandidateFacts,
  type ContractNameResult,
} from './contractNames.js';
import { groupRecipients } from './recipients.js';

export const CONTRACT_NAMES_BUDGET = 12;
const PAGE = 1000;
const METADATA_CHUNK = 25;

export interface ContractNameKoios {
  accountTxHashes(stakeAddress: string, offset?: number): Promise<string[]>;
  txMetadata(txHashes: string[]): Promise<{ tx_hash: string; metadata: Record<string, unknown> | null }[]>;
  assetUtxos(policyId: string, assetNameHex: string): Promise<{ datum_hash: string | null; inline_datum: unknown | null }[]>;
  datumValue(datumHash: string): Promise<unknown | null>;
  registryMint(policyId: string, assetNameHex: string): Promise<{ mintTx: string | null; mintMetadata: Record<string, unknown> | null }>;
}

export class BudgetExceeded extends Error {}

export class CallBudget {
  used = 0;
  constructor(private readonly max: number) {}
  spend(): void {
    if (this.used >= this.max) throw new BudgetExceeded(`request budget of ${this.max} used up`);
    this.used++;
  }
}

/** A 4xx other than 429: the request itself is wrong, the same address would fail again. */
export function isPermanentKoiosError(e: unknown): boolean {
  return e instanceof KoiosHttpError && e.status >= 400 && e.status < 500 && e.status !== 429;
}

/** Inline datum in the same parsed shape as datum_info's `value`, else null. */
function parsedInline(inline: unknown): unknown | null {
  if (typeof inline !== 'object' || inline === null) return null;
  const v = (inline as { value?: unknown }).value ?? inline;
  return typeof v === 'object' && v !== null && 'fields' in v ? v : null;
}

async function candidateFacts(koios: ContractNameKoios, instance: string, budget: CallBudget): Promise<CandidateFacts> {
  budget.spend();
  const utxos = await koios.assetUtxos(instance, REGISTRY_ASSET_HEX);
  let treasuryHash: CandidateFacts['treasuryHash'] = null;
  if (utxos.length === 1) {
    const [u] = utxos;
    let datum: unknown | null;
    if (u.datum_hash) {
      budget.spend();
      datum = await koios.datumValue(u.datum_hash);
    } else {
      datum = parsedInline(u.inline_datum);
    }
    // Throws DatumUnreadable for null: retry later rather than store a negative.
    treasuryHash = registryTreasuryHash(datum);
  }
  return { instance, registryUtxos: utxos.length, treasuryHash, mintTx: null, mintMetadata: null };
}

export async function checkContractName(
  koios: ContractNameKoios,
  stakeAddress: string,
  scriptHash: string,
  budget: CallBudget,
): Promise<ContractNameResult> {
  const hashes: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    budget.spend();
    const page = await koios.accountTxHashes(stakeAddress, offset);
    hashes.push(...page);
    if (page.length < PAGE) break;
  }
  // Chronological scan: a contract's own instance appears in its first
  // transactions (initialize), so the scan stops at the first candidate whose
  // registry names this script. That keeps large, growing contracts inside the
  // budget, and an instance that only shows up later can never win.
  const hash = scriptHash.toLowerCase();
  const seen = new Set<string>();
  const facts: CandidateFacts[] = [];
  for (let i = 0; i < hashes.length; i += METADATA_CHUNK) {
    budget.spend();
    const chunk = await koios.txMetadata(hashes.slice(i, i + METADATA_CHUNK));
    for (const instance of candidateInstances(chunk)) {
      if (seen.has(instance)) continue;
      seen.add(instance);
      facts.push(await candidateFacts(koios, instance, budget));
    }
    if (facts.some((f) => f.registryUtxos === 1 && f.treasuryHash === hash)) break;
  }

  const matches = facts.filter((f) => f.registryUtxos === 1 && f.treasuryHash === hash);
  if (matches.length === 1) {
    budget.spend();
    const mint = await koios.registryMint(matches[0].instance, REGISTRY_ASSET_HEX);
    matches[0].mintTx = mint.mintTx;
    matches[0].mintMetadata = mint.mintMetadata;
  } else if (matches.length > 1) {
    console.warn(`[contract-names] ${stakeAddress}: ${matches.length} registries name ${hash}: ${matches.map((m) => m.instance).join(', ')}`);
  }
  return resolveContractName(hash, facts);
}

export interface SyncContractNamesDeps {
  db: D1Database;
  koios: ContractNameKoios;
  cfg: NetworkConfig;
  now: number;
}

/** Checks the next due script-hash recipient. `failed` is 1 when the check did not complete. */
export async function syncContractNames(deps: SyncContractNamesDeps): Promise<{ checked: string | null; failed: number }> {
  const summaries = groupRecipients(await listAllTreasuryRows(deps.db), deps.cfg);
  const scripts = summaries.filter((s) => s.key?.credType === 'scriptHash' && s.address);
  const byAddress = new Map(scripts.map((s) => [s.address as string, s.key?.hash as string]));
  const next = await nextContractNameAddress(deps.db, [...byAddress.keys()], deps.now);
  if (!next) return { checked: null, failed: 0 };
  const budget = new CallBudget(CONTRACT_NAMES_BUDGET);
  try {
    const result = await checkContractName(deps.koios, next, byAddress.get(next) as string, budget);
    await saveContractName(deps.db, next, result, deps.now);
    console.log(`[contract-names] ${next}: ${result.status}${result.status === 'named' ? ` "${result.label}"` : ` (${result.reason})`}, ${budget.used} requests`);
    return { checked: next, failed: 0 };
  } catch (e) {
    if (e instanceof BudgetExceeded || isPermanentKoiosError(e)) {
      await deferContractName(deps.db, next, deps.now);
      console.warn(`[contract-names] ${next}: deferred (${e instanceof Error ? e.message : String(e)})`);
    } else if (e instanceof DatumUnreadable) {
      console.warn(`[contract-names] ${next}: registry datum not readable, retry next run`);
    } else {
      console.warn(`[contract-names] ${next}: ${e instanceof Error ? e.message : String(e)}, retry next run`);
    }
    return { checked: next, failed: 1 };
  }
}
