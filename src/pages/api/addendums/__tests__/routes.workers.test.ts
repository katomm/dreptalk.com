import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { resolveNetwork } from '@/lib/config/network.js';
import {
  ADDENDUM_RATE_POLICIES,
  enforceAddendumPinGate,
  gateAddendumRequest,
} from '@/lib/addendums/apiGate.js';

function makeReq(
  url = 'https://preprod.dreptalk.com/api/addendums/prepare',
  headers: Record<string, string> = {},
) {
  return new Request(url, {
    method: 'POST',
    headers: {
      origin: 'https://preprod.dreptalk.com',
      ...headers,
    },
  });
}

describe('addendum API gate (Workers)', () => {
  it('returns 404 when addendums are disabled on mainnet', async () => {
    const res = await gateAddendumRequest(
      {
        request: makeReq('https://dreptalk.com/api/addendums/prepare', {
          origin: 'https://dreptalk.com',
        }),
        locals: { user: { id: 'u1', roles: [] } } as unknown as App.Locals,
      },
      ADDENDUM_RATE_POLICIES.prepare,
      { network: resolveNetwork('mainnet'), env },
    );
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(404);
  });

  it('enforces same-origin (403) and session authentication (401)', async () => {
    const crossOrigin = await gateAddendumRequest(
      {
        request: makeReq('https://preprod.dreptalk.com/api/addendums/prepare', {
          origin: 'https://evil.example',
        }),
        locals: { user: { id: 'u1', roles: [] } } as unknown as App.Locals,
      },
      ADDENDUM_RATE_POLICIES.prepare,
      { network: resolveNetwork('preprod'), env },
    );
    expect((crossOrigin as Response).status).toBe(403);

    const anon = await gateAddendumRequest(
      {
        request: makeReq(),
        locals: { user: null } as unknown as App.Locals,
      },
      ADDENDUM_RATE_POLICIES.prepare,
      { network: resolveNetwork('preprod'), env },
    );
    expect((anon as Response).status).toBe(401);
  });

  it('allows preprod authenticated same-origin requests and enforces pin budget', async () => {
    const preprod = resolveNetwork('preprod');
    const gate = await gateAddendumRequest(
      {
        request: makeReq(),
        locals: { user: { id: 'addendum-user-ok', roles: [] } } as unknown as App.Locals,
      },
      ADDENDUM_RATE_POLICIES.context,
      { network: preprod, env },
    );
    expect(gate).not.toBeInstanceOf(Response);

    const noJwt = await enforceAddendumPinGate({
      request: makeReq(),
      env: { ...env, PINATA_JWT: undefined },
      network: preprod,
      now: 1_750_000_000_000,
    });
    expect(noJwt).toMatchObject({ ok: false, status: 503 });

    const ip = '203.0.113.77';
    const envWithJwt = { ...env, PINATA_JWT: 'test-jwt' };
    for (let i = 0; i < 5; i++) {
      const ok = await enforceAddendumPinGate({
        request: makeReq('https://preprod.dreptalk.com/api/addendums/finalize', {
          'cf-connecting-ip': ip,
        }),
        env: envWithJwt,
        network: preprod,
        now: 1_750_000_000_000,
      });
      expect(ok.ok).toBe(true);
    }
    const overIp = await enforceAddendumPinGate({
      request: makeReq('https://preprod.dreptalk.com/api/addendums/finalize', {
        'cf-connecting-ip': ip,
      }),
      env: envWithJwt,
      network: preprod,
      now: 1_750_000_000_000,
    });
    expect(overIp).toMatchObject({ ok: false, status: 429, json: { error: 'pin_budget_ip' } });
  });
});
