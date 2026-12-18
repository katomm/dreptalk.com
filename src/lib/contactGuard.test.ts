// Fill-time token and the siteverify call of the contact form's bot checks.
import { describe, it, expect, vi } from 'vitest';
import { MAX_FILL_MS, MIN_FILL_MS, checkFillToken, issueFillToken, verifyTurnstile } from './contactGuard.js';

const SECRET = 'test-secret';
const T0 = 1_700_000_000_000;

describe('fill-time token', () => {
  it('accepts a token once the minimum fill time has passed', async () => {
    const token = await issueFillToken(SECRET, T0);
    expect(await checkFillToken(token, SECRET, T0 + MIN_FILL_MS)).toBe('ok');
    expect(await checkFillToken(token, SECRET, T0 + MAX_FILL_MS)).toBe('ok');
  });

  it('flags a submission faster than a person can fill in the form', async () => {
    const token = await issueFillToken(SECRET, T0);
    expect(await checkFillToken(token, SECRET, T0)).toBe('too_fast');
    expect(await checkFillToken(token, SECRET, T0 + MIN_FILL_MS - 1)).toBe('too_fast');
  });

  it('expires old tokens and tokens from the future', async () => {
    const token = await issueFillToken(SECRET, T0);
    expect(await checkFillToken(token, SECRET, T0 + MAX_FILL_MS + 1)).toBe('expired');
    expect(await checkFillToken(token, SECRET, T0 - 1)).toBe('expired');
  });

  it('rejects missing, malformed, forged and foreign tokens', async () => {
    const token = await issueFillToken(SECRET, T0);
    const later = T0 + 10_000;
    expect(await checkFillToken('', SECRET, later)).toBe('expired');
    expect(await checkFillToken('garbage', SECRET, later)).toBe('expired');
    // A backdated time under the original signature.
    const [, sig] = token.split('.');
    expect(await checkFillToken(`${T0 - 60_000}.${sig}`, SECRET, later)).toBe('expired');
    expect(await checkFillToken(token, 'other-secret', later)).toBe('expired');
  });
});

describe('verifyTurnstile', () => {
  function answering(body: unknown, status = 200) {
    return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  }

  it('posts secret, token and client IP and passes on success', async () => {
    const fetchFn = answering({ success: true });
    expect(await verifyTurnstile('tok', SECRET, '203.0.113.7', fetchFn as unknown as typeof fetch)).toBe(true);
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const body = init?.body as URLSearchParams;
    expect(body.get('secret')).toBe(SECRET);
    expect(body.get('response')).toBe('tok');
    expect(body.get('remoteip')).toBe('203.0.113.7');
  });

  it('leaves out an unknown client IP', async () => {
    const fetchFn = answering({ success: true });
    await verifyTurnstile('tok', SECRET, null, fetchFn as unknown as typeof fetch);
    const body = (fetchFn.mock.calls[0][1] as RequestInit).body as URLSearchParams;
    expect(body.has('remoteip')).toBe(false);
  });

  it('fails without a token, on a failed check, an error status or a network error', async () => {
    const ok = answering({ success: true });
    expect(await verifyTurnstile('', SECRET, null, ok as unknown as typeof fetch)).toBe(false);
    expect(ok).not.toHaveBeenCalled();

    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await verifyTurnstile('tok', SECRET, null, answering({ success: false }) as unknown as typeof fetch)).toBe(false);
    expect(await verifyTurnstile('tok', SECRET, null, answering({}, 500) as unknown as typeof fetch)).toBe(false);
    const down = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(await verifyTurnstile('tok', SECRET, null, down as unknown as typeof fetch)).toBe(false);
    errors.mockRestore();
  });
});
