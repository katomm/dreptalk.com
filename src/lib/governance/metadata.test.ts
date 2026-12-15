import { describe, it, expect } from 'vitest';
import {
  anchorFetchCandidates,
  dedicatedGatewayFromEnv,
  fetchAnchorDoc,
  fetchAnchorMetadata,
  fetchAnchorText,
  verifyAnchorText,
  IPFS_GATEWAYS,
  MAX_ANCHOR_BYTES,
  readReferenceList,
  resolveAnchorUrl,
  resolveAnchorUrls,
  CIP108_REFERENCE_POLICY,
  CIP119_REFERENCE_POLICY,
} from './metadata.js';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { INFO_MOTIVATION_MAX, INFO_RATIONALE_MAX } from './infoActionLimits.js';

const doc = {
  '@context': {},
  hashAlgorithm: 'blake2b-256',
  body: { title: 'Treasury Withdrawal', abstract: 'Fund tooling', rationale: 'We need **tools**.' },
};

// A doc with multi-line rationale containing markdown structure.
const mdDoc = {
  '@context': {},
  hashAlgorithm: 'blake2b-256',
  body: {
    title: 'Governance Proposal',
    abstract: 'First paragraph.\n\nSecond paragraph.',
    rationale: '## Impact\n\nThis is important.\n\n- item a\n- item b',
  },
};
const jsonOf = (o: unknown) => JSON.stringify(o);
// Hash the UTF-8 bytes of the body string; Response(string) yields the same
// bytes via arrayBuffer(), so this matches what fetchAnchorMetadata hashes.
const hashOf = (s: string) => bytesToHex(blake2b256(new TextEncoder().encode(s)));

function resp(body: string, opts: { contentType?: string | null; contentLength?: number; status?: number } = {}) {
  const headers = new Headers();
  if (opts.contentType !== null) headers.set('content-type', opts.contentType ?? 'application/json');
  if (opts.contentLength != null) headers.set('content-length', String(opts.contentLength));
  return new Response(body, { status: opts.status ?? 200, headers });
}

