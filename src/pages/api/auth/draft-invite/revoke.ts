// POST /api/auth/draft-invite/revoke: a signed-in inviter revokes an invite
// (own, or any for a moderator). Thin route: same-origin + signed-in gate +
// rate-limit + env wiring, all logic lives in handleRevokeDraftInvite (see
// draftInviteManage.ts).
import type { APIRoute } from 'astro';
import { jsonResponse, runtimeEnv } from '@/lib/api/response';
import { handleRevokeDraftInvite } from '@/lib/auth/draftInviteManage';
import { checkRate } from '@/lib/rate';
import { clientIpFrom } from '@/lib/http/clientIp';
import { isSameOriginRequest } from '@/lib/http/origin';

export const prerender = false;

const USER_RATE_MAX = 10;
const IP_RATE_MAX = 20;
const RATE_WINDOW_SEC = 600;
// Invite ids are crypto.randomUUID() output (36 chars). The cap leaves
// generous headroom above that length.
const MAX_INVITE_ID_LEN = 100;

export const POST: APIRoute = async ({ request, locals }) => {
  try {
    const user = (locals as App.Locals).user;
    if (!user) return jsonResponse({ error: 'unauthorized' }, 401);
    if (!isSameOriginRequest(request)) return jsonResponse({ error: 'forbidden' }, 403);

    const env = runtimeEnv(locals as App.Locals);
    const db = env.DB as D1Database | undefined;
    const rateLimiter = env.RATE_LIMITER;
    if (!db || !rateLimiter) return jsonResponse({ error: 'service unavailable' }, 503);

    const clientIp = clientIpFrom(request.headers);
    const now = Date.now();
    const [userAllowed, ipAllowed] = await Promise.all([
      checkRate(rateLimiter, `drinv:u:${user.id}`, { max: USER_RATE_MAX, windowSec: RATE_WINDOW_SEC, now }),
      checkRate(rateLimiter, `drinv:ip:${clientIp}`, { max: IP_RATE_MAX, windowSec: RATE_WINDOW_SEC, now }),
    ]);
    if (!userAllowed || !ipAllowed) return jsonResponse({ error: 'rate_limited' }, 429);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'invalid request' }, 400);
    }
    const inviteId = typeof (body as { inviteId?: unknown })?.inviteId === 'string' ? (body as { inviteId: string }).inviteId : '';
    if (inviteId.length === 0 || inviteId.length > MAX_INVITE_ID_LEN) {
      return jsonResponse({ error: 'invalid request' }, 400);
    }

    const sessions = env.SESSIONS as KVNamespace | undefined;
    const result = await handleRevokeDraftInvite({ db, user, inviteId, now: Math.floor(now / 1000), sessions });
    return jsonResponse(result.json, result.status);
  } catch {
    // Unexpected error (e.g. transient D1 or Durable Object RPC failure):
    // return a controlled 503 without leaking any internal detail.
    return jsonResponse({ error: 'service unavailable' }, 503);
  }
};
