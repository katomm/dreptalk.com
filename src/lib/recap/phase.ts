/// <reference types="@cloudflare/workers-types" />
// The recap step of the DRep sync: load, compute, swap the year's rows. It
// runs every DRep cron until the first run at or after FINALIZE_AT_MS with
// complete sources writes finalized_at, then every later run is one meta read.

import type { NetworkConfig } from '../config/network.js';
import { getRecapMeta, replaceRecaps } from '../db/recap.js';
import { loadRecapInput } from '../db/recapInputs.js';
import type { SyncPhaseOutcome } from '../db/syncRuns.js';
import { computeRecaps } from './compute.js';
import { FINALIZE_AT_MS, RECAP_YEAR } from './year.js';

/**
 * Phases that feed the recap, per sync kind. Only their outcomes decide
 * readiness, so a chronically failing unrelated phase (avatars, constitutions,
 * group GC) never holds the snapshot open. The vote phases write drep_votes
 * and archive superseded rows into drep_vote_history.
 */
export const RECAP_SOURCE_PHASES = {
  votes: ['votes', 'finalized-backfill'],
  dreps: ['voting-power-history', 'vote-history-sweep'],
} as const;

/** After this the snapshot freezes even without clean sources, so a broken source cannot keep it open forever. */
export const FINALIZE_BACKSTOP_MS = FINALIZE_AT_MS + 7 * 24 * 3_600_000;

export interface RecapLogger {
  log: (msg: string) => void;
  warn: (msg: string) => void;
}

/**
 * Every named phase is present with ok true and no failed items (fails closed
 * when one is missing). A phase that returns failed items is still recorded
 * as ok, so the count has to be checked as well.
 */
function phasesOk(outcomes: readonly SyncPhaseOutcome[], names: readonly string[]): boolean {
  return names.every((name) => outcomes.some((o) => o.phase === name && o.ok === true && (o.failed ?? 0) === 0));
}

function parsePhases(phases: string | null): SyncPhaseOutcome[] {
  if (!phases) return [];
  try {
    const parsed: unknown = JSON.parse(phases);
    return Array.isArray(parsed) ? (parsed as SyncPhaseOutcome[]) : [];
  } catch {
    return [];
  }
}

/**
 * True when the latest finished run of each source kind started at or after
 * FINALIZE_AT_MS and its recap source phases succeeded. A killed run (reaped,
 * so finished but with no phases) never counts.
 */
export async function recapSourcesReady(db: D1Database, now: number): Promise<boolean> {
  for (const [kind, names] of Object.entries(RECAP_SOURCE_PHASES)) {
    const row = await db
      .prepare(
        `SELECT started_at, phases FROM sync_runs
          WHERE kind = ? AND finished_at IS NOT NULL AND status <> 'running' AND started_at <= ?
          ORDER BY started_at DESC, id DESC LIMIT 1`,
      )
      .bind(kind, now)
      .first<{ started_at: number; phases: string | null }>();
    if (!row || row.started_at < FINALIZE_AT_MS) return false;
    if (!phasesOk(parsePhases(row.phases), names)) return false;
  }
  return true;
}

/** The current DRep run's source phases all ran and succeeded. */
export function earlierPhasesReady(outcomes: readonly SyncPhaseOutcome[]): boolean {
  return phasesOk(outcomes, RECAP_SOURCE_PHASES.dreps);
}

async function writeRecaps(
  db: D1Database,
  cfg: NetworkConfig,
  now: number,
  finalize: boolean,
): Promise<{ written: number; finalized: boolean; skipped: boolean }> {
  const input = await loadRecapInput(db, cfg, now);
  const { payloads } = computeRecaps(input, now);
  // Every cohort member is written. Whether a recap page is shown (registered,
  // listed) is read from the live dreps row at request time.
  const rows = [...payloads.values()].map((payload) => ({ drepId: payload.drepId, payload }));
  const r = await replaceRecaps(db, RECAP_YEAR, rows, now, finalize);
  return { written: r.written ? rows.length : 0, finalized: r.finalized, skipped: !r.written };
}

export async function runRecapPhase(
  db: D1Database,
  cfg: NetworkConfig,
  now: number,
  sourcesReady: boolean,
): Promise<{ written: number; finalized: boolean; skipped: boolean }> {
  const meta = await getRecapMeta(db, RECAP_YEAR);
  if (meta?.finalizedAt != null) return { written: 0, finalized: false, skipped: true };
  return writeRecaps(db, cfg, now, now >= FINALIZE_AT_MS && sourcesReady);
}

/**
 * The drep-recap sync phase. Meta first, so a finalized year costs one read.
 * From FINALIZE_AT_MS on it checks the sources, warns once per run while they
 * are not ready, and finalizes anyway from FINALIZE_BACKSTOP_MS on.
 */
export async function runRecapSyncPhase(
  db: D1Database,
  cfg: NetworkConfig,
  now: number,
  outcomes: readonly SyncPhaseOutcome[],
  logger: RecapLogger = console,
): Promise<{ written: number; finalized: boolean; skipped: boolean }> {
  const meta = await getRecapMeta(db, RECAP_YEAR);
  if (meta?.finalizedAt != null) return { written: 0, finalized: false, skipped: true };

  let finalize = false;
  if (now >= FINALIZE_AT_MS) {
    const ready = earlierPhasesReady(outcomes) && (await recapSourcesReady(db, now));
    if (ready) {
      finalize = true;
    } else if (now >= FINALIZE_BACKSTOP_MS) {
      logger.warn('[drep-recap] sources not ready past the backstop, finalizing anyway');
      finalize = true;
    } else {
      logger.warn('[drep-recap] sources not ready, snapshot stays open');
    }
  }
  const r = await writeRecaps(db, cfg, now, finalize);
  logger.log(`[drep-recap] written=${r.written} finalized=${r.finalized}${r.skipped ? ' skipped=already-finalized' : ''}`);
  return r;
}
