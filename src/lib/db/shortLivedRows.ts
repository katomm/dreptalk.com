/// <reference types="@cloudflare/workers-types" />

/**
 * Deletes device pairings and Telegram newcomer watches whose time is up. Both
 * hold personal data (a User-Agent, a Telegram user ID), and the request paths
 * only sweep them when the next pairing or group join comes in.
 */
export async function deleteExpiredShortLivedRows(db: D1Database, nowMs: number): Promise<number> {
  const results = await db.batch([
    // Pairings expire in unix seconds, watches in milliseconds.
    db.prepare('DELETE FROM device_pairings WHERE expires_at <= ?').bind(Math.floor(nowMs / 1000)),
    db.prepare('DELETE FROM telegram_group_watch WHERE expires_at <= ?').bind(nowMs),
  ]);
  return results.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
}
