import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { syncCommitteeVoteMeta } from './committeeMetaSync.js';
import { getAllCcMemberNames } from '../db/ccMemberName.js';
import { putVoteRationale } from '../db/voteRationale.js';

const db = () => env.DB;
const hashHex = (s: string) => bytesToHex(blake2b256(new TextEncoder().encode(s)));

async function seedCcVote(gaId: string, voterId: string, hex: string | null, url: string | null, hash: string | null, blockTime: number | null) {
  await db().prepare(`INSERT OR IGNORE INTO governance_actions (id, type, anchor_status, status, created_at, last_synced_at) VALUES (?, 'InfoAction','ok','open',0,0)`).bind(gaId).run();
  await db().prepare(
    `INSERT INTO drep_votes (ga_id, voter_role, voter_id, voter_hex, vote, meta_url, meta_hash, block_time, synced_at)
     VALUES (?, 'ConstitutionalCommittee', ?, ?, 'Yes', ?, ?, ?, 0)`,
  ).bind(gaId, voterId, hex, url, hash, blockTime).run();
}

describe('syncCommitteeVoteMeta', () => {
  it('stores the CC rationale and the author name from one fetch', async () => {
    const doc = JSON.stringify({ authors: [{ name: 'Eastern Cardano Council' }], body: { comment: 'We support this.' } });
    await seedCcVote('gaCC', 'ccVoter1', 'HOTCC1', 'https://example.com/r.json', hashHex(doc), 1234);
    const r = await syncCommitteeVoteMeta({ db: db(), now: 999, fetchImpl: async () => new Response(doc, { headers: { 'content-type': 'application/json' } }) });
    expect(r.named).toBe(1);
    expect(await getAllCcMemberNames(db())).toEqual([{ hotKeyHex: 'hotcc1', name: 'Eastern Cardano Council', sourceBlockTime: 1234 }]);
    const rat = await db().prepare(`SELECT body_html, status FROM action_rationale WHERE ga_id='gaCC' AND voter_id='ccVoter1'`).first<{ body_html: string; status: string }>();
    expect(rat?.status).toBe('ok');
    expect(rat?.body_html).toContain('We support this');
  });

  it('stores the internal vote the document states', async () => {
    const doc = JSON.stringify({
      authors: [{ name: 'Split Council' }],
      body: { summary: 'No.', internalVote: { constitutional: 0, unconstitutional: 4, abstain: 2, didNotVote: 1 } },
    });
    await seedCcVote('gaIV', 'ccVoterIV', 'hotiv', 'https://example.com/iv.json', hashHex(doc), 77);
    await syncCommitteeVoteMeta({ db: db(), now: 999, fetchImpl: async () => new Response(doc) });
    const rat = await db().prepare(`SELECT internal_vote FROM action_rationale WHERE ga_id='gaIV' AND voter_id='ccVoterIV'`).first<{ internal_vote: string | null }>();
    expect(JSON.parse(rat?.internal_vote ?? 'null')).toEqual({ constitutional: 0, unconstitutional: 4, abstain: 2, didNotVote: 1 });
  });

  it('stores the rationale but no name when block_time is null', async () => {
    const doc = JSON.stringify({ authors: [{ name: 'No Time Org' }], body: { comment: 'ok' } });
    await seedCcVote('gaNT', 'ccVoterNT', 'hotnt', 'https://example.com/nt.json', hashHex(doc), null);
    const r = await syncCommitteeVoteMeta({ db: db(), now: 999, fetchImpl: async () => new Response(doc) });
    expect(r.named).toBe(0);
    expect(await getAllCcMemberNames(db())).toEqual([]);
    const rat = await db().prepare(`SELECT status FROM action_rationale WHERE ga_id='gaNT' AND voter_id='ccVoterNT'`).first<{ status: string }>();
    expect(rat?.status).toBe('ok');
  });

  it('marks a valid but name-less document done (empty) and does not re-queue it', async () => {
    const doc = JSON.stringify({ body: { comment: 'no authors here' } });
    await seedCcVote('gaNN', 'ccVoterNN', 'hotnn', 'https://example.com/nn.json', hashHex(doc), 50);
    let calls = 0;
    const fetchImpl = (async () => { calls++; return new Response(doc); }) as unknown as typeof fetch;
    await syncCommitteeVoteMeta({ db: db(), now: 999, fetchImpl });
    const r2 = await syncCommitteeVoteMeta({ db: db(), now: 1000, fetchImpl });
    expect(r2.fetched).toBe(0); // already resolved (status ok), not refetched
    expect(calls).toBe(1);
  });
});

// CC vote anchors on our own zone must come from D1, never same-zone HTTP.
describe('syncCommitteeVoteMeta self-hosted anchors', () => {
  it('resolves a dreptalk-hosted CC anchor from the vote_rationale table without HTTP', async () => {
    const doc = JSON.stringify({ authors: [{ name: 'Self Hosted Council' }], body: { comment: 'CC agrees.' } });
    const hash = hashHex(doc);
    await putVoteRationale(db(), { hash, body: doc, drepId: 'ccSelf1', gaId: 'gaSelf', createdAt: 1000 });
    await seedCcVote('gaSelf', 'ccSelf1', 'HOTSELF', `https://dreptalk.com/vote-rationale/${hash}.json`, hash, 4321);
    const throwingFetch: typeof fetch = async (input) => {
      throw new Error('HTTP fetch attempted: ' + String(input));
    };

    const r = await syncCommitteeVoteMeta({ db: db(), now: 999, fetchImpl: throwingFetch });

    expect(r).toMatchObject({ ok: 1, named: 1, failed: 0 });
    const rat = await db().prepare(`SELECT body_html, status FROM action_rationale WHERE ga_id='gaSelf' AND voter_id='ccSelf1'`).first<{ body_html: string; status: string }>();
    expect(rat?.status).toBe('ok');
    expect(rat?.body_html).toContain('CC agrees');
  });
});

const GATEWAY = { url: 'https://dedicated.mypinata.cloud', token: 'tok-cc' };
type GatewayCall = { url: string; token: string | null };
function recordingFetch(calls: GatewayCall[], answer: (url: string) => Response): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), token: new Headers(init?.headers).get('x-pinata-gateway-token') });
    return answer(String(url));
  }) as typeof fetch;
}

describe('syncCommitteeVoteMeta dedicated gateway', () => {
  it('reads an ipfs CC anchor through the dedicated gateway first, with the token', async () => {
    const doc = JSON.stringify({ authors: [{ name: 'Gateway Council' }], body: { comment: 'Read via the gateway.' } });
    await seedCcVote('gaCCgw', 'ccVoterGw', 'HOTCCGW', 'ipfs://QmCcAnchor', hashHex(doc), 1234);
    const calls: GatewayCall[] = [];
    const r = await syncCommitteeVoteMeta({
      db: db(), now: 999, gateway: GATEWAY,
      fetchImpl: recordingFetch(calls, (url) =>
        url.startsWith('https://dedicated.') ? new Response('slow down', { status: 429 }) : new Response(doc),
      ),
    });
    expect(r.named).toBe(1);
    expect(calls[0]).toEqual({ url: 'https://dedicated.mypinata.cloud/ipfs/QmCcAnchor', token: 'tok-cc' });
    // The fallback to the public gateway carries no token.
    expect(calls.slice(1).every((c) => c.token === null)).toBe(true);
  });
});
