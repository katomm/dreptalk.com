/// <reference types="@cloudflare/workers-types" />
// The recap step of the DRep sync: load, compute, swap the year's rows. It
// runs every DRep cron until the first run at or after FINALIZE_AT_MS with
// complete sources writes finalized_at, then every later run returns at once.

import type { NetworkConfig } from '../config/network.js';
import { getRecapMeta, replaceRecaps } from '../db/recap.js';
import { loadRecapInput } from '../db/recapInputs.js';
import type { SyncPhaseOutcome } from '../db/syncRuns.js';
import { computeRecaps } from './compute.js';
import { FINALIZE_AT_MS, RECAP_YEAR } from './year.js';

/** The sync kinds whose latest finished run must be clean before the snapshot freezes. */
const SOURCE_KINDS = ['votes', 'dreps'] as const;
/** Phases of the current DRep run the recap reads from. */
const CURRENT_RUN_SOURCES = ['voting-power-history', 'vote-history-sweep'] as const;

function phasesClean(phases: string | null): boolean {
  if (!phases) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(phases);
  } catch {
    return false;
  }
  return (
    Array.isArray(parsed) &&
    parsed.length > 0 &&
    parsed.every((p) => typeof p === 'object' && p !== null && (p as SyncPhaseOutcome).ok === true)
  );
}

/**
 * True when the latest finished run of each source kind started at or after
 * FINALIZE_AT_MS and ran every phase without a failure. A killed run (reaped,
 * so finished but with no phases) never counts as clean.
 */
export async function recapSourcesReady(db: D1Database, now: number): Promise<boolean> {
  for (const kind of SOURCE_KINDS) {
    const row = await db
      .prepare(
        `SELECT started_at, status, phases FROM sync_runs
          WHERE kind = ? AND finished_at IS NOT NULL AND status <> 'running' AND started_at <= ?
          ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .bind(kind, now)
      .first<{ started_at: number; status: string; phases: string | null }>();
    if (!row || row.started_at < FINALIZE_AT_MS) return false;
    if (row.status !== 'ok' && row.status !== 'partial') return false;
    if (!phasesClean(row.phases)) return false;
  }
  return true;
}

/** The current run's source phases all ran and succeeded (fail closed when one is missing). */
export function earlierPhasesReady(outcomes: readonly SyncPhaseOutcome[]): boolean {
  return CURRENT_RUN_SOURCES.every((name) => outcomes.some((o) => o.phase === name && o.ok));
}

export async function runRecapPhase(
  db: D1Database,
  cfg: NetworkConfig,
  now: number,
  sourcesReady: boolean,
): Promise<{ written: number; finalized: boolean; skipped: boolean }> {
  const meta = await getRecapMeta(db, RECAP_YEAR);
  if (meta?.finalizedAt != null) return { written: 0, finalized: false, skipped: true };

  const input = await loadRecapInput(db, cfg, now);
  const { payloads } = computeRecaps(input, now);
  const finalize = now >= FINALIZE_AT_MS && sourcesReady;
  // Every cohort member is written. Whether a recap page is shown (registered,
  // listed) is read from the live dreps row at request time.
  const rows = [...payloads.values()].map((payload) => ({ drepId: payload.drepId, payload }));
  await replaceRecaps(db, RECAP_YEAR, rows, now, finalize);
  return { written: rows.length, finalized: finalize, skipped: false };
}
