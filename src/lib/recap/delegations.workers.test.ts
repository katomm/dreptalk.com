/// <reference types="@cloudflare/workers-types" />
// Delegations started from a recap page: intake (recordRecapDelegation and
// POST /api/recap/delegation) and the cron confirmation against chain certs.
import { beforeEach, describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import type { TxInfoCertsRow } from '../koios/client.js';
import { confirmRecapDelegations, isRecapDelegationTarget, recordRecapDelegation, reportedSubmitTime } from './delegations.js';
import { RECAP_YEAR } from './year.js';
import { POST } from '../../pages/api/recap/delegation.js';
import { drepPhases } from '../sync/phases/dreps.js';

const HOUR_MS = 3_600_000;
const NOW = Date.UTC(2026, 11, 20, 12);
const DREP = 'drep1y2200we9c904un36tzaearntzzl63snffuul9qsk0te4utqfkke0w';
const OTHER = 'drep1yftc8zs7gjcj4a9nxzplz4wg6cwweya0kxp8adnw59vsyrqvrysud';
const hash = (n: number) => n.toString(16).padStart(64, '0');

function certRow(txHash: string, drepId: string, txTimestampMs: number | null): TxInfoCertsRow {
  return {
    tx_hash: txHash,
    tx_timestamp: txTimestampMs === null ? null : Math.floor(txTimestampMs / 1000),
    certificates: [{ type: 'vote_delegation', info: { stake_address: 'stake1uxa', drep_id: drepId } }],
  };
}

function fakeKoios(rows: TxInfoCertsRow[]) {
  const calls: string[][] = [];
  return {
    calls,
    async txInfoCertsBatch(h: string[]) {
      calls.push(h);
      return rows.filter((r) => h.includes(r.tx_hash));
    },
  };
}

async function row(txHash: string) {
  return env.DB.prepare('SELECT * FROM recap_delegations WHERE tx_hash = ?')
    .bind(txHash)
    .first<{ drep_id: string; year: number; network: string; submitted_at: number; confirmed_at: number | null }>();
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM recap_delegations'),
    env.DB.prepare('DELETE FROM drep_recap'),
    env.DB.prepare('DELETE FROM dreps WHERE drep_id IN (?, ?)').bind(DREP, OTHER),
  ]);
});

describe('recordRecapDelegation', () => {
  it('a repeated tx hash is recorded once', async () => {
    const first = await recordRecapDelegation(env.DB, { txHash: hash(1), drepId: DREP, network: 'mainnet', now: NOW });
    const again = await recordRecapDelegation(env.DB, { txHash: hash(1), drepId: OTHER, network: 'mainnet', now: NOW + 1000 });
    expect(first).toBe('recorded');
    expect(again).toBe('duplicate');
    expect(await row(hash(1))).toMatchObject({ drep_id: DREP, year: RECAP_YEAR, network: 'mainnet', submitted_at: NOW, confirmed_at: null });
  });
});

