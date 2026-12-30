/// <reference types="@cloudflare/workers-types" />
// D1 access for treasury_contract_flows. A snapshot is replaced only by a
// newer one that passed its checks, a failed run never removes it.
import { parseSnapshot, SNAPSHOT_VERSION, type FlowSnapshot } from '../treasury/contractFlows.js';

const MAX_ERROR = 300;

/** Unix ms of the newest sync attempt, null before the first one. */
export async function lastFlowAttempt(db: D1Database): Promise<number | null> {
  return db.prepare('SELECT MAX(attempted_at) AS at FROM treasury_contract_flows').first<number | null>('at');
}

/** Records an attempt for every contract, before the first request goes out. */
export async function markFlowAttempts(db: D1Database, rows: { stakeAddress: string; instance: string }[], now: number): Promise<void> {
  if (rows.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO treasury_contract_flows (stake_address, instance, attempted_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (stake_address) DO UPDATE SET instance = excluded.instance, attempted_at = excluded.attempted_at, last_error = NULL`,
  );
  await db.batch(rows.map((r) => stmt.bind(r.stakeAddress, r.instance, now)));
}

export async function saveFlowSnapshot(db: D1Database, stakeAddress: string, snapshot: FlowSnapshot, now: number): Promise<void> {
  await db
    .prepare('UPDATE treasury_contract_flows SET snapshot = ?2, verified_at = ?3, last_error = NULL WHERE stake_address = ?1')
    .bind(stakeAddress, JSON.stringify(snapshot), now)
    .run();
}

export async function saveFlowError(db: D1Database, stakeAddresses: string[], reason: string): Promise<void> {
  if (stakeAddresses.length === 0) return;
  const stmt = db.prepare('UPDATE treasury_contract_flows SET last_error = ?2 WHERE stake_address = ?1');
  await db.batch(stakeAddresses.map((a) => stmt.bind(a, reason.slice(0, MAX_ERROR))));
}

export async function getContractFlow(db: D1Database, stakeAddress: string): Promise<{ snapshot: FlowSnapshot; verifiedAt: number } | null> {
  const row = await db
    .prepare('SELECT snapshot, verified_at FROM treasury_contract_flows WHERE stake_address = ?')
    .bind(stakeAddress)
    .first<{ snapshot: string | null; verified_at: number | null }>();
  const snapshot = parseSnapshot(row?.snapshot ?? null);
  return snapshot && row?.verified_at != null ? { snapshot, verifiedAt: row.verified_at } : null;
}

/** Contracts whose page can show a snapshot. */
export async function listFlowAddresses(db: D1Database): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT stake_address FROM treasury_contract_flows
       WHERE CASE WHEN json_valid(snapshot) THEN json_extract(snapshot, '$.version') END = ?`,
    )
    .bind(SNAPSHOT_VERSION)
    .all<{ stake_address: string }>();
  return new Set(results.map((r) => r.stake_address));
}
