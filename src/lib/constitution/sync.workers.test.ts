// Workers-runtime tests for the constitution sync against the real D1 schema,
// with Koios and the IPFS gateways replaced by an injected fetch.
import { describe, it, expect, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { backoffSec, MAX_ATTEMPTS, readEnactedConstitutions, syncConstitutions } from './sync.js';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';

const TEXT_V2 = '**SAMPLE CONSTITUTION**\n=======================\n\n**PREAMBLE**\n------------\n\nVersion two.\n';
const TEXT_V1 = '# SAMPLE CONSTITUTION\n\n## PREAMBLE\n\nVersion one.\n';
const hashOf = (s: string) => bytesToHex(blake2b256(new TextEncoder().encode(s)));

const V1_ID = 'gov_action133jnaewfsq8x6v08ndd87l2yqryp63r30t2dkceacxx5cply5n7sqzlcyqf';
const V2_ID = 'gov_action1jxne7hynfd7frcczwumd2eggps4kvy0msjztz9t0mutpy870ksgqqp6vp3p';

function row(id: string, epoch: number, cid: string, hash: string) {
  return {
    proposal_id: id,
    enacted_epoch: epoch,
    proposal_description: {
      tag: 'NewConstitution',
      contents: [null, { anchor: { url: `ipfs://${cid}`, dataHash: hash }, script: 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64' }],
    },
  };
}

/** A fetch that answers Koios with `rows` and each gateway CID with its body. */
function fakeFetch(rows: unknown[], bodies: Record<string, string | number>) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/proposal_list')) return new Response(JSON.stringify(rows), { headers: { 'content-type': 'application/json' } });
    const cid = Object.keys(bodies).find((c) => url.includes(c));
    const body = cid ? bodies[cid] : 404;
    if (typeof body === 'number') return new Response('nope', { status: body, headers: { 'content-type': 'text/plain' } });
    return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }) as typeof fetch;
  return { impl, calls };
}

async function versions() {
  return (
    await env.DB.prepare('SELECT action_id, enacted_epoch, body, attempts, last_status, next_attempt_at FROM constitution_versions ORDER BY enacted_epoch').all<{
      action_id: string;
      enacted_epoch: number;
      body: string | null;
      attempts: number;
      last_status: string | null;
      next_attempt_at: number;
    }>()
  ).results;
}

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM constitution_versions').run();
});

