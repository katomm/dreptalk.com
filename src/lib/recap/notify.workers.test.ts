/// <reference types="@cloudflare/workers-types" />
// recap_ready fan-out, run in real workerd via @cloudflare/vitest-plugin.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { notifyRecapsReady, parseRecapReadyPayload } from './notify.js';
import { RECAP_NOTIFY_FROM_MS, RECAP_YEAR } from './year.js';
import { addChannel, getPendingCounts, getPrefs, listChannels } from '../db/notificationChannels.js';
import { resolvePendingLead } from '../notifications/pendingLead.js';

const db = () => env.DB as D1Database;
const AFTER = RECAP_NOTIFY_FROM_MS + 1;

let seq = 0;
async function seedUser(drepId: string | null, opts: { isDrep?: boolean; status?: string } = {}): Promise<string> {
  const id = `recap_user_${++seq}`;
  await db()
    .prepare(
      `INSERT INTO users (id, drep_id, is_drep, role, status, created_at, last_verified_at, notif_seen_at)
       VALUES (?, ?, ?, 'drep', ?, 0, 0, 0)`,
    )
    .bind(id, drepId, (opts.isDrep ?? !!drepId) ? 1 : 0, opts.status ?? 'active')
    .run();
  return id;
}

async function seedDrep(drepId: string, opts: { status?: string; doNotList?: boolean; recap?: boolean; year?: number } = {}) {
  await db()
    .prepare(
      `INSERT INTO dreps (drep_id, status, active, name, do_not_list, last_synced_at, created_at)
       VALUES (?, ?, 1, 'Recap DRep', ?, 0, 0)`,
    )
    .bind(drepId, opts.status ?? 'registered', opts.doNotList ? 1 : 0)
    .run();
  if (opts.recap ?? true) {
    await db()
      .prepare('INSERT INTO drep_recap (year, drep_id, payload) VALUES (?, ?, ?)')
      .bind(opts.year ?? RECAP_YEAR, drepId, '{}')
      .run();
  }
}

async function recapRows(userId: string) {
  return (
    (
      await db()
        .prepare("SELECT type, event_key, payload FROM notifications WHERE recipient_id = ? AND type = 'recap_ready'")
        .bind(userId)
        .all<{ type: string; event_key: string; payload: string }>()
    ).results ?? []
  );
}

describe('notifyRecapsReady', () => {
  it('writes nothing before the launch instant', async () => {
    await seedDrep('drep_rn_early');
    const user = await seedUser('drep_rn_early');
    expect(await notifyRecapsReady(db(), RECAP_NOTIFY_FROM_MS - 1)).toEqual({ notified: 0 });
    expect(await recapRows(user)).toHaveLength(0);
  });

  it('writes one row per linked account after it, and a rerun writes nothing new', async () => {
    await seedDrep('drep_rn_a');
    const a1 = await seedUser('drep_rn_a');
    const a2 = await seedUser('drep_rn_a');

    expect(await notifyRecapsReady(db(), RECAP_NOTIFY_FROM_MS)).toEqual({ notified: 2 });
    for (const id of [a1, a2]) {
      const rows = await recapRows(id);
      expect(rows).toHaveLength(1);
      expect(rows[0].event_key).toBe(`recap:${RECAP_YEAR}:drep_rn_a`);
      expect(JSON.parse(rows[0].payload)).toEqual({ year: RECAP_YEAR, drepId: 'drep_rn_a' });
      expect(parseRecapReadyPayload(rows[0].payload)).toEqual({ year: RECAP_YEAR, drepId: 'drep_rn_a' });
    }

    expect(await notifyRecapsReady(db(), AFTER + 3_600_000)).toEqual({ notified: 0 });
    expect(await recapRows(a1)).toHaveLength(1);
  });

  it('skips DReps whose recap page is not allowed', async () => {
    await seedDrep('drep_rn_retired', { status: 'retired' });
    await seedDrep('drep_rn_hidden', { doNotList: true });
    await seedDrep('drep_always_abstain');
    const retired = await seedUser('drep_rn_retired');
    const hidden = await seedUser('drep_rn_hidden');
    const special = await seedUser('drep_always_abstain');

    await notifyRecapsReady(db(), AFTER);
    expect(await recapRows(retired)).toHaveLength(0);
    expect(await recapRows(hidden)).toHaveLength(0);
    expect(await recapRows(special)).toHaveLength(0);
  });

  it('skips accounts without a recap, unlinked accounts and inactive accounts', async () => {
    await seedDrep('drep_rn_norecap', { recap: false });
    await seedDrep('drep_rn_lastyear', { year: RECAP_YEAR - 1 });
    await seedDrep('drep_rn_b');
    const noRecap = await seedUser('drep_rn_norecap');
    const lastYear = await seedUser('drep_rn_lastyear');
    const unlinked = await seedUser(null);
    const notDrep = await seedUser('drep_rn_b', { isDrep: false });
    const disabled = await seedUser('drep_rn_b', { status: 'disabled' });

    await notifyRecapsReady(db(), AFTER);
    for (const id of [noRecap, lastYear, unlinked, notDrep, disabled]) {
      expect(await recapRows(id)).toHaveLength(0);
    }
  });

  it('is counted and led under the drep_stats pref', async () => {
    await seedDrep('drep_rn_push');
    const user = await seedUser('drep_rn_push');
    await addChannel(db(), { userId: user, channel: 'webpush', target: 't', endpoint: 'https://push.example/rn' });
    const [channel] = await listChannels(db(), user);
    const prefs = await getPrefs(db(), user, 'webpush');
    const row = { ...channel, delivered_until: 0 };
    await notifyRecapsReady(db(), AFTER);

    const counts = await getPendingCounts(db(), row, prefs, Number.MAX_SAFE_INTEGER);
    expect(counts.recapReady).toBe(1);
    expect(counts.total).toBe(1);
    expect(await resolvePendingLead(db(), row, prefs, Number.MAX_SAFE_INTEGER)).toEqual({
      title: `Your ${RECAP_YEAR} recap is ready`,
      body: 'See your year in Cardano governance and share it',
      href: `/recap/${RECAP_YEAR}/drep_rn_push/`,
    });

    const off = { ...prefs, drep_stats: false };
    expect((await getPendingCounts(db(), row, off, Number.MAX_SAFE_INTEGER)).total).toBe(0);
    expect(await resolvePendingLead(db(), row, off, Number.MAX_SAFE_INTEGER)).toBeNull();
  });
});

describe('parseRecapReadyPayload', () => {
  it('rejects malformed payloads', () => {
    expect(parseRecapReadyPayload(null)).toBeNull();
    expect(parseRecapReadyPayload('not json')).toBeNull();
    expect(parseRecapReadyPayload(JSON.stringify({ year: '2026', drepId: 'd' }))).toBeNull();
    expect(parseRecapReadyPayload(JSON.stringify({ year: 2026, drepId: '' }))).toBeNull();
  });
});
