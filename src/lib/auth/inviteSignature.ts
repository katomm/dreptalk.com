/// <reference types="@cloudflare/workers-types" />
// Shared wallet proof for invite redemption (co-proposer grants and draft
// invites). A logged-out invite holder signs a nonce with the reward address
// of their wallet. This module checks the request body, resolves the invite
// CODE server-side, consumes the nonce under a domain bound to the resolved
// invite id, verifies the CIP-8 signature and the reward-address header and
// finally resolves the account that owns the stake address.
//
// The client never supplies an invite id. Possession of the code is what
// gates redemption, and binding the resolved id into the nonce domain keeps a
// nonce from one invite (or one invite kind) from redeeming another.
import { consumeNonceForDomain } from './nonce.js';
import { verifyCip8 } from './cose.js';
import { checkRewardAddressHeader } from './handlers.js';
import { resolveDelegatorAccount } from './delegatorLogin.js';
import { isHex, sanitizeExternalText, MAX_PAYLOAD_LEN, MAX_KEY_HEX_LEN, MAX_SIG_HEX_LEN } from '../validation/input.js';
import { MAX_CO_PROPOSER_NAME } from './coProposerLimits.js';
import type { CardanoNetwork } from '../config/network.js';
import type { User } from '../db/users.js';

// Invite codes are randomToken() output (32 raw bytes as base64url, about 43
// chars). The cap is generous headroom, not a tight fit to the real length.
export const MAX_CODE_LEN = 64;
const CODE_RE = /^[A-Za-z0-9_-]+$/;

export function isValidCode(code: unknown): code is string {
  return typeof code === 'string' && code.length > 0 && code.length <= MAX_CODE_LEN && CODE_RE.test(code);
}

export interface InviteRedeemBody {
  code: string;
  payload: string;
  signatureHex: string;
  keyHex: string;
  displayName: string;
}

/** Injected dependencies. All fields optional, the defaults are the real implementations. */
export interface InviteSignatureDeps {
  consumeNonceForDomain?: (
    db: D1Database,
    payload: string,
    expectedDomain: string,
    opts?: { now?: number; maxAgeSec?: number },
  ) => Promise<boolean>;
}

export interface VerifyInviteSignatureInput {
  body: InviteRedeemBody;
  db: D1Database;
  network: CardanoNetwork;
  /** Unix seconds. */
  nowSec: number;
  /** Nonce domain for the resolved invite id. */
  domain: (inviteId: string) => string;
  /** Resolves a code to its pending, unexpired invite, or null. */
  lookup: (code: string) => Promise<{ inviteId: string } | null>;
}

export type VerifyInviteSignatureResult =
  | { ok: true; inviteId: string; stakeAddr: string; user: User; displayName: string }
  | { ok: false; status: number; error: string };

/**
 * Validation order matters and is exercised by the test suites: body
 * shape and bounds first (400, before any nonce consumption), then the code
 * lookup (410), then the nonce consume (401), then the CIP-8 verify (401),
 * then the reward-address header check (401), and only then the account
 * resolve. Throws only on unexpected internal errors, the callers catch them.
 */
export async function verifyInviteSignature(
  input: VerifyInviteSignatureInput,
  deps?: InviteSignatureDeps,
): Promise<VerifyInviteSignatureResult> {
  const { body, db, network, nowSec } = input;
  const consumeFn = deps?.consumeNonceForDomain ?? consumeNonceForDomain;

  // Step 1: validate body shape and bounds before any nonce consumption or D1 lookup.
  if (
    !body ||
    typeof body.code !== 'string' ||
    !isValidCode(body.code) ||
    typeof body.payload !== 'string' ||
    body.payload.length > MAX_PAYLOAD_LEN ||
    typeof body.signatureHex !== 'string' ||
    !isHex(body.signatureHex, MAX_SIG_HEX_LEN) ||
    typeof body.keyHex !== 'string' ||
    !isHex(body.keyHex, MAX_KEY_HEX_LEN) ||
    typeof body.displayName !== 'string'
  ) {
    return { ok: false, status: 400, error: 'invalid request' };
  }
  // Bound the raw trimmed length before sanitizing, so an overlong name is
  // rejected outright rather than silently truncated.
  const trimmedName = body.displayName.trim();
  if (trimmedName.length === 0 || trimmedName.length > MAX_CO_PROPOSER_NAME) {
    return { ok: false, status: 400, error: 'invalid request' };
  }
  const displayName = sanitizeExternalText(trimmedName, MAX_CO_PROPOSER_NAME);
  if (displayName.length === 0) {
    return { ok: false, status: 400, error: 'invalid request' };
  }

  // Step 1b: resolve the code server-side.
  const invite = await input.lookup(body.code);
  if (!invite) {
    return { ok: false, status: 410, error: 'invite unavailable' };
  }

  // Step 2: single-use nonce, bound to this exact resolved invite.
  const nonceValid = await consumeFn(db, body.payload, input.domain(invite.inviteId), { now: nowSec });
  if (!nonceValid) {
    return { ok: false, status: 401, error: 'invalid or expired nonce' };
  }

  // Step 3: verify the CIP-8 signature over the exact nonce payload.
  const verifyResult = await verifyCip8({
    signatureHex: body.signatureHex,
    keyHex: body.keyHex,
    expectedPayload: body.payload,
  });
  if (!verifyResult.ok || !verifyResult.pubKey || !verifyResult.addressBytes) {
    return { ok: false, status: 401, error: 'signature verification failed' };
  }

  // Step 4: reward-address header and network check, the same rule the
  // proposer and delegator login path applies to this exact kind of signature.
  const check = checkRewardAddressHeader(verifyResult.addressBytes, verifyResult.pubKey, network);
  if (!check.ok) {
    return { ok: false, status: 401, error: check.error };
  }
  const stakeAddr = check.stakeAddr;

  // Step 5: account routing, identical to delegator login: reuse an existing
  // account that already owns this stake address, else create a member row.
  const user = await resolveDelegatorAccount(db, stakeAddr, nowSec);

  return { ok: true, inviteId: invite.inviteId, stakeAddr, user, displayName };
}