describe('readEnactedConstitutions', () => {
  it('reads the anchor and script of a NewConstitution row', () => {
    expect(readEnactedConstitutions([row(V2_ID, 609, 'bafkv2', 'AB'.repeat(32))])).toEqual([
      { actionId: V2_ID, enactedEpoch: 609, anchorUrl: 'ipfs://bafkv2', anchorHash: 'ab'.repeat(32), scriptHash: 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64' },
    ]);
  });

  it('skips rows that do not have the exact shape', () => {
    const bad = [
      { ...row(V2_ID, 609, 'c', 'ab'.repeat(32)), proposal_id: 'not-an-action' },
      { ...row(V2_ID, 609, 'c', 'ab'.repeat(32)), enacted_epoch: null },
      row(V2_ID, 609, 'c', 'short'),
      { ...row(V2_ID, 609, 'c', 'ab'.repeat(32)), proposal_description: { tag: 'InfoAction', contents: [] } },
      null,
      'x',
    ];
    expect(readEnactedConstitutions(bad)).toEqual([]);
    expect(readEnactedConstitutions({ not: 'an array' })).toEqual([]);
  });
});

describe('backoffSec', () => {
  it('doubles from an hour and stops at a week', () => {
    expect(backoffSec(1)).toBe(3600);
    expect(backoffSec(2)).toBe(7200);
    expect(backoffSec(30)).toBe(7 * 24 * 3600);
  });
});

describe('syncConstitutions', () => {
  it('stores both versions once their text matches the anchor hash', async () => {
    const { impl } = fakeFetch([row(V1_ID, 542, 'bafkv1', hashOf(TEXT_V1)), row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))], { bafkv1: TEXT_V1, bafkv2: TEXT_V2 });
    const r = await syncConstitutions(env.DB, { fetchImpl: impl, anchor: { fetchImpl: impl }, now: 1000 });

    expect(r).toEqual({ listed: 2, fetched: 2, failed: 0 });
    const rows = await versions();
    expect(rows.map((v) => [v.action_id, v.enacted_epoch, v.body])).toEqual([
      [V1_ID, 542, TEXT_V1],
      [V2_ID, 609, TEXT_V2],
    ]);
  });

  it('never stores a body whose bytes do not match, and backs off', async () => {
    const { impl } = fakeFetch([row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))], { bafkv2: `${TEXT_V2} tampered` });
    const r = await syncConstitutions(env.DB, { fetchImpl: impl, anchor: { fetchImpl: impl }, now: 1000 });

    expect(r.failed).toBe(1);
    const [v] = await versions();
    expect(v.body).toBeNull();
    expect(v.last_status).toBe('hash-mismatch');
    expect(v.attempts).toBe(1);
    expect(v.next_attempt_at).toBe(1000 + 3600);
  });

  it('does not refetch during the backoff, and does once it has passed', async () => {
    const rows = [row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))];
    const down = fakeFetch(rows, { bafkv2: 503 });
    await syncConstitutions(env.DB, { fetchImpl: down.impl, anchor: { fetchImpl: down.impl }, now: 1000 });

    const early = fakeFetch(rows, { bafkv2: TEXT_V2 });
    await syncConstitutions(env.DB, { fetchImpl: early.impl, anchor: { fetchImpl: early.impl }, now: 2000 });
    expect(early.calls.filter((c) => c.includes('bafkv2'))).toEqual([]);

    const later = fakeFetch(rows, { bafkv2: TEXT_V2 });
    const r = await syncConstitutions(env.DB, { fetchImpl: later.impl, anchor: { fetchImpl: later.impl }, now: 1000 + 3600 });
    expect(r.fetched).toBe(1);
    expect((await versions())[0].body).toBe(TEXT_V2);
  });

  it('fetches nothing once every version has its text', async () => {
    const rows = [row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))];
    const first = fakeFetch(rows, { bafkv2: TEXT_V2 });
    await syncConstitutions(env.DB, { fetchImpl: first.impl, anchor: { fetchImpl: first.impl }, now: 1000 });

    const second = fakeFetch(rows, { bafkv2: TEXT_V2 });
    const r = await syncConstitutions(env.DB, { fetchImpl: second.impl, anchor: { fetchImpl: second.impl }, now: 5000 });
    expect(r.fetched).toBe(0);
    expect(second.calls).toHaveLength(1);
  });

  it('drops the stored text when the anchor of a version changes', async () => {
    const first = fakeFetch([row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))], { bafkv2: TEXT_V2 });
    await syncConstitutions(env.DB, { fetchImpl: first.impl, anchor: { fetchImpl: first.impl }, now: 1000 });

    const changed = fakeFetch([row(V2_ID, 609, 'bafkother', hashOf(TEXT_V1))], { bafkother: 503 });
    await syncConstitutions(env.DB, { fetchImpl: changed.impl, anchor: { fetchImpl: changed.impl }, now: 2000 });
    expect((await versions())[0].body).toBeNull();
  });

  it('stops trying a dead anchor after the attempt cap', async () => {
    const rows = [row(V2_ID, 609, 'bafkv2', hashOf(TEXT_V2))];
    const first = fakeFetch(rows, { bafkv2: 404 });
    await syncConstitutions(env.DB, { fetchImpl: first.impl, anchor: { fetchImpl: first.impl }, now: 1000 });
    await env.DB.prepare('UPDATE constitution_versions SET attempts = ?, next_attempt_at = 0').bind(MAX_ATTEMPTS).run();

    const later = fakeFetch(rows, { bafkv2: TEXT_V2 });
    const r = await syncConstitutions(env.DB, { fetchImpl: later.impl, anchor: { fetchImpl: later.impl }, now: 10_000_000 });
    expect(r.fetched + r.failed).toBe(0);
    expect(later.calls.filter((c) => c.includes('bafkv2'))).toEqual([]);
  });

  it('throws when Koios fails, so the phase reports it', async () => {
    const impl = (async () => new Response('down', { status: 502 })) as typeof fetch;
    await expect(syncConstitutions(env.DB, { fetchImpl: impl, now: 1000 })).rejects.toThrow(/502/);
  });
});
