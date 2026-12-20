// POST /api/recap/delegation: a recap page reports a delegation it just
// submitted. Anonymous, so it is gated by same-origin and a per IP rate limit
// and only records the tx hash. The DRep sync confirms it on chain later
// (confirmRecapDelegations). Idempotent, a repeated hash is a no-op.
import type { APIRoute } from 'astro';
import { currentNetwork, jsonResponse, runtimeEnv } from '@/lib/api/response';
import { isRecapDelegationTarget, recordRecapDelegation, reportedSubmitTime } from '@/lib/recap/delegations';
import { checkRate } from '@/lib/rate';
import { clientIpFrom } from '@/lib/http/clientIp';
import { isSameOriginRequest } from '@/lib/http/origin';

export const prerender = false;

const IP_RATE_MAX = 20;
const RATE_WINDOW_SEC = 600;
const TX_HASH = /^[0-9a-f]{64}$/;
// Bech32 DRep ids only (CIP-129, as stored in the dreps table).
const DREP_ID = /^drep1[02-9ac-hj-np-z]{1,120}$/;

export const POST: APIRoute = async ({ request, locals }) => {
  try {
    if (!isSameOriginRequest(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);

    const env = runtimeEnv(locals as App.Locals);
    const db = env.DB as D1Database | undefined;
    const rateLimiter = env.RATE_LIMITER;
    if (!db || !rateLimiter) return jsonResponse({ ok: false, error: 'service unavailable' }, 503);

    const now = Date.now();
    // Checked before the body, so malformed attempts use up the budget too.
    const allowed = await checkRate(rateLimiter, `recapdel:ip:${clientIpFrom(request.headers)}`, {
      max: IP_RATE_MAX,
      windowSec: RATE_WINDOW_SEC,
      now,
    });
    if (!allowed) return jsonResponse({ ok: false, error: 'rate_limited' }, 429);

    const body = (await request.json().catch(() => null)) as {
      txHash?: unknown;
      drepId?: unknown;
      submittedAt?: unknown;
    } | null;
    const txHash = body?.txHash;
    const drepId = body?.drepId;
    if (typeof txHash !== 'string' || !TX_HASH.test(txHash)) return jsonResponse({ ok: false, error: 'bad_request' }, 400);
    if (typeof drepId !== 'string' || !DREP_ID.test(drepId) || !(await isRecapDelegationTarget(db, drepId))) {
      return jsonResponse({ ok: false, error: 'bad_request' }, 400);
    }

    // A retry sends the original submit time, so the chain window still fits.
    const submitted = reportedSubmitTime(body?.submittedAt, now);
    await recordRecapDelegation(db, { txHash, drepId, network: currentNetwork().network, now: submitted });
    return jsonResponse({ ok: true });
  } catch {
    return jsonResponse({ ok: false, error: 'service unavailable' }, 503);
  }
};