describe('confirmRecapDelegations', () => {
  it('a tx with a matching vote_delegation cert is confirmed', async () => {
    await recordRecapDelegation(env.DB, { txHash: hash(2), drepId: DREP, network: 'mainnet', now: NOW });
    const koios = fakeKoios([certRow(hash(2), DREP, NOW + 5 * 60_000)]);
    const r = await confirmRecapDelegations(env.DB, koios, NOW + HOUR_MS);
    expect(r).toEqual({ confirmed: 1, rejected: 0, expired: 0 });
    expect((await row(hash(2)))?.confirmed_at).toBe(NOW + HOUR_MS);
    // A confirmed row is never looked up again.
    await confirmRecapDelegations(env.DB, koios, NOW + 2 * HOUR_MS);
    expect(koios.calls).toHaveLength(1);
  });

  it('a tx whose cert targets another DRep is dropped once Koios returns it', async () => {
    await recordRecapDelegation(env.DB, { txHash: hash(3), drepId: DREP, network: 'mainnet', now: NOW });
    const koios = fakeKoios([certRow(hash(3), OTHER, NOW + 60_000)]);
    expect(await confirmRecapDelegations(env.DB, koios, NOW + HOUR_MS)).toEqual({ confirmed: 0, rejected: 1, expired: 0 });
    expect(await row(hash(3))).toBeNull();
  });

  it('a matching tx from long before submitted_at is not confirmed and is dropped', async () => {
    await recordRecapDelegation(env.DB, { txHash: hash(4), drepId: DREP, network: 'mainnet', now: NOW });
    const koios = fakeKoios([certRow(hash(4), DREP, NOW - 30 * 24 * HOUR_MS)]);
    expect(await confirmRecapDelegations(env.DB, koios, NOW + HOUR_MS)).toEqual({ confirmed: 0, rejected: 1, expired: 0 });
    expect(await row(hash(4))).toBeNull();
  });

  it('keeps a tx pending while Koios has no timestamp or no row, and expires it after 48 hours', async () => {
    await recordRecapDelegation(env.DB, { txHash: hash(5), drepId: DREP, network: 'mainnet', now: NOW });
    await recordRecapDelegation(env.DB, { txHash: hash(6), drepId: DREP, network: 'mainnet', now: NOW });
    const koios = fakeKoios([certRow(hash(5), DREP, null)]);
    expect(await confirmRecapDelegations(env.DB, koios, NOW + HOUR_MS)).toEqual({ confirmed: 0, rejected: 0, expired: 0 });
    expect(await row(hash(5))).toMatchObject({ confirmed_at: null });
    expect(await row(hash(6))).toMatchObject({ confirmed_at: null });
    expect(await confirmRecapDelegations(env.DB, koios, NOW + 47 * HOUR_MS)).toEqual({ confirmed: 0, rejected: 0, expired: 0 });
    expect(await confirmRecapDelegations(env.DB, koios, NOW + 49 * HOUR_MS)).toEqual({ confirmed: 0, rejected: 0, expired: 2 });
    expect(await row(hash(5))).toBeNull();
    expect(await row(hash(6))).toBeNull();
  });

  it('skips Koios when nothing is pending', async () => {
    const koios = fakeKoios([]);
    expect(await confirmRecapDelegations(env.DB, koios, NOW)).toEqual({ confirmed: 0, rejected: 0, expired: 0 });
    expect(koios.calls).toHaveLength(0);
  });

  it('confirms at most 100 rows per run, oldest first', async () => {
    const rows: TxInfoCertsRow[] = [];
    for (let i = 0; i < 105; i++) {
      // Insert newest first so the order of insertion cannot pass for the order of age.
      const submitted = NOW - i * 60_000;
      await recordRecapDelegation(env.DB, { txHash: hash(1000 + i), drepId: DREP, network: 'mainnet', now: submitted });
      rows.push(certRow(hash(1000 + i), DREP, submitted));
    }
    const koios = fakeKoios(rows);
    expect(await confirmRecapDelegations(env.DB, koios, NOW + HOUR_MS)).toEqual({ confirmed: 100, rejected: 0, expired: 0 });
    expect(koios.calls[0]).toHaveLength(100);
    // The five newest stay pending for the next run.
    const pending = await env.DB.prepare('SELECT tx_hash FROM recap_delegations WHERE confirmed_at IS NULL ORDER BY tx_hash').all<{ tx_hash: string }>();
    expect(pending.results.map((r) => r.tx_hash)).toEqual([0, 1, 2, 3, 4].map((i) => hash(1000 + i)));
    expect(await confirmRecapDelegations(env.DB, koios, NOW + 2 * HOUR_MS)).toEqual({ confirmed: 5, rejected: 0, expired: 0 });
  });

  it('rotates rows Koios does not know yet, so they cannot block a real report', async () => {
    // 100 forged hashes, all older than the one real report.
    for (let i = 0; i < 100; i++) {
      await recordRecapDelegation(env.DB, { txHash: hash(2000 + i), drepId: DREP, network: 'mainnet', now: NOW - HOUR_MS + i });
    }
    await recordRecapDelegation(env.DB, { txHash: hash(3000), drepId: DREP, network: 'mainnet', now: NOW });
    const koios = fakeKoios([certRow(hash(3000), DREP, NOW)]);
    expect(await confirmRecapDelegations(env.DB, koios, NOW + 60_000)).toEqual({ confirmed: 0, rejected: 0, expired: 0 });
    expect(koios.calls[0]).not.toContain(hash(3000));
    expect((await env.DB.prepare('SELECT last_checked_at FROM recap_delegations WHERE tx_hash = ?').bind(hash(2000)).first<{ last_checked_at: number }>())?.last_checked_at).toBe(NOW + 60_000);
    // The unchecked real report goes first on the next run.
    expect(await confirmRecapDelegations(env.DB, koios, NOW + 120_000)).toEqual({ confirmed: 1, rejected: 0, expired: 0 });
    expect(koios.calls[1][0]).toBe(hash(3000));
  });

  it('runs as the last DRep phase, right after drep-recap', () => {
    const names = drepPhases.map((d) => d.name);
    expect(names.at(-1)).toBe('recap-delegation-confirm');
    expect(names.at(-2)).toBe('drep-recap');
  });
});