describe('fetchAnchorMetadata', () => {
  it('returns ok with parsed, sanitized metadata when the hash matches', async () => {
    const json = jsonOf(doc);
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    expect(res.metadata?.title).toBe('Treasury Withdrawal');
    expect(res.metadata?.abstract).toBe('Fund tooling');
    expect(res.metadata?.rationaleHtml).toContain('<strong>tools</strong>');
  });

  it('rejects a hash mismatch (does not return metadata)', async () => {
    const json = jsonOf(doc);
    const res = await fetchAnchorMetadata('https://example.com/m.json', 'deadbeef', {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('hash-mismatch');
    expect(res.metadata).toBeNull();
  });

  it('accepts a whitespace-only reserialization mismatch (tool hashed pretty, served minified)', async () => {
    // cgov.io / Mesh hashDrepAnchor hash JSON.stringify(doc, null, 2) but the
    // file served at the URL is minified. Same document, different bytes: the
    // raw-byte hash misses, but re-serializing to the pretty form matches.
    const servedMinified = jsonOf(doc);
    const onchainHash = hashOf(JSON.stringify(doc, null, 2));
    expect(hashOf(servedMinified)).not.toBe(onchainHash); // precondition: bytes differ
    const res = await fetchAnchorMetadata('https://example.com/m.json', onchainHash, {
      fetchImpl: async () => resp(servedMinified),
    });
    expect(res.status).toBe('ok');
    expect(res.metadata?.title).toBe('Treasury Withdrawal');
  });

  it('still rejects a genuine content mismatch (no reserialization matches)', async () => {
    // The served document is not the one that was hashed, in any formatting.
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(jsonOf(mdDoc)), {
      fetchImpl: async () => resp(jsonOf(doc)),
    });
    expect(res.status).toBe('hash-mismatch');
    expect(res.metadata).toBeNull();
  });

  it('rejects unsupported URL schemes without fetching', async () => {
    let called = false;
    const res = await fetchAnchorMetadata('file:///etc/passwd', 'aa', {
      fetchImpl: async () => {
        called = true;
        return resp(jsonOf(doc));
      },
    });
    expect(res.status).toBe('unsupported-url');
    expect(called).toBe(false);
  });

  it('rejects an oversize document by declared content-length', async () => {
    const json = jsonOf(doc);
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(json), {
      fetchImpl: async () => resp(json, { contentLength: MAX_ANCHOR_BYTES + 1 }),
    });
    expect(res.status).toBe('too-large');
  });

  it('caps an oversize document mid-stream when the sender omits content-length', async () => {
    // A chunked/lying sender must be cut off at the byte cap, not buffered
    // whole and rejected after the fact.
    const chunk = new Uint8Array(64 * 1024).fill(0x7b);
    let pulls = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf('x'), {
      fetchImpl: async () =>
        new Response(endless, { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    expect(res.status).toBe('too-large');
    expect(cancelled).toBe(true);
    // Reading stopped shortly past the cap instead of draining the stream.
    expect(pulls).toBeLessThan(MAX_ANCHOR_BYTES / chunk.byteLength + 3);
  });

  it('accepts a document larger than the old 100KB limit (real proposals reach ~1MB)', async () => {
    // Several mainnet CIP-108 proposals (e.g. "Cardano Vision 2026") have a long
    // rationale that pushes the doc just over 100KB; the title must still extract.
    const bigDoc = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'Large Proposal', abstract: 'A', rationale: 'x'.repeat(150_000) },
    };
    const json = jsonOf(bigDoc);
    expect(json.length).toBeGreaterThan(100_000); // over the previous cap
    expect(json.length).toBeLessThan(MAX_ANCHOR_BYTES); // within the raised cap
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    expect(res.metadata?.title).toBe('Large Proposal');
  });

  it('rejects a non-JSON/text content type', async () => {
    const json = jsonOf(doc);
    const res = await fetchAnchorMetadata('https://example.com/x', hashOf(json), {
      fetchImpl: async () => resp(json, { contentType: 'text/html' }),
    });
    expect(res.status).toBe('bad-content-type');
  });

  it('reports parse-failed for non-JSON bytes whose hash matches', async () => {
    const body = 'not json {';
    const res = await fetchAnchorMetadata('https://example.com/x', hashOf(body), {
      fetchImpl: async () => resp(body, { contentType: 'text/plain' }),
    });
    expect(res.status).toBe('parse-failed');
  });

  it('maps ipfs:// to a gateway URL', async () => {
    const json = jsonOf(doc);
    let fetched = '';
    const res = await fetchAnchorMetadata('ipfs://QmCidExample/meta.json', hashOf(json), {
      fetchImpl: async (url) => {
        fetched = String(url);
        return resp(json);
      },
    });
    expect(fetched).toBe(`${IPFS_GATEWAYS[0]}QmCidExample/meta.json`);
    expect(res.status).toBe('ok');
  });

  it('falls back to the next ipfs gateway when the first one refuses the fetch', async () => {
    const json = jsonOf(doc);
    const tried: string[] = [];
    const res = await fetchAnchorMetadata('ipfs://QmCid/meta.json', hashOf(json), {
      fetchImpl: async (url) => {
        tried.push(String(url));
        // The deprecated public gateways answer every direct fetch with 429.
        if (tried.length === 1) return resp('rate limited', { status: 429, contentType: 'text/plain' });
        return resp(json);
      },
    });
    expect(tried).toEqual([`${IPFS_GATEWAYS[0]}QmCid/meta.json`, `${IPFS_GATEWAYS[1]}QmCid/meta.json`]);
    expect(res.status).toBe('ok');
  });

  it('falls back when a gateway answers with an html error page', async () => {
    const json = jsonOf(doc);
    let calls = 0;
    const res = await fetchAnchorMetadata('ipfs://QmCid/meta.json', hashOf(json), {
      fetchImpl: async () => {
        calls++;
        if (calls === 1) return resp('<html>nope</html>', { contentType: 'text/html' });
        return resp(json);
      },
    });
    expect(calls).toBe(2);
    expect(res.status).toBe('ok');
  });

  it('reports fetch-failed only after every ipfs gateway was tried', async () => {
    let calls = 0;
    const res = await fetchAnchorMetadata('ipfs://QmDead/meta.json', 'ab'.repeat(32), {
      fetchImpl: async () => {
        calls++;
        return resp('bad gateway', { status: 502, contentType: 'text/plain' });
      },
    });
    expect(calls).toBe(IPFS_GATEWAYS.length);
    expect(res.status).toBe('fetch-failed');
  });

  it('reports rate-limited when every gateway answers 429', async () => {
    let calls = 0;
    const res = await fetchAnchorMetadata('ipfs://QmDead/meta.json', 'ab'.repeat(32), {
      fetchImpl: async () => {
        calls++;
        return resp('<html>slow down</html>', { status: 429, contentType: 'text/html' });
      },
    });
    expect(calls).toBe(IPFS_GATEWAYS.length);
    expect(res.status).toBe('rate-limited');
  });

  it('keeps the rate limit over a later html 200, instead of the last status', async () => {
    // The 2026-10 failure: Pinata 429s the shared egress, a later gateway serves
    // an html page, and the stored status claimed a content-type verdict.
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', 'ab'.repeat(32), {
      fetchImpl: async (url) =>
        String(url).startsWith(IPFS_GATEWAYS[0])
          ? resp('<html>429</html>', { status: 429, contentType: 'text/html' })
          : resp('<html>gateway page</html>', { contentType: 'text/html' }),
    });
    expect(res.status).toBe('rate-limited');
  });

  it('keeps a transient 5xx over a later html 200', async () => {
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', 'ab'.repeat(32), {
      fetchImpl: async (url) =>
        String(url).startsWith(IPFS_GATEWAYS[0])
          ? resp('down', { status: 503, contentType: 'text/plain' })
          : resp('<html>gateway page</html>', { contentType: 'text/html' }),
    });
    expect(res.status).toBe('fetch-failed');
  });

  it('treats a timeout as a transient miss that outranks an html 200', async () => {
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', 'ab'.repeat(32), {
      timeoutMs: 5,
      fetchImpl: async (url, init) => {
        if (!String(url).startsWith(IPFS_GATEWAYS[0])) return resp('<html>x</html>', { contentType: 'text/html' });
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      },
    });
    expect(res.status).toBe('fetch-failed');
  });

  it('still reports bad-content-type when every source that answered served html', async () => {
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', 'ab'.repeat(32), {
      fetchImpl: async (url) =>
        String(url).startsWith(IPFS_GATEWAYS[0])
          ? resp('not here', { status: 404, contentType: 'text/plain' })
          : resp('<html>not json</html>', { contentType: 'text/html' }),
    });
    expect(res.status).toBe('bad-content-type');
  });

  it('lets a hash mismatch after a rate limit stand as the verdict', async () => {
    const json = jsonOf(doc);
    let calls = 0;
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', 'ab'.repeat(32), {
      fetchImpl: async () => {
        calls++;
        return calls === 1 ? resp('slow down', { status: 429, contentType: 'text/plain' }) : resp(json);
      },
    });
    expect(calls).toBe(2);
    expect(res.status).toBe('hash-mismatch');
  });

  it('stops at the first gateway that delivers bytes, even when they fail verification', async () => {
    const json = jsonOf(doc);
    let calls = 0;
    const res = await fetchAnchorMetadata('ipfs://QmWrong/meta.json', 'ab'.repeat(32), {
      fetchImpl: async () => {
        calls++;
        return resp(json);
      },
    });
    // A hash mismatch is a verdict about the document, not a transport problem:
    // asking another gateway for the same CID cannot change it.
    expect(calls).toBe(1);
    expect(res.status).toBe('hash-mismatch');
  });

  it('retries an https anchor that names a public ipfs gateway against the other gateways', async () => {
    // The on-chain URL is https://gateway.pinata.cloud/ipfs/<cid>: one slow or
    // rate-limited source for a document every gateway can serve. The anchor hash
    // still guards the bytes, so the CID may be asked from anywhere.
    const json = jsonOf(doc);
    const tried: string[] = [];
    const res = await fetchAnchorMetadata(`${IPFS_GATEWAYS[0]}QmCid/meta.json`, hashOf(json), {
      fetchImpl: async (url) => {
        tried.push(String(url));
        if (tried.length === 1) return resp('rate limited', { status: 429, contentType: 'text/plain' });
        return resp(json);
      },
    });
    expect(tried).toEqual([`${IPFS_GATEWAYS[0]}QmCid/meta.json`, `${IPFS_GATEWAYS[1]}QmCid/meta.json`]);
    expect(res.status).toBe('ok');
  });

  it('tries the anchor\'s own gateway first when it is not in the fallback list', async () => {
    const json = jsonOf(doc);
    const tried: string[] = [];
    const res = await fetchAnchorMetadata('https://my-org.mypinata.cloud/ipfs/QmCid', hashOf(json), {
      fetchImpl: async (url) => {
        tried.push(String(url));
        if (tried.length < 3) return resp('nope', { status: 504, contentType: 'text/plain' });
        return resp(json);
      },
    });
    expect(tried).toEqual([
      'https://my-org.mypinata.cloud/ipfs/QmCid',
      `${IPFS_GATEWAYS[0]}QmCid`,
      `${IPFS_GATEWAYS[1]}QmCid`,
    ]);
    expect(res.status).toBe('ok');
  });

  it('does not retry an http(s) anchor against ipfs gateways', async () => {
    let calls = 0;
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(jsonOf(doc)), {
      fetchImpl: async () => {
        calls++;
        return resp('nope', { status: 500, contentType: 'text/plain' });
      },
    });
    expect(calls).toBe(1);
    expect(res.status).toBe('fetch-failed');
  });

  it('preserves markdown structure in rationale (headings, paragraphs, lists)', async () => {
    const json = jsonOf(mdDoc);
    const res = await fetchAnchorMetadata('https://example.com/md.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    // The rationaleHtml must contain rendered markdown elements, not a raw blob.
    expect(res.metadata?.rationaleHtml).toContain('<h2>');
    expect(res.metadata?.rationaleHtml).toContain('<p>');
    expect(res.metadata?.rationaleHtml).toContain('<ul>');
    expect(res.metadata?.rationaleHtml).toContain('<li>');
    // Must not contain literal unrendered markdown syntax.
    expect(res.metadata?.rationaleHtml).not.toContain('## Impact');
    expect(res.metadata?.rationaleHtml).not.toContain('- item a');
  });

  it('preserves newlines in abstract (multi-paragraph abstract)', async () => {
    const json = jsonOf(mdDoc);
    const res = await fetchAnchorMetadata('https://example.com/md.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    // The stored abstract string must retain the paragraph-separating newline.
    expect(res.metadata?.abstract).toContain('\n');
    expect(res.metadata?.abstract).toBe('First paragraph.\n\nSecond paragraph.');
  });

  it('merges motivation and rationale so neither field is dropped', async () => {
    // Proposers routinely split one document across both fields (motivation =
    // intro/early sections, rationale = later sections). Both must survive; the
    // old `rationale || motivation` silently dropped the motivation.
    const splitDoc = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: {
        title: 'Split Proposal',
        abstract: 'Summary.',
        motivation: '### 1. Introduction\n\nThe problem statement.',
        rationale: '### 2. Solution\n\nThe proposed solution.',
      },
    };
    const json = jsonOf(splitDoc);
    const res = await fetchAnchorMetadata('https://example.com/s.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    const html = res.metadata?.rationaleHtml ?? '';
    expect(html).toContain('1. Introduction');
    expect(html).toContain('The problem statement.');
    expect(html).toContain('2. Solution');
    // Order: motivation first, then rationale.
    expect(html.indexOf('Introduction')).toBeLessThan(html.indexOf('Solution'));
  });

  it('falls back to motivation alone when rationale is absent', async () => {
    const motOnly = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', motivation: 'Only the **motivation** exists.' },
    };
    const json = jsonOf(motOnly);
    const res = await fetchAnchorMetadata('https://example.com/m.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    expect(res.metadata?.rationaleHtml).toContain('<strong>motivation</strong>');
  });

  it('does not duplicate text when motivation and rationale are identical', async () => {
    const dup = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', motivation: 'Same body here.', rationale: 'Same body here.' },
    };
    const json = jsonOf(dup);
    const res = await fetchAnchorMetadata('https://example.com/d.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    const html = res.metadata?.rationaleHtml ?? '';
    expect(html.match(/Same body here\./g)?.length).toBe(1);
  });

  it('keeps a long rationale that would have been cut at the old 20k cap', async () => {
    // The old MAX_RATIONALE_LEN of 20k truncated real proposals (e.g. IO: Hydra,
    // ~32k rationale). The raised cap keeps the tail.
    const tail = 'END_MARKER_TEXT';
    const longDoc = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', rationale: `${'word '.repeat(6_000)}\n\n${tail}` },
    };
    const json = jsonOf(longDoc);
    expect(longDoc.body.rationale.length).toBeGreaterThan(20_000);
    const res = await fetchAnchorMetadata('https://example.com/l.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    expect(res.metadata?.rationaleHtml).toContain(tail);
  });

  it('reads back a DRepTalk InfoAction at the full submit caps without truncating', async () => {
    // Motivation and rationale at their submit maximum merge to CIP108_BODY_MAX,
    // which the read cap must cover, or our own proposals would read back cut.
    const tail = 'END_OF_RATIONALE';
    const rationale = `${'r'.repeat(INFO_RATIONALE_MAX - tail.length)}${tail}`;
    const doc = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', motivation: 'm'.repeat(INFO_MOTIVATION_MAX), rationale },
    };
    const json = jsonOf(doc);
    const res = await fetchAnchorMetadata('https://example.com/max.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    const html = res.metadata?.rationaleHtml ?? '';
    expect(html).toContain(tail);
    expect(html.toLowerCase()).not.toContain('truncated');
  });

  it('appends a truncation notice with anchor link when the body exceeds the cap', async () => {
    // A pathological outlier (past the cap) is capped, but the reader is told and
    // pointed at the on-chain anchor for the full document.
    const hugeDoc = {
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', rationale: 'z'.repeat(200_000) },
    };
    const json = jsonOf(hugeDoc);
    const res = await fetchAnchorMetadata('ipfs://QmHugeCid/meta.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.status).toBe('ok');
    const html = res.metadata?.rationaleHtml ?? '';
    expect(html.toLowerCase()).toContain('truncated');
    // Links to the resolved gateway URL of the anchor.
    expect(html).toContain(`${IPFS_GATEWAYS[0]}QmHugeCid/meta.json`);
  });

  it('extracts author names, compact and @value form, in document order', async () => {
    const json = jsonOf({
      '@context': {},
      hashAlgorithm: 'blake2b-256',
      body: { title: 'T', abstract: 'A', rationale: 'R' },
      authors: [{ name: 'Lantr Engineering' }, { name: { '@value': 'FluidTokens' } }],
    });
    const res = await fetchAnchorMetadata('https://example.com/a.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.metadata?.authors).toEqual(['Lantr Engineering', 'FluidTokens']);
  });

  it('returns null authors for an empty array, a missing field, and nameless entries', async () => {
    const cases = [
      { '@context': {}, body: { title: 'T' }, authors: [] },
      { '@context': {}, body: { title: 'T' } },
      { '@context': {}, body: { title: 'T' }, authors: [{ witness: { signature: 'ab' } }] },
      { '@context': {}, body: { title: 'T' }, authors: 'not-an-array' },
    ];
    for (const c of cases) {
      const json = jsonOf(c);
      const res = await fetchAnchorMetadata('https://example.com/a.json', hashOf(json), {
        fetchImpl: async () => resp(json),
      });
      expect(res.metadata?.authors).toBeNull();
    }
  });

  it('caps name length and author count', async () => {
    const json = jsonOf({
      '@context': {},
      body: { title: 'T' },
      authors: Array.from({ length: 14 }, (_, i) => ({ name: `${'x'.repeat(200)}${i}` })),
    });
    const res = await fetchAnchorMetadata('https://example.com/a.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    expect(res.metadata?.authors).toHaveLength(10);
    for (const n of res.metadata?.authors ?? []) expect(n.length).toBeLessThanOrEqual(80);
  });

  it('extracts body.references as label/uri pairs, keeping http(s) and ipfs', async () => {
    const json = jsonOf({
      '@context': {},
      body: {
        title: 'T',
        references: [
          { '@type': 'Other', label: 'The forum thread', uri: 'https://forum.cardano.org/t/1' },
          { '@type': 'Other', label: { '@value': 'The draft' }, uri: 'ipfs://QmDraftCid' },
        ],
      },
    });
    const res = await fetchAnchorMetadata('https://example.com/a.json', hashOf(json), {
      fetchImpl: async () => resp(json),
    });
    // The raw uri is stored, not the gateway form: resolving is a display decision.
    expect(res.metadata?.references).toEqual([
      { label: 'The forum thread', uri: 'https://forum.cardano.org/t/1' },
      { label: 'The draft', uri: 'ipfs://QmDraftCid' },
    ]);
  });
});

describe('readReferenceList', () => {
  // The cases run against the real policies the profile (CIP-119) and action
  // (CIP-108) paths pass to the shared reader.
  it('drops an over-long uri instead of slicing it, under both policies', () => {
    const longUri = `https://example.com/${'p'.repeat(2_100)}`;
    expect(readReferenceList([{ label: 'Too long', uri: longUri }], CIP119_REFERENCE_POLICY)).toBeNull();
    expect(readReferenceList([{ label: 'Too long', uri: longUri }], CIP108_REFERENCE_POLICY)).toBeNull();
  });

  it('keeps a uri exactly at the cap', () => {
    const prefix = 'https://example.com/';
    const uri = prefix + 'p'.repeat(2_048 - prefix.length);
    expect(uri).toHaveLength(2_048);
    expect(readReferenceList([{ label: 'Edge', uri }], CIP119_REFERENCE_POLICY)).toEqual([
      { label: 'Edge', uri },
    ]);
  });

  it('caps the label per policy', () => {
    const refs = [{ label: 'L'.repeat(300), uri: 'https://example.com' }];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)![0].label).toHaveLength(100);
    expect(readReferenceList(refs, CIP108_REFERENCE_POLICY)![0].label).toHaveLength(200);
  });

  it('caps the entry count per policy, keeping document order', () => {
    const refs = Array.from({ length: 25 }, (_, i) => ({ label: `L${i}`, uri: `https://e.example/${i}` }));
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toHaveLength(10);
    const action = readReferenceList(refs, CIP108_REFERENCE_POLICY);
    expect(action).toHaveLength(20);
    expect(action?.[19]?.uri).toBe('https://e.example/19');
  });

  it('admits ipfs only where the policy allows it, and stores the raw uri', () => {
    const refs = [
      { label: 'Doc', uri: 'ipfs://QmSomeHash/doc.json' },
      { label: 'Site', uri: 'https://ok.example' },
    ];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toEqual([{ label: 'Site', uri: 'https://ok.example' }]);
    expect(readReferenceList(refs, CIP108_REFERENCE_POLICY)).toEqual([
      { label: 'Doc', uri: 'ipfs://QmSomeHash/doc.json' },
      { label: 'Site', uri: 'https://ok.example' },
    ]);
  });

  it('drops every other scheme under both policies', () => {
    const refs = [
      { label: 'Junk', uri: 'javascript:void(0)' },
      { label: 'Data', uri: 'data:text/html,<h1>x</h1>' },
      { label: 'File', uri: 'file:///etc/passwd' },
      { label: 'Nothing' },
    ];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toBeNull();
    expect(readReferenceList(refs, CIP108_REFERENCE_POLICY)).toBeNull();
  });

  it('falls back to @type only where the policy lists it', () => {
    const refs = [{ '@type': 'Link', uri: 'https://example.com' }];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toEqual([{ label: 'Link', uri: 'https://example.com' }]);
    expect(readReferenceList(refs, CIP108_REFERENCE_POLICY)).toEqual([{ label: '', uri: 'https://example.com' }]);
  });

  it('keeps an explicit empty label rather than falling through to the next key', () => {
    const refs = [{ label: '', name: 'Fallback', '@type': 'Link', uri: 'https://example.com' }];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toEqual([{ label: '', uri: 'https://example.com' }]);
  });

  it('unwraps the JSON-LD @value form on both uri and label', () => {
    const refs = [{ label: { '@value': 'Site' }, uri: { '@value': 'https://example.com' } }];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toEqual([{ label: 'Site', uri: 'https://example.com' }]);
  });

  it('reads url as well as uri', () => {
    expect(readReferenceList([{ label: 'Site', url: 'https://example.com' }], CIP119_REFERENCE_POLICY)).toEqual([
      { label: 'Site', uri: 'https://example.com' },
    ]);
  });

  it('dedupes before the cap only where the policy asks for it', () => {
    const refs = [
      ...Array.from({ length: 8 }, () => ({ label: 'Same', uri: 'https://same.example' })),
      { label: 'Other', uri: 'https://other.example' },
    ];
    // Deduping first leaves room for the distinct link. Without it the repeats
    // fill the cap and the distinct one is never reached.
    expect(readReferenceList(refs, { ...CIP108_REFERENCE_POLICY, maxItems: 3 })).toEqual([
      { label: 'Same', uri: 'https://same.example' },
      { label: 'Other', uri: 'https://other.example' },
    ]);
    expect(readReferenceList(refs, { ...CIP119_REFERENCE_POLICY, maxItems: 3 })).toEqual(
      Array.from({ length: 3 }, () => ({ label: 'Same', uri: 'https://same.example' })),
    );
  });

  it('returns null for a non-array field and for an empty array', () => {
    expect(readReferenceList(undefined, CIP119_REFERENCE_POLICY)).toBeNull();
    expect(readReferenceList({ uri: 'https://example.com' }, CIP119_REFERENCE_POLICY)).toBeNull();
    expect(readReferenceList([], CIP119_REFERENCE_POLICY)).toBeNull();
  });

  it('survives junk entries without throwing', () => {
    const refs = [42, null, undefined, [], 'https://example.com', { uri: 'https://ok.example' }];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toEqual([{ label: '', uri: 'https://ok.example' }]);
  });

  it('stops scanning a pathologically long array', () => {
    // Bounded at maxItems * 10 entries, so a 50k-entry array cannot be walked
    // in full. The one valid link past that bound is not reached.
    const refs = [
      ...Array.from({ length: 50_000 }, () => ({ label: 'Junk', uri: 'javascript:void(0)' })),
      { label: 'Real', uri: 'https://real.example' },
    ];
    expect(readReferenceList(refs, CIP119_REFERENCE_POLICY)).toBeNull();
  });
});

describe('resolveAnchorUrl', () => {
  it('links an ipfs anchor through the primary gateway', () => {
    expect(resolveAnchorUrl('ipfs://QmCid/meta.json')).toBe(`${IPFS_GATEWAYS[0]}QmCid/meta.json`);
  });

  it('passes http(s) through unchanged and rejects other schemes', () => {
    expect(resolveAnchorUrl('https://example.com/m.json')).toBe('https://example.com/m.json');
    expect(resolveAnchorUrl('ftp://example.com/m.json')).toBeNull();
  });

  it('keeps a gateway https anchor as the reader-facing link', () => {
    // Display never rewrites the on-chain URL, only the fetch path fans out.
    expect(resolveAnchorUrl('https://my-org.mypinata.cloud/ipfs/QmCid/m.json')).toBe(
      'https://my-org.mypinata.cloud/ipfs/QmCid/m.json',
    );
  });

  it('fans a gateway https anchor out to the fallback gateways without repeating it', () => {
    expect(resolveAnchorUrls(`${IPFS_GATEWAYS[1]}QmCid/m.json`)).toEqual([
      `${IPFS_GATEWAYS[1]}QmCid/m.json`,
      ...IPFS_GATEWAYS.filter((gw) => gw !== IPFS_GATEWAYS[1]).map((gw) => `${gw}QmCid/m.json`),
    ]);
    expect(resolveAnchorUrls('https://example.com/ipfs/')).toEqual(['https://example.com/ipfs/']);
    expect(resolveAnchorUrls('https://example.com/docs/ipfs/notes.json')).toEqual([
      'https://example.com/docs/ipfs/notes.json',
    ]);
  });

  it('fans a subdomain gateway anchor out to the fallback gateways by its cid', () => {
    const cid = 'bafybeidb2yapqzn6lptpfu74mzxg2qwy4padnglouirwy7fc7p6cqped7e';
    expect(resolveAnchorUrls(`https://${cid}.ipfs.dweb.link/`)).toEqual([
      `https://${cid}.ipfs.dweb.link/`,
      ...IPFS_GATEWAYS.map((gw) => gw + cid),
    ]);
    expect(resolveAnchorUrls(`https://${cid}.ipfs.w3s.link/m.json`)).toEqual([
      `https://${cid}.ipfs.w3s.link/m.json`,
      ...IPFS_GATEWAYS.map((gw) => `${gw + cid}/m.json`),
    ]);
    // A short label before .ipfs. is an ordinary host, not a cid.
    expect(resolveAnchorUrls('https://docs.ipfs.tech/m.json')).toEqual(['https://docs.ipfs.tech/m.json']);
  });

  it('only lists gateways that serve plain https fetches', () => {
    // ipfs.io and its siblings (dweb.link, w3s.link, nftstorage.link) answer every
    // direct fetch with 429 since they moved to a service-worker-only gateway.
    for (const gw of IPFS_GATEWAYS) {
      expect(gw).toMatch(/^https:\/\/[^/]+\/ipfs\/$/);
      expect(gw).not.toMatch(/ipfs\.io|dweb\.link|w3s\.link|nftstorage\.link/);
    }
    expect(IPFS_GATEWAYS.length).toBeGreaterThan(1);
  });

  it('no longer lists ipfs.decoo.io, which serves html for every cid', () => {
    expect(IPFS_GATEWAYS.some((gw) => gw.includes('decoo'))).toBe(false);
    expect(resolveAnchorUrls('ipfs://QmCid').join(' ')).not.toContain('decoo');
  });

  it('keeps reader links on the public gateway', () => {
    expect(resolveAnchorUrl('ipfs://QmCid/m.json')).toBe('https://gateway.pinata.cloud/ipfs/QmCid/m.json');
  });
});

const GATEWAY = { url: 'https://dedicated.mypinata.cloud', token: 'tok-123' };
const TOKEN_HEADER = 'x-pinata-gateway-token';

describe('dedicatedGatewayFromEnv', () => {
  it('needs both secrets', () => {
    expect(dedicatedGatewayFromEnv(undefined, undefined)).toBeNull();
    expect(dedicatedGatewayFromEnv('https://dedicated.mypinata.cloud', undefined)).toBeNull();
    expect(dedicatedGatewayFromEnv('https://dedicated.mypinata.cloud', '  ')).toBeNull();
    expect(dedicatedGatewayFromEnv(undefined, 'tok-123')).toBeNull();
    expect(dedicatedGatewayFromEnv('', 'tok-123')).toBeNull();
  });

  it('reduces the url to its https origin', () => {
    expect(dedicatedGatewayFromEnv('https://dedicated.mypinata.cloud/', 'tok-123')).toEqual(GATEWAY);
    expect(dedicatedGatewayFromEnv('https://dedicated.mypinata.cloud/ipfs/', ' tok-123 ')).toEqual(GATEWAY);
  });

  it('rejects a non-https or unparseable url', () => {
    expect(dedicatedGatewayFromEnv('http://dedicated.mypinata.cloud', 'tok-123')).toBeNull();
    expect(dedicatedGatewayFromEnv('dedicated.mypinata.cloud', 'tok-123')).toBeNull();
  });
});

describe('anchorFetchCandidates', () => {
  it('is exactly the public list, without headers, when no gateway is configured', () => {
    for (const gateway of [undefined, null]) {
      expect(anchorFetchCandidates('ipfs://QmCid/m.json', gateway)).toEqual(
        IPFS_GATEWAYS.map((gw) => ({ url: `${gw}QmCid/m.json` })),
      );
    }
  });

  it('puts the dedicated gateway first for ipfs://, the token on it alone', () => {
    const c = anchorFetchCandidates('ipfs://QmCid/m.json', GATEWAY);
    expect(c).toEqual([
      { url: 'https://dedicated.mypinata.cloud/ipfs/QmCid/m.json', headers: { [TOKEN_HEADER]: 'tok-123' } },
      ...IPFS_GATEWAYS.map((gw) => ({ url: `${gw}QmCid/m.json` })),
    ]);
    expect(c.slice(1).every((x) => x.headers === undefined)).toBe(true);
  });

  it('keeps a gateway https anchor\'s own host first, then the dedicated gateway', () => {
    const c = anchorFetchCandidates('https://my-org.mypinata.cloud/ipfs/QmCid', GATEWAY);
    expect(c.map((x) => x.url)).toEqual([
      'https://my-org.mypinata.cloud/ipfs/QmCid',
      'https://dedicated.mypinata.cloud/ipfs/QmCid',
      ...IPFS_GATEWAYS.map((gw) => `${gw}QmCid`),
    ]);
    expect(c[0].headers).toBeUndefined();
    expect(c[1].headers).toEqual({ [TOKEN_HEADER]: 'tok-123' });
  });

  it('sends the token when the anchor itself names the dedicated host, without a duplicate', () => {
    const c = anchorFetchCandidates('https://dedicated.mypinata.cloud/ipfs/QmCid', GATEWAY);
    expect(c[0]).toEqual({ url: 'https://dedicated.mypinata.cloud/ipfs/QmCid', headers: { [TOKEN_HEADER]: 'tok-123' } });
    expect(c.filter((x) => x.url.startsWith('https://dedicated.')).length).toBe(1);
  });

  it('adds the dedicated gateway after a subdomain gateway anchor\'s own host', () => {
    const cid = 'bafybeidb2yapqzn6lptpfu74mzxg2qwy4padnglouirwy7fc7p6cqped7e';
    const c = anchorFetchCandidates(`https://${cid}.ipfs.dweb.link/`, GATEWAY);
    expect(c.slice(0, 2)).toEqual([
      { url: `https://${cid}.ipfs.dweb.link/` },
      { url: `https://dedicated.mypinata.cloud/ipfs/${cid}`, headers: { [TOKEN_HEADER]: 'tok-123' } },
    ]);
  });

  it('adds no gateway to a plain http(s) anchor or an unsupported scheme', () => {
    expect(anchorFetchCandidates('https://example.com/m.json', GATEWAY)).toEqual([{ url: 'https://example.com/m.json' }]);
    expect(anchorFetchCandidates('ftp://example.com/m.json', GATEWAY)).toEqual([]);
  });
});

describe('fetchAnchorDoc with a dedicated gateway', () => {
  type Call = { url: string; headers: Record<string, string>; redirect?: RequestRedirect };
  const record = (calls: Call[], answer: (url: string) => Response) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        redirect: init?.redirect,
      });
      return answer(String(url));
    }) as typeof fetch;

  it('reads through the dedicated gateway first, with the token header', async () => {
    const json = jsonOf(doc);
    const calls: Call[] = [];
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', hashOf(json), {
      gateway: GATEWAY,
      fetchImpl: record(calls, () => resp(json)),
    });
    expect(res.status).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://dedicated.mypinata.cloud/ipfs/QmCid/meta.json');
    expect(calls[0].headers[TOKEN_HEADER]).toBe('tok-123');
  });

  it('never sends the token to a public gateway when falling back', async () => {
    const json = jsonOf(doc);
    const calls: Call[] = [];
    const res = await fetchAnchorDoc('ipfs://QmCid/meta.json', hashOf(json), {
      gateway: GATEWAY,
      fetchImpl: record(calls, (url) =>
        url.startsWith('https://dedicated.') ? resp('nope', { status: 401, contentType: 'text/plain' }) : resp(json),
      ),
    });
    expect(res.status).toBe('ok');
    expect(calls.map((c) => c.url)).toEqual([
      'https://dedicated.mypinata.cloud/ipfs/QmCid/meta.json',
      `${IPFS_GATEWAYS[0]}QmCid/meta.json`,
    ]);
    expect(calls[1].headers[TOKEN_HEADER]).toBeUndefined();
  });

  it('follows a same-origin redirect with the token, by hand', async () => {
    const json = jsonOf(doc);
    const calls: Call[] = [];
    const res = await fetchAnchorDoc('ipfs://QmCid', hashOf(json), {
      gateway: GATEWAY,
      fetchImpl: record(calls, (url) =>
        url.endsWith('/QmCid')
          ? new Response(null, { status: 301, headers: { location: '/ipfs/QmCid/' } })
          : resp(json),
      ),
    });
    expect(res.status).toBe('ok');
    expect(calls.map((c) => [c.url, c.redirect, c.headers[TOKEN_HEADER]])).toEqual([
      ['https://dedicated.mypinata.cloud/ipfs/QmCid', 'manual', 'tok-123'],
      ['https://dedicated.mypinata.cloud/ipfs/QmCid/', 'manual', 'tok-123'],
    ]);
  });

  it('refuses to carry the token across a redirect to another host', async () => {
    const json = jsonOf(doc);
    const calls: Call[] = [];
    const res = await fetchAnchorDoc('ipfs://QmCid', hashOf(json), {
      gateway: GATEWAY,
      fetchImpl: record(calls, (url) =>
        url.startsWith('https://dedicated.')
          ? new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/ipfs/QmCid' } })
          : resp(json),
      ),
    });
    expect(res.status).toBe('ok');
    expect(calls.some((c) => c.url.startsWith('https://elsewhere.'))).toBe(false);
    expect(calls.filter((c) => c.headers[TOKEN_HEADER]).map((c) => c.url)).toEqual([
      'https://dedicated.mypinata.cloud/ipfs/QmCid',
    ]);
  });

  it('enforces exact raw-byte hashes when strictHash is true', async () => {
    const servedMinified = jsonOf(doc);
    const prettyHash = hashOf(JSON.stringify(doc, null, 2));
    const res = await fetchAnchorDoc('https://example.com/m.json', prettyHash, {
      strictHash: true,
      fetchImpl: async () => resp(servedMinified),
    });
    expect(res.status).toBe('hash-mismatch');
    expect(res.doc).toBeNull();
  });
});

