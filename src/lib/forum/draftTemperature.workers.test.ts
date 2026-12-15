// Workers-runtime tests for the draft temperature check against the real D1
// schema and the rate limiter binding.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { handleDraftTemperature, loadTemperatureTally, temperatureIdentities } from './draftTemperature.js';

const NOW = 1_800_000_000_000;
let ip = 0;

async function user(id: string, cols: { drep?: string; pool?: string; cc?: string } = {}) {
  await env.DB.prepare(
    `INSERT OR REPLACE INTO users (id, drep_id, pool_id, cc_cred, is_drep, is_spo, is_cc, role, status, created_at, last_verified_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'member', 'active', 0, 0)`,
  )
    .bind(id, cols.drep ?? null, cols.pool ?? null, cols.cc ?? null, cols.drep ? 1 : 0, cols.pool ? 1 : 0, cols.cc ? 1 : 0)
    .run();
}

async function topic(id: string, opts: { category?: string; locked?: boolean; author?: string } = {}) {
  await env.DB.prepare(
    `INSERT OR REPLACE INTO topics (id, category_slug, author_id, title, slug, locked, last_post_at, created_at)
     VALUES (?, ?, ?, 'Draft', ?, ?, 0, 0)`,
  )
    .bind(id, opts.category ?? 'proposal-drafts', opts.author ?? 'author', `slug-${id}`, opts.locked ? 1 : 0)
    .run();
}

async function drep(id: string, power: string) {
  await env.DB.prepare(
    `INSERT OR REPLACE INTO dreps (drep_id, status, active, voting_power, last_synced_at, created_at) VALUES (?, 'registered', 1, ?, 0, 0)`,
  )
    .bind(id, power)
    .run();
}

const answer = (u: { id: string; roles: string[] } | null, topicId: string, stance: unknown) =>
  handleDraftTemperature({ user: u, topicId, body: { stance }, db: env.DB, rateLimiter: env.RATE_LIMITER, now: NOW, clientIp: `t-${++ip}` });

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM draft_temperature').run();
});

describe('temperatureIdentities', () => {
  it('returns each verified role with its stored id, and nothing for a bare member', async () => {
    await user('multi', { drep: 'drep1multi', pool: 'pool1multi' });
    expect(await temperatureIdentities(env.DB, { id: 'multi', roles: ['drep', 'spo'] })).toEqual([
      { role: 'drep', voterId: 'drep1multi' },
      { role: 'spo', voterId: 'pool1multi' },
    ]);
    // A role in the session without its id answers as nothing.
    expect(await temperatureIdentities(env.DB, { id: 'multi', roles: ['cc'] })).toEqual([]);
    expect(await temperatureIdentities(env.DB, { id: 'multi', roles: ['member'] })).toEqual([]);
  });
});