describe('POST /api/recap/delegation', () => {
  async function seedRecapDrep(drepId: string, status = 'registered', doNotList = 0) {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO dreps (drep_id, status, active, name, do_not_list, last_synced_at, created_at) VALUES (?, ?, 1, 'Recap DRep', ?, 0, 0)`,
      ).bind(drepId, status, doNotList),
      env.DB.prepare('INSERT INTO drep_recap (year, drep_id, payload) VALUES (?, ?, ?)').bind(RECAP_YEAR, drepId, '{}'),
    ]);
  }

  function post(body: unknown, ip: string, origin = 'https://dreptalk.com') {
    const request = new Request('https://dreptalk.com/api/recap/delegation', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return POST({ request, locals: {} as App.Locals } as Parameters<typeof POST>[0]);
  }

  it('the endpoint answers 403 cross-origin, 400 on a bad hash or unknown DRep, 429 over the IP limit', async () => {
    await seedRecapDrep(DREP);
    await env.DB.prepare(
      `INSERT INTO dreps (drep_id, status, active, name, last_synced_at, created_at) VALUES (?, 'registered', 1, 'No recap', 0, 0)`,
    ).bind(OTHER).run();

    expect((await post({ txHash: hash(7), drepId: DREP }, '10.0.0.1', 'https://evil.example')).status).toBe(403);
    expect((await post({ txHash: 'ABC', drepId: DREP }, '10.0.0.2')).status).toBe(400);
    expect((await post({ txHash: 'AB'.repeat(32), drepId: DREP }, '10.0.0.2')).status).toBe(400);
    expect((await post('not json', '10.0.0.2')).status).toBe(400);
    expect((await post({ txHash: hash(7), drepId: OTHER }, '10.0.0.2')).status).toBe(400);
    expect((await post({ txHash: hash(7), drepId: 'drep1unknown' }, '10.0.0.2')).status).toBe(400);
    expect(await row(hash(7))).toBeNull();

    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      const res = await post({ txHash: hash(8), drepId: DREP }, '10.0.0.3');
      statuses.push(res.status);
      await res.text();
    }
    expect(statuses).toEqual([...Array(20).fill(200), 429]);
  });

  it('rejects a DRep with a recap row that is no longer registered', async () => {
    await seedRecapDrep(DREP, 'retired');
    expect((await post({ txHash: hash(9), drepId: DREP }, '10.0.0.4')).status).toBe(400);
  });

  it('rejects a DRep with a recap row that is flagged do not list', async () => {
    await seedRecapDrep(DREP, 'registered', 1);
    expect((await post({ txHash: hash(11), drepId: DREP }, '10.0.0.6')).status).toBe(400);
    expect(await row(hash(11))).toBeNull();
  });

  it('never treats a special DRep as a target, recap row or not', async () => {
    await env.DB.prepare('DELETE FROM dreps WHERE drep_id = ?').bind('drep_always_abstain').run();
    await seedRecapDrep('drep_always_abstain');
    expect(await isRecapDelegationTarget(env.DB, 'drep_always_abstain')).toBe(false);
    await env.DB.prepare('DELETE FROM dreps WHERE drep_id = ?').bind('drep_always_abstain').run();
  });

  it('keeps the original submit time of a retry from the last 48 hours, else uses now', async () => {
    await seedRecapDrep(DREP);
    const before = Date.now();
    const original = before - 5 * HOUR_MS;
    expect((await post({ txHash: hash(12), drepId: DREP, submittedAt: original }, '10.0.0.7')).status).toBe(200);
    expect((await row(hash(12)))?.submitted_at).toBe(original);
    expect((await post({ txHash: hash(13), drepId: DREP, submittedAt: before + HOUR_MS }, '10.0.0.7')).status).toBe(200);
    expect((await row(hash(13)))?.submitted_at).toBeGreaterThanOrEqual(before);
    expect((await row(hash(13)))?.submitted_at).toBeLessThan(before + HOUR_MS);
    expect((await post({ txHash: hash(14), drepId: DREP, submittedAt: before - 49 * HOUR_MS }, '10.0.0.7')).status).toBe(200);
    expect((await row(hash(14)))?.submitted_at).toBeGreaterThanOrEqual(before);
  });

  it('reportedSubmitTime accepts only a finite time inside the last 48 hours', () => {
    expect(reportedSubmitTime(NOW - HOUR_MS, NOW)).toBe(NOW - HOUR_MS);
    expect(reportedSubmitTime(NOW - 48 * HOUR_MS, NOW)).toBe(NOW - 48 * HOUR_MS);
    expect(reportedSubmitTime(NOW - 48 * HOUR_MS - 1, NOW)).toBe(NOW);
    expect(reportedSubmitTime(NOW + 1, NOW)).toBe(NOW);
    expect(reportedSubmitTime('1', NOW)).toBe(NOW);
    expect(reportedSubmitTime(Number.NaN, NOW)).toBe(NOW);
    expect(reportedSubmitTime(undefined, NOW)).toBe(NOW);
  });

  it('records a valid report once and answers ok on a repeat', async () => {
    await seedRecapDrep(DREP);
    const first = await post({ txHash: hash(10), drepId: DREP }, '10.0.0.5');
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect((await post({ txHash: hash(10), drepId: DREP }, '10.0.0.5')).status).toBe(200);
    const stored = await env.DB.prepare('SELECT COUNT(*) AS n FROM recap_delegations WHERE tx_hash = ?').bind(hash(10)).first<{ n: number }>();
    expect(stored?.n).toBe(1);
    expect((await row(hash(10)))?.drep_id).toBe(DREP);
  });
});
