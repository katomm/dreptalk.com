/// <reference types="@cloudflare/workers-types" />
// Delegations started from a recap page. The page reports a submitted tx hash,
// the DRep sync later confirms it against the chain. The metric is "reported
// and confirmed on chain", internal only, and no stake address is stored.

import type { TxInfoCertsRow } from '../koios/client.js';
import { normalizeTarget } from '../delegation/provenance.js';
import { recapPageAllowed } from './gate.js';
import { RECAP_YEAR } from './year.js';

/** Pending rows looked up per run, never checked first, then the longest unchecked. */
export const CONFIRM_BATCH = 100;
/** A tx counts only when its block time lies this close to the report. */
export const CONFIRM_WINDOW_MS = 2 * 3_600_000;
/** Pending rows older than this are dropped unconfirmed. */
export const PENDING_EXPIRY_MS = 48 * 3_600_000;

/**
 * The submit time to record: the client's original submit time on a retry
 * when it is a finite time within the last 48 hours and not in the future,
 * otherwise now.
 */
export function reportedSubmitTime(submittedAt: unknown, now: number): number {
  return typeof submittedAt === 'number' &&
    Number.isFinite(submittedAt) &&
    submittedAt <= now &&
    submittedAt >= now - PENDING_EXPIRY_MS
    ? submittedAt
    : now;
}

export async function recordRecapDelegation(
  db: D1Database,
  row: { txHash: string; drepId: string; network: string; now: number },
): Promise<'recorded' | 'duplicate'> {
  const res = await db
    .prepare(
      `INSERT INTO recap_delegations (tx_hash, drep_id, year, network, submitted_at, confirmed_at)
       VALUES (?, ?, ?, ?, ?, NULL)
       ON CONFLICT(tx_hash) DO NOTHING`,
    )
    .bind(row.txHash, row.drepId, RECAP_YEAR, row.network, row.now)
    .run();
  return (res.meta.changes ?? 0) > 0 ? 'recorded' : 'duplicate';
}

/** True when the id has a recap page: the live dreps row passes recapPageAllowed and a recap row exists for RECAP_YEAR. */
export async function isRecapDelegationTarget(db: D1Database, drepId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT d.drep_id, d.status, d.do_not_list FROM dreps d
       JOIN drep_recap r ON r.drep_id = d.drep_id AND r.year = ?
       WHERE d.drep_id = ?`,
    )
    .bind(RECAP_YEAR, drepId)
    .first<{ drep_id: string; status: string; do_not_list: number }>();
  return recapPageAllowed(row ? { drepId: row.drep_id, status: row.status, doNotList: row.do_not_list === 1 } : null);
}

interface VoteDelegationInfo {
  drep_id?: unknown;
}

type Verdict = 'confirmed' | 'rejected' | 'pending';

function verdict(tx: TxInfoCertsRow | undefined, drepId: string, submittedAt: number): Verdict {
  // Not on chain yet, or no block time yet: no verdict, the row stays pending.
  if (tx === undefined || tx.tx_timestamp == null) return 'pending';
  if (Math.abs(tx.tx_timestamp * 1000 - submittedAt) > CONFIRM_WINDOW_MS) return 'rejected';
  const matches = (tx.certificates ?? []).some(
    (c) => c.type === 'vote_delegation' && normalizeTarget((c.info as VoteDelegationInfo | null)?.drep_id) === drepId,
  );
  return matches ? 'confirmed' : 'rejected';
}

/**
 * Confirms pending reports against the chain. A tx Koios returns with a block
 * time gets a final verdict: confirmed, or deleted right away when the chain
 * rules it out (no matching cert, or outside the window), so forged reports
 * cannot hold the queue. Rows still without a verdict are stamped with the
 * check time and move behind the unchecked ones, and expire after 48 hours.
 */
export async function confirmRecapDelegations(
  db: D1Database,
  koios: { txInfoCertsBatch(h: string[]): Promise<TxInfoCertsRow[]> },
  now: number,
): Promise<{ confirmed: number; rejected: number; expired: number }> {
  const expiredRes = await db
    .prepare('DELETE FROM recap_delegations WHERE confirmed_at IS NULL AND submitted_at < ?')
    .bind(now - PENDING_EXPIRY_MS)
    .run();
  const expired = expiredRes.meta.changes ?? 0;

  const pending = await db
    .prepare(
      `SELECT tx_hash, drep_id, submitted_at FROM recap_delegations
       WHERE confirmed_at IS NULL
       ORDER BY last_checked_at ASC NULLS FIRST, submitted_at, tx_hash
       LIMIT ?`,
    )
    .bind(CONFIRM_BATCH)
    .all<{ tx_hash: string; drep_id: string; submitted_at: number }>();
  if (pending.results.length === 0) return { confirmed: 0, rejected: 0, expired };

  const txs = await koios.txInfoCertsBatch(pending.results.map((r) => r.tx_hash));
  const byHash = new Map(txs.map((t) => [t.tx_hash, t]));
  const stmts: D1PreparedStatement[] = [];
  let confirmed = 0;
  let rejected = 0;
  for (const r of pending.results) {
    const v = verdict(byHash.get(r.tx_hash), r.drep_id, r.submitted_at);
    // One statement per row keeps every statement far below D1's bound-param cap.
    if (v === 'confirmed') {
      confirmed++;
      stmts.push(
        db.prepare('UPDATE recap_delegations SET confirmed_at = ? WHERE tx_hash = ? AND confirmed_at IS NULL').bind(now, r.tx_hash),
      );
    } else if (v === 'rejected') {
      rejected++;
      stmts.push(db.prepare('DELETE FROM recap_delegations WHERE tx_hash = ? AND confirmed_at IS NULL').bind(r.tx_hash));
    } else {
      // Still unknown: stamped, so the next run checks the rows behind it first.
      stmts.push(db.prepare('UPDATE recap_delegations SET last_checked_at = ? WHERE tx_hash = ?').bind(now, r.tx_hash));
    }
  }
  if (stmts.length > 0) await db.batch(stmts);
  return { confirmed, rejected, expired };
}
