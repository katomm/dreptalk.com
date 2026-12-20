/// <reference types="@cloudflare/workers-types" />
// The "your recap is ready" notification: once the launch instant has passed,
// every account linked to a DRep whose recap row exists and whose recap page
// is allowed gets one recap_ready row. Idempotency comes from the
// notifications (recipient_id, event_key) partial unique index with event_key
// recap:<year>:<drepId>, so every later sync run is a no-op for accounts
// already notified and only picks up newly linked accounts or new recaps.

import { DB_NOW_MS } from '../db/sql.js';
import { SPECIAL_DREP_IDS } from '../dreps/special.js';
import { RECAP_NOTIFY_FROM_MS, RECAP_YEAR } from './year.js';

export interface RecapReadyPayload {
  year: number;
  drepId: string;
}

/**
 * Writes one recap_ready notification per DRep-linked account (is_drep = 1,
 * status active, the same recipients as the drep_stats digest) whose DRep has
 * a recap row for RECAP_YEAR. The dreps join mirrors recapPageAllowed
 * (registered, not a special id, not do-not-list), so nobody is sent to a
 * page that 404s. Nothing is written before RECAP_NOTIFY_FROM_MS.
 */
export async function notifyRecapsReady(db: D1Database, now: number): Promise<{ notified: number }> {
  if (now < RECAP_NOTIFY_FROM_MS) return { notified: 0 };
  // The event key prefix is bound as a string so the year never renders as a REAL.
  const res = await db
    .prepare(
      `INSERT INTO notifications (id, recipient_id, type, event_key, payload, created_at)
       SELECT lower(hex(randomblob(16))), u.id, 'recap_ready', ?2 || r.drep_id,
              json_object('year', ?1, 'drepId', r.drep_id), ${DB_NOW_MS}
         FROM drep_recap r
         JOIN dreps d ON d.drep_id = r.drep_id
         JOIN users u ON u.drep_id = r.drep_id
        WHERE r.year = ?1
          AND d.status = 'registered' AND d.do_not_list = 0
          AND r.drep_id NOT IN (?3, ?4)
          AND u.is_drep = 1 AND u.status = 'active'
       ON CONFLICT(recipient_id, event_key) WHERE event_key IS NOT NULL DO NOTHING`,
    )
    .bind(RECAP_YEAR, `recap:${RECAP_YEAR}:`, SPECIAL_DREP_IDS[0], SPECIAL_DREP_IDS[1])
    .run();
  return { notified: res.meta.changes ?? 0 };
}

/** The recap_ready payload, or null for anything malformed. */
export function parseRecapReadyPayload(payload: string | null): RecapReadyPayload | null {
  if (!payload) return null;
  try {
    const { year, drepId } = JSON.parse(payload) as Record<string, unknown>;
    if (typeof year !== 'number' || typeof drepId !== 'string' || !drepId) return null;
    return { year, drepId };
  } catch {
    return null;
  }
}

/** Title shared by the push message and the inbox row. */
export function recapReadyTitle(p: RecapReadyPayload): string {
  return `Your ${p.year} recap is ready`;
}

export const RECAP_READY_BODY = 'See your year in Cardano governance and share it';
