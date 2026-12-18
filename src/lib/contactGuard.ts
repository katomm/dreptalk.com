/// <reference types="@cloudflare/workers-types" />
// Bot checks for the contact form on top of the honeypot and the per-IP rate
// limit: a signed fill-time token and a Cloudflare Turnstile challenge.
//
// Fill-time token: the page stamps every rendered form with the render time and
// an HMAC over it. A submission that arrives faster than a person can fill in
// the form is a script. The HMAC key is the Turnstile secret, so the check needs
// no secret of its own and the token never leaves the server unsigned.
//
// Turnstile: the widget on the page puts a single-use token into the form,
// which the server redeems once at Cloudflare's siteverify endpoint.

import { fromBase64Url, toBase64Url } from './crypto/base64url.js';

/** Hidden field that carries the signed render time. */
export const CONTACT_ISSUED_FIELD = 'issued';
/** Field the Turnstile widget fills in with its token. */
export const TURNSTILE_RESPONSE_FIELD = 'cf-turnstile-response';
/** Action name set on the widget, so the Turnstile analytics show where a challenge ran. */
export const TURNSTILE_ACTION = 'contact';

// Nobody types an email address and a message in under three seconds, even
// with autofill. A day is long enough for a tab left open over lunch.
export const MIN_FILL_MS = 3_000;
export const MAX_FILL_MS = 24 * 3_600_000;

/** Origin of the widget script, its challenge frame and siteverify. */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
const SITEVERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;
const SITEVERIFY_TIMEOUT_MS = 10_000;
const TOKEN_DOMAIN = 'dreptalk-contact-issued:';

const encoder = new TextEncoder();

function signedMessage(issued: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(TOKEN_DOMAIN + issued);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** Signs a render time. The result goes into the form as CONTACT_ISSUED_FIELD. */
export async function issueFillToken(secret: string, now: number): Promise<string> {
  const issued = String(Math.floor(now));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), signedMessage(issued));
  return `${issued}.${toBase64Url(new Uint8Array(sig))}`;
}

export type FillCheck = 'ok' | 'too_fast' | 'expired';

/**
 * Checks a fill-time token. 'expired' covers a missing, malformed or forged
 * token as well as one older than MAX_FILL_MS (or from the future): either
 * way the person only has to send the form again.
 */
export async function checkFillToken(token: string, secret: string, now: number): Promise<FillCheck> {
  const match = /^(\d{1,16})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return 'expired';
  const [, issued, sig] = match;
  // The pattern admits only base64url characters, so decoding cannot throw.
  const genuine = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64Url(sig), signedMessage(issued));
  if (!genuine) return 'expired';
  const elapsed = now - Number(issued);
  if (elapsed < 0 || elapsed > MAX_FILL_MS) return 'expired';
  if (elapsed < MIN_FILL_MS) return 'too_fast';
  return 'ok';
}

/**
 * Redeems a Turnstile token at siteverify. True only for a successful check.
 * The site key is used by this form alone, so the action is not checked (the
 * test keys used in local dev answer without one). A network or parse failure counts as a failed
 * check, so an outage blocks the form rather than letting everything through.
 */
export async function verifyTurnstile(
  token: string,
  secret: string,
  clientIp: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  // Turnstile tokens are at most 2048 characters.
  if (!token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (clientIp) body.set('remoteip', clientIp);
  try {
    // Bounded, so a stalled siteverify cannot hold the submission open.
    const res = await fetchFn(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS) });
    if (!res.ok) {
      console.error('contact form: siteverify answered', res.status);
      return false;
    }
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (err) {
    console.error('contact form: siteverify failed', err instanceof Error ? err.message : err);
    return false;
  }
}
