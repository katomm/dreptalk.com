// GET /addendum/<hash>.jsonld
// Serves the immutable CIP-0185 addendum bytes for a content hash, long-cached.
import type { APIRoute } from 'astro';
import { getAddendumDocBody } from '@/lib/addendums/docs';
import { addendumsAvailable } from '@/lib/addendums/gate';
import { currentNetwork, runtimeEnv } from '@/lib/api/response';
import { HEX_HASH_256_RE } from '@/lib/crypto/hex';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals }) => {
  if (!addendumsAvailable(currentNetwork().network)) return new Response('Not found', { status: 404 });
  const hash = params.hash ?? '';
  if (!HEX_HASH_256_RE.test(hash)) return new Response('Not found', { status: 404 });
  const db = runtimeEnv(locals as App.Locals).DB as D1Database | undefined;
  if (!db) return new Response('service unavailable', { status: 503 });
  const body = await getAddendumDocBody(db, hash);
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/ld+json; charset=utf-8',
      // Immutable: the hash is in the path, so the bytes never change.
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
};
