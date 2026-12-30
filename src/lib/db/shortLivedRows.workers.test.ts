import { beforeEach, describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { deleteExpiredShortLivedRows } from './shortLivedRows.js';

const NOW_MS = 1_700_000_000_000;
const NOW_SEC = NOW_MS / 1000;

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM device_pairings'), env.DB.prepare('DELETE FROM telegram_group_watch')]);
});

describe('deleteExpiredShortLivedRows', () => {
  it('deletes only the rows whose own time unit says they are over', async () => {
    const pairing = (id: string, expiresAt: number) =>
      env.DB.prepare(
        `INSERT INTO device_pairings (pairing_id, code_hash, secret_hash, status, user_agent, created_at, expires_at)
         VALUES (?1, ?1, 's', 'pending', 'agent', 0, ?2)`,
      ).bind(id, expiresAt);
    const watch = (userId: number, expiresAt: number) =>
      env.DB.prepare('INSERT INTO telegram_group_watch (chat_id, user_id, expires_at) VALUES (?, ?, ?)').bind('-100', userId, expiresAt);
    await env.DB.batch([pairing('over', NOW_SEC), pairing('open', NOW_SEC + 1), watch(1, NOW_MS), watch(2, NOW_MS + 1)]);

    expect(await deleteExpiredShortLivedRows(env.DB, NOW_MS)).toBe(2);

    const pairings = await env.DB.prepare('SELECT pairing_id FROM device_pairings').all<{ pairing_id: string }>();
    const watches = await env.DB.prepare('SELECT user_id FROM telegram_group_watch').all<{ user_id: number }>();
    expect(pairings.results).toEqual([{ pairing_id: 'open' }]);
    expect(watches.results).toEqual([{ user_id: 2 }]);
  });
});