describe('handleDraftTemperature', () => {
  it('records, changes and withdraws a DRep answer, and returns the weighted tally', async () => {
    await topic('t1');
    await user('d1', { drep: 'drep1one' });
    await drep('drep1one', '30000000');
    const u = { id: 'd1', roles: ['drep'] };

    const first = await answer(u, 't1', 'support');
    expect(first.status).toBe(200);
    expect((first.json as { tally: { drepPower: Record<string, number> } }).tally.drepPower.support).toBe(30_000_000);

    const changed = await answer(u, 't1', 'oppose');
    expect((changed.json as { tally: { drepCount: Record<string, number> } }).tally.drepCount).toEqual({ support: 0, neutral: 0, oppose: 1 });

    const withdrawn = await answer(u, 't1', null);
    expect((withdrawn.json as { tally: { total: number } }).tally.total).toBe(0);
  });

  it('answers in every role of the account with one stance', async () => {
    await topic('t2');
    await user('m1', { drep: 'drep1m', pool: 'pool1m' });
    await answer({ id: 'm1', roles: ['drep', 'spo'] }, 't2', 'neutral');
    const t = await loadTemperatureTally(env.DB, 't2');
    expect(t.drepCount.neutral).toBe(1);
    expect(t.spoCount.neutral).toBe(1);
  });

  it('refuses the draft author, members without a governance role, closed drafts and other categories', async () => {
    await topic('own', { author: 'd2' });
    await topic('closed', { locked: true });
    await topic('general', { category: 'general' });
    await topic('open4');
    await user('d2', { drep: 'drep1two' });
    await user('plain');
    expect((await answer({ id: 'd2', roles: ['drep'] }, 'own', 'support')).status).toBe(403);
    expect((await answer({ id: 'plain', roles: ['member'] }, 'open4', 'support')).json).toMatchObject({ error: 'no governance role' });
    expect((await answer({ id: 'd2', roles: ['drep'] }, 'closed', 'support')).status).toBe(409);
    expect((await answer({ id: 'd2', roles: ['drep'] }, 'general', 'support')).status).toBe(404);
    expect((await answer(null, 't1', 'support')).status).toBe(401);
  });

  it('weights only active DReps, like the active stake denominator', async () => {
    await topic('t5');
    await user('act', { drep: 'drep1act' });
    await user('ina', { drep: 'drep1ina' });
    await drep('drep1act', '10000000');
    await env.DB.prepare(
      `INSERT OR REPLACE INTO dreps (drep_id, status, active, voting_power, last_synced_at, created_at) VALUES ('drep1ina', 'registered', 0, '90000000', 0, 0)`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO draft_temperature (topic_id, voter_role, voter_id, user_id, stance, created_at, updated_at) VALUES ('t5', 'drep', 'drep1act', 'act', 'support', 0, 0), ('t5', 'drep', 'drep1ina', 'ina', 'oppose', 0, 0)`,
    ).run();
    const t = await loadTemperatureTally(env.DB, 't5');
    expect(t.drepPower).toEqual({ support: 10_000_000, neutral: 0, oppose: 0 });
    expect(t.drepCount.oppose).toBe(1);
    // The same read carries what the card lists next to each answer.
    expect(t.drepInfo.get('drep1act')).toMatchObject({ active: true });
    expect(t.drepInfo.get('drep1ina')).toMatchObject({ active: false });
    expect(t.respondedSharePct).not.toBeNull();
    expect(t.respondedSharePct!).toBeLessThanOrEqual(100);
  });

  it('stops a DRep whose registration ended since login', async () => {
    await topic('t6');
    await user('gone', { drep: 'drep1gone' });
    await env.DB.prepare(
      `INSERT OR REPLACE INTO dreps (drep_id, status, active, voting_power, last_synced_at, created_at) VALUES ('drep1gone', 'retired', 0, '0', 0, 0)`,
    ).run();
    expect((await answer({ id: 'gone', roles: ['drep'] }, 't6', 'support')).json).toMatchObject({ error: 'drep inactive' });
  });

  it('treats another account of the author identity as the author', async () => {
    await user('authorstake');
    await env.DB.prepare(`UPDATE users SET drep_id = 'drep1same' WHERE id = 'authorstake'`).run();
    await topic('t7', { author: 'authorstake' });
    await user('authordrep', { drep: 'drep1same' });
    expect((await answer({ id: 'authordrep', roles: ['drep'] }, 't7', 'support')).json).toMatchObject({ error: 'own draft' });
  });

  it('refuses a deleted draft', async () => {
    await topic('t8');
    await env.DB.prepare(`UPDATE topics SET deleted = 1 WHERE id = 't8'`).run();
    await user('d8', { drep: 'drep1eight' });
    expect((await answer({ id: 'd8', roles: ['drep'] }, 't8', 'support')).status).toBe(404);
  });

  it('rejects an unknown stance', async () => {
    await topic('t3');
    await user('d3', { drep: 'drep1three' });
    expect((await answer({ id: 'd3', roles: ['drep'] }, 't3', 'maybe')).status).toBe(400);
    expect((await answer({ id: 'd3', roles: ['drep'] }, 't3', undefined)).status).toBe(400);
  });
});
