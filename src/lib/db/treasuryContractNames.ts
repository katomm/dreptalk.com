/// <reference types="@cloudflare/workers-types" />
// D1 access for treasury_contract_names. A 'named' row is final: a published
// TOM name cannot change, so no write ever replaces it. Every complete check
// advances checked_at, so the picker does not take the same address again
// before its recheck window.
import type { ContractNameResult } from '../treasury/contractNames.js';

export interface StoredContractName {
  stakeAddress: string;
  status: 'named' | 'none' | 'deferred';
  instance: string | null;
  label: string | null;
  publishTx: string | null;
  checkedAt: number;
}

const DAY = 86_400_000;

interface Row {
  stake_address: string;
  status: StoredContractName['status'];
  instance: string | null;
  label: string | null;
  publish_tx: string | null;
  checked_at: number;
}

/**
 * The next address to check, in this order: the first of `candidates` (largest
 * paid first) without a row, the deferred row checked longest ago and more than
 * a day back, the none row checked longest ago and more than `recheckMs` back.
 */
export async function nextContractNameAddress(
  db: D1Database,
  candidates: string[],
  now: number,
  recheckMs = 30 * DAY,
): Promise<string | null> {
  if (candidates.length === 0) return null;
  const stored = await listContractNames(db);
  const fresh = candidates.find((a) => !stored.has(a));
  if (fresh) return fresh;
  const due = (status: StoredContractName['status'], age: number) =>
    candidates
      .map((a) => stored.get(a))
      .filter((r): r is StoredContractName => r?.status === status && r.checkedAt < now - age)
      .sort((x, y) => x.checkedAt - y.checkedAt)[0]?.stakeAddress ?? null;
  return due('deferred', DAY) ?? due('none', recheckMs);
}

const UPSERT = `INSERT INTO treasury_contract_names (stake_address, status, instance, label, publish_tx, checked_at)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6)
  ON CONFLICT (stake_address) DO UPDATE SET
    status = excluded.status, instance = excluded.instance, label = excluded.label,
    publish_tx = excluded.publish_tx, checked_at = excluded.checked_at
  WHERE treasury_contract_names.status <> 'named'`;

export async function saveContractName(db: D1Database, stakeAddress: string, r: ContractNameResult, now: number): Promise<void> {
  const named = r.status === 'named';
  await db
    .prepare(UPSERT)
    .bind(stakeAddress, r.status, r.instance, named ? r.label : null, named ? r.publishTx : null, now)
    .run();
}

export async function deferContractName(db: D1Database, stakeAddress: string, now: number): Promise<void> {
  await db.prepare(UPSERT).bind(stakeAddress, 'deferred', null, null, null, now).run();
}

/** Every stored row, keyed by stake address. A few dozen rows, read whole. */
export async function listContractNames(db: D1Database): Promise<Map<string, StoredContractName>> {
  const { results } = await db
    .prepare('SELECT stake_address, status, instance, label, publish_tx, checked_at FROM treasury_contract_names')
    .all<Row>();
  return new Map(
    results.map((r) => [
      r.stake_address,
      { stakeAddress: r.stake_address, status: r.status, instance: r.instance, label: r.label, publishTx: r.publish_tx, checkedAt: r.checked_at },
    ]),
  );
}
