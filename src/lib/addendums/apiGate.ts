import { currentNetwork, jsonResponse, runtimeEnv } from '../api/response.js';
import type { NetworkConfig } from '../config/network.js';
import { isoDate } from '../format/date.js';
import type { DedicatedGateway } from '../governance/metadata.js';
import { dedicatedGatewayFromEnv } from '../governance/metadata.js';
import { clientIpFrom, UNKNOWN_CLIENT_IP } from '../http/clientIp.js';
import { isSameOriginRequest } from '../http/origin.js';
import { checkRate } from '../rate.js';
import { addendumsAvailable } from './gate.js';

export interface AddendumGatePolicy {
  rateKey: string;
  rateMax: number;
  rateWindowSec: number;
}

export const ADDENDUM_RATE_POLICIES = {
  context: { rateKey: 'addendum-ctx', rateMax: 30, rateWindowSec: 60 },
  prepare: { rateKey: 'addendum-prep', rateMax: 10, rateWindowSec: 60 },
  finalize: { rateKey: 'addendum-fin', rateMax: 10, rateWindowSec: 60 },
} as const satisfies Record<string, AddendumGatePolicy>;

const ADDENDUM_PIN_BUDGET = { perIpMax: 5, globalMax: 10 };
const DAY_SEC = 86_400;

export interface AddendumGateResult {
  db: D1Database;
  env: Cloudflare.Env;
  network: NetworkConfig;
  userId: string;
  hasPinataJwt: boolean;
  gateway: DedicatedGateway | null;
}

/**
 * Shared gate for `/api/addendums/*` routes:
 * 1. Network feature gate (`404` when CIP-0185 addendums are disabled)
 * 2. Same-origin check (`403`)
 * 3. Authenticated user session (`401`)
 * 4. D1 and RATE_LIMITER bindings (`503`)
 * 5. Per-user sliding rate limit (`429`)
 */
export async function gateAddendumRequest(
  ctx: { request: Request; locals: App.Locals },
  policy: AddendumGatePolicy,
  deps?: { network?: NetworkConfig; env?: Cloudflare.Env; now?: number },
): Promise<Response | AddendumGateResult> {
  const net = deps?.network ?? currentNetwork();
  if (!addendumsAvailable(net.network)) {
    return jsonResponse({ error: 'not found' }, 404);
  }

  if (!isSameOriginRequest(ctx.request)) {
    return jsonResponse({ error: 'forbidden' }, 403);
  }

  const user = ctx.locals.user;
  if (!user) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const env = deps?.env ?? runtimeEnv(ctx.locals);
  const db = env.DB as D1Database | undefined;
  const rateLimiter = env.RATE_LIMITER;
  if (!db || !rateLimiter) {
    return jsonResponse({ error: 'service unavailable' }, 503);
  }

  const now = deps?.now ?? Date.now();
  let allowed: boolean;
  try {
    allowed = await checkRate(rateLimiter, `${policy.rateKey}:${user.id}`, {
      max: policy.rateMax,
      windowSec: policy.rateWindowSec,
      now,
    });
  } catch (err) {
    console.error('[addendums] rate limiter unavailable', err);
    return jsonResponse({ error: 'service unavailable' }, 503);
  }

  if (!allowed) {
    return jsonResponse({ error: 'rate_limited' }, 429);
  }

  const gateway = dedicatedGatewayFromEnv(env.PINATA_GATEWAY_URL, env.PINATA_GATEWAY_KEY);
  return {
    db,
    env,
    network: net,
    userId: user.id,
    hasPinataJwt: Boolean(env.PINATA_JWT),
    gateway,
  };
}

/**
 * Enforces Pinata JWT presence and daily per-IP / global pin budgets when
 * `hostMode === 'pinata'`. Called only after validation, signature verification,
 * and the authorship spam guard succeed so rejected requests never burn quota.
 */
export async function enforceAddendumPinGate(input: {
  request: Request;
  env: Cloudflare.Env;
  network: NetworkConfig;
  now?: number;
}): Promise<
  | { ok: true; jwt: string; groupId: string | undefined }
  | { ok: false; status: number; json: Record<string, unknown> }
> {
  const jwt = input.env.PINATA_JWT;
  if (!jwt) {
    return { ok: false, status: 503, json: { error: 'ipfs hosting unavailable' } };
  }

  const rateLimiter = input.env.RATE_LIMITER;
  if (!rateLimiter) {
    return { ok: false, status: 503, json: { error: 'service unavailable' } };
  }

  const now = input.now ?? Date.now();
  const day = isoDate(new Date(now));
  const ip = clientIpFrom(input.request.headers);

  const checks: Array<{ key: string; max: number; error: string; warn?: string }> = [];
  if (ip !== UNKNOWN_CLIENT_IP) {
    checks.push({
      key: `addendum-pin-ip:${ip}:${day}`,
      max: ADDENDUM_PIN_BUDGET.perIpMax,
      error: 'pin_budget_ip',
    });
  }
  checks.push({
    key: `addendum-pin-global:${input.network.network}:${day}`,
    max: ADDENDUM_PIN_BUDGET.globalMax,
    error: 'pin_budget_global',
    warn: `[addendums] global pin budget exhausted on ${input.network.network}`,
  });

  for (const check of checks) {
    let allowed: boolean;
    try {
      allowed = await checkRate(rateLimiter, check.key, {
        max: check.max,
        windowSec: DAY_SEC,
        now,
      });
    } catch (err) {
      console.error('[addendums] pin budget rate limiter error', err);
      return { ok: false, status: 503, json: { error: 'service unavailable' } };
    }
    if (!allowed) {
      if (check.warn) console.warn(check.warn);
      return { ok: false, status: 429, json: { error: check.error } };
    }
  }

  return {
    ok: true,
    jwt,
    groupId: input.env.PINATA_GOV_GROUP_ID || undefined,
  };
}
