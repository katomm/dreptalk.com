// renderStoredOgCard against the real miniflare R2 binding. The rasterizer and
// the font files are stubbed: a card whose HTML contains FAIL encodes to an
// empty body, like a satori failure, everything else to its own HTML bytes.
import { env } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';

vi.mock('workers-og', () => ({
  ImageResponse: class {
    body: ReadableStream | null;
    constructor(html: string) {
      this.body = new Response(html.includes('FAIL') ? '' : `png:${html}`).body;
    }
  },
}));
vi.mock('./fonts.js', () => ({ loadOgFonts: async () => [] }));
vi.mock('./fallbackFonts.js', () => ({ loadFallbackFonts: async () => [] }));

const { renderStoredOgCard } = await import('./render.js');

const bucket = () => env.AVATARS as R2Bucket;
const FALLBACK = 'fallback-jpeg';

/** ASSETS stub serving the static fallback card and counting its fetches. */
function assets() {
  const calls: string[] = [];
  const fetcher = {
    fetch: async (input: RequestInfo | URL) => {
      calls.push(String(input instanceof Request ? input.url : input));
      return new Response(FALLBACK, { headers: { 'content-type': 'image/jpeg' } });
    },
  } as unknown as Fetcher;
  return { fetcher, calls };
}

/** The body as text, without the runtime's warning about reading an image as text. */
const text = async (body: { arrayBuffer(): Promise<ArrayBuffer> }) => new TextDecoder().decode(await body.arrayBuffer());

const url = (key: string) => `https://dreptalk.test/og/protocol-parameters/${key}.png?v=1`;

describe('renderStoredOgCard', () => {
  it('serves the stored bytes without rendering on a hit', async () => {
    const key = 'og-cards/test/protocol-parameters/hit-1.png';
    await bucket().put(key, 'stored-png');
    const a = assets();
    const build = vi.fn(() => '<div>never</div>');
    const res = await renderStoredOgCard(a.fetcher, bucket(), key, url('hit'), build);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    expect(await text(res)).toBe('stored-png');
    expect(build).not.toHaveBeenCalled();
    expect(a.calls).toEqual([]);
  });

  it('renders and stores the card before answering on a miss', async () => {
    const key = 'og-cards/test/protocol-parameters/miss-1.png';
    const res = await renderStoredOgCard(assets().fetcher, bucket(), key, url('miss'), () => '<div>card</div>');
    // The object is there as soon as the response is, no waitUntil in between.
    const stored = await bucket().get(key);
    expect(stored).not.toBeNull();
    expect(await text(stored!)).toBe('png:<div>card</div>');
    expect(stored!.httpMetadata?.contentType).toBe('image/png');
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(await text(res)).toBe('png:<div>card</div>');
  });

  it('serves the fallback with a short TTL and stores nothing on a failed render', async () => {
    const key = 'og-cards/test/protocol-parameters/fail-1.png';
    const res = await renderStoredOgCard(assets().fetcher, bucket(), key, url('fail'), () => '<div>FAIL</div>');
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(await text(res)).toBe(FALLBACK);
    expect(await bucket().head(key)).toBeNull();
  });

  it('serves the fallback and stores nothing when building the card throws', async () => {
    const key = 'og-cards/test/protocol-parameters/throw-1.png';
    const res = await renderStoredOgCard(assets().fetcher, bucket(), key, url('throw'), () => {
      throw new Error('boom');
    });
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(await bucket().head(key)).toBeNull();
  });

  it('renders without storing when there is no bucket', async () => {
    const res = await renderStoredOgCard(assets().fetcher, undefined, 'og-cards/test/x.png', url('nobucket'), () => '<div>card</div>');
    expect(await text(res)).toBe('png:<div>card</div>');
  });
});
