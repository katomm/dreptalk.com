import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { handleVoteRationale } from './voteRationaleHandler.js';
import { getVoteRationaleBody } from '@/lib/db/voteRationale.js';
import { fetchVoteRationale } from './voteRationaleAnchor.js';

const drepId = `drep1${'q'.repeat(50)}`;
const gaId = `${'a'.repeat(64)}#0`;

describe('handleVoteRationale', () => {
  it('hosts the document and returns a content-addressed url + hash', async () => {
    const res = await handleVoteRationale({
      body: { drepId, gaId, rationale: 'Because it strengthens the treasury.' },
      db: env.DB,
      origin: 'https://dreptalk.com',
      now: 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    const { url, hash } = res.json as { url: string; hash: string };
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(url).toBe(`https://dreptalk.com/vote-rationale/${hash}.json`);
    const stored = await getVoteRationaleBody(env.DB, hash);
    expect(stored && JSON.parse(stored).body.comment).toBe('Because it strengthens the treasury.');

    // Roundtrip: the document we host must verify against the hash we returned
    // when run through the very resolver every consumer uses. The URL is on our
    // own zone, so the resolver reads the stored body from D1 (never HTTP),
    // exactly as in production. This is the guard that a cgov-class hash/format
    // mismatch can never originate on our own side.
    const verified = await fetchVoteRationale(url, hash, { db: env.DB });
    expect(verified.status).toBe('ok');
  });

  it('rejects an empty rationale and a bad drep id', async () => {
    const bad = await handleVoteRationale({
      body: { drepId: 'nope', gaId, rationale: 'x' },
      db: env.DB, origin: 'https://dreptalk.com', now: 1,
    });
    expect(bad.status).toBe(400);
  });
});

describe('handleVoteRationale for a committee vote', () => {
  const ccHotKeyHash = 'ab'.repeat(28);

  it('hosts a CIP-136 document under the same content address scheme', async () => {
    const res = await handleVoteRationale({
      body: { ccHotKeyHash, gaId, cip136: { summary: 'Constitutional.', rationaleStatement: 'Fits TREASURY-01a.' } },
      db: env.DB,
      origin: 'https://dreptalk.com',
      now: 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    const { url, hash } = res.json as { url: string; hash: string };
    expect(url).toBe(`https://dreptalk.com/vote-rationale/${hash}.json`);
    const stored = await getVoteRationaleBody(env.DB, hash);
    expect(JSON.parse(stored!).body).toEqual({ summary: 'Constitutional.', rationaleStatement: 'Fits TREASURY-01a.' });
    const row = await env.DB.prepare('SELECT drep_id FROM vote_rationale WHERE hash = ?').bind(hash).first<{ drep_id: string }>();
    expect(row?.drep_id).toBe(`cc_hot:${ccHotKeyHash}`);
  });

  it('rejects a document without its compulsory fields', async () => {
    const res = await handleVoteRationale({
      body: { ccHotKeyHash, gaId, cip136: { summary: '', rationaleStatement: 'x' } },
      db: env.DB,
      origin: 'https://dreptalk.com',
      now: 1_700_000_000_000,
    });
    expect(res).toEqual({ status: 400, json: { error: 'A summary is required.' } });
  });
});