describe('fetchAnchorText (plain text anchors such as a constitution)', () => {
  const TEXT = '# CONSTITUTION\n\n## PREAMBLE\n\nWe, the community.\n';

  it('returns the text when the raw bytes match the anchor hash', async () => {
    const res = await fetchAnchorText('ipfs://bafkreitext', hashOf(TEXT), {
      fetchImpl: async () => resp(TEXT, { contentType: 'text/plain; charset=utf-8' }),
    });
    expect(res).toEqual({ status: 'ok', text: TEXT });
  });

  it('rejects text whose bytes do not match, with no reformatting tolerance', async () => {
    const res = await fetchAnchorText('ipfs://bafkreitext', hashOf(TEXT), {
      fetchImpl: async () => resp(TEXT.replace(/\n/g, '\r\n'), { contentType: 'text/plain' }),
    });
    expect(res).toEqual({ status: 'hash-mismatch', text: null });
  });

  it('walks past a failing gateway to the next one', async () => {
    const res = await fetchAnchorText('ipfs://bafkreitext', hashOf(TEXT), {
      fetchImpl: async (url) =>
        String(url).startsWith(IPFS_GATEWAYS[0]) ? resp('down', { status: 503, contentType: 'text/plain' }) : resp(TEXT, { contentType: 'text/plain' }),
    });
    expect(res.status).toBe('ok');
  });

  it('refuses a body over the size cap', async () => {
    const res = await fetchAnchorText('ipfs://bafkreitext', hashOf(TEXT), {
      fetchImpl: async () => resp(TEXT, { contentType: 'text/plain', contentLength: MAX_ANCHOR_BYTES + 1 }),
    });
    expect(res.status).toBe('too-large');
  });

  it('refuses an html page served in place of the text', async () => {
    const res = await fetchAnchorText('ipfs://bafkreitext', hashOf(TEXT), {
      fetchImpl: async () => resp('<html>gateway</html>', { contentType: 'text/html' }),
    });
    expect(res.status).toBe('bad-content-type');
  });

  it('treats bytes that are not UTF-8 as unreadable even when the hash matches', () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x41]);
    expect(verifyAnchorText(bytes, bytesToHex(blake2b256(bytes)))).toEqual({ status: 'parse-failed', text: null });
  });
});
