// POST /api/topics/<id>/temperature: answer, change or withdraw the temperature
// check of a Proposal Draft. Thin route: gates and wiring, the rules live in
// handleDraftTemperature.
import type { APIRoute } from 'astro';
import { jsonResponse, runtimeEnv } from '@/lib/api/response';
import { handleDraftTemperature } from '@/lib/forum/draftTemperature';
import { clientIpFrom } from '@/lib/http/clientIp';
import { isSameOriginRequest } from '@/lib/http/origin';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals, params }) => {
  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  const rateLimiter = env.RATE_LIMITER;
  if (!db || !rateLimiter) return jsonResponse({ ok: false, error: 'service unavailable' }, 503);
  if (!isSameOriginRequest(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
  const topicId = params.id ?? '';
  if (!topicId) return jsonResponse({ ok: false, error: 'missing topic id' }, 400);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'invalid JSON' }, 400);
  }
  const result = await handleDraftTemperature({
    user: locals.user,
    topicId,
    body,
    db,
    rateLimiter,
    now: Date.now(),
    clientIp: clientIpFrom(request.headers),
  });
  return jsonResponse(result.json, result.status);
};
