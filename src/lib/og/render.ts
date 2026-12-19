/// <reference types="@cloudflare/workers-types" />
// Render pipeline for the OG cards. renderOgCard is the shared endpoint tail:
// serve a warm edge-cached copy when present, else load fonts + logo (cached per
// isolate), build the HTML, add a fallback face for any script the bundled Latin
// subset cannot draw, encode the PNG, edge-cache it, and return it. Each
// card is stable for a content version, so it renders once per colo instead of
// on every crawl. A render that fails (e.g. an embedded image the rasterizer
// cannot decode) is served the site's static OG image, never a broken 0-byte card.
// renderStoredOgCard is the variant for a finite set of cards kept in R2.

import { waitUntil } from 'cloudflare:workers';
import { ImageResponse } from 'workers-og';
import { loadFallbackFonts } from './fallbackFonts.js';
import { loadOgFonts, type OgFont } from './fonts.js';
import { OG_HEIGHT, OG_WIDTH } from './theme.js';

// Re-rendered only when the action/DRep/topic changes; an hour of browser cache
// and a day at the edge keeps shares fast while letting updates flow through.
const CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
// A fallback is a render failure, not a stable card: keep it out of the edge
// cache and browser-cache it only briefly so a fix (or recovery) shows up fast.
const FALLBACK_CACHE_CONTROL = 'public, max-age=300';

/**
 * Encodes the card HTML to PNG bytes, or null when the render fails. satori/resvg
 * failures end the ImageResponse body stream empty while the 200 header is already
 * committed, so buffering the body and checking for zero length is the only way to
 * tell a broken render from a real one (a valid 1200x630 card is always many KB).
 */
async function renderPng(html: string, fonts: OgFont[]): Promise<ArrayBuffer | null> {
  try {
    const image = new ImageResponse(html, { width: OG_WIDTH, height: OG_HEIGHT, fonts });
    const buf = await new Response(image.body).arrayBuffer();
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

/** Loads the fonts, adds a fallback face for any script the bundled Latin subset
    cannot draw (CJK, Cyrillic, Greek, Latin Extended would otherwise render as an
    empty gap. A Latin-only card gets an empty array without a single subrequest)
    and encodes the card. Null when the render fails. */
async function cardPng(assets: Fetcher, url: string, build: () => string | Promise<string>): Promise<ArrayBuffer | null> {
  const [fonts, html] = await Promise.all([loadOgFonts(assets, url), build()]);
  const fallbackFonts = await loadFallbackFonts(html, fonts);
  return renderPng(html, [...fonts, ...fallbackFonts]);
}

/** The static default card, streamed from the assets binding with a short TTL. Never
    cached or stored, so a later successful render replaces it rather than pinning it. */
async function fallbackCard(assets: Fetcher, url: string): Promise<Response> {
  const fallback = await assets.fetch(new URL('/og.jpg', url));
  return new Response(fallback.body, {
    status: 200,
    headers: { 'content-type': 'image/jpeg', 'Cache-Control': FALLBACK_CACHE_CONTROL },
  });
}

const pngResponse = (body: BodyInit | null): Response =>
  new Response(body, { status: 200, headers: { 'content-type': 'image/png', 'Cache-Control': CACHE_CONTROL } });

/** Loads fonts, builds the card HTML, encodes the PNG, and edge-caches it. On any
    render failure returns the site's static OG image so a share is never a broken
    0-byte card. `url` is the request URL, used verbatim as the content-addressed
    cache key (each card URL already carries a content version). `build` may be
    async so any per-card asset loading (e.g. an embedded illustration) runs only
    after the cache misses, not on every warm request. */
export async function renderOgCard(
  assets: Fetcher,
  url: string,
  build: () => string | Promise<string>,
): Promise<Response> {
  // Not withEdgeCache: the fallback card is a 200 too and must stay uncached.
  const cache = (caches as CacheStorage & { default: Cache }).default;
  const cacheKey = new Request(url, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  // Return a fresh, mutable copy: the security middleware decorates every response
  // and a Cache API Response carries immutable headers (see lib/http/edgeCache.ts).
  if (cached) return new Response(cached.body, cached);

  const png = await cardPng(assets, url, build);
  if (!png) return fallbackCard(assets, url);

  const response = pngResponse(png);
  // Cache write after the response is sent; the render a miss just paid for warms
  // the colo for every later share of the same card.
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

/**
 * A card kept in R2 under a content-addressed key, for a finite set of cards that
 * is rendered once per change for every colo instead of once per colo. A hit
 * streams the stored object. A miss renders, awaits the write (so a warming
 * request guarantees the object exists once it is answered) and serves the PNG.
 * A failed render, a throwing build included, serves the static fallback with
 * its short TTL and stores nothing. Without a bucket the card renders unstored.
 * The caller derives `key` from the data it loaded, never from the request.
 */
export async function renderStoredOgCard(
  assets: Fetcher,
  bucket: R2Bucket | undefined,
  key: string,
  url: string,
  build: () => string | Promise<string>,
): Promise<Response> {
  const stored = await bucket?.get(key);
  if (stored) return pngResponse(stored.body);

  let png: ArrayBuffer | null;
  try {
    png = await cardPng(assets, url, build);
  } catch (err) {
    console.error(`[og] stored card ${key} failed to build`, err);
    png = null;
  }
  if (!png) return fallbackCard(assets, url);

  try {
    await bucket?.put(key, png, { httpMetadata: { contentType: 'image/png' } });
  } catch (err) {
    // The card is still good to serve, the next request renders it again.
    console.error(`[og] stored card ${key} could not be written`, err);
  }
  return pngResponse(png);
}
