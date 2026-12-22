/// <reference types="@cloudflare/workers-types" />
// Testable handlers for co-proposer invite redemption: a logged-out holder of
// an invite link proves their wallet with a CIP-8 signature and becomes an
// active co-proposer with a session carrying the co-proposer role. Astro routes in
// src/pages/api/auth/co-proposer/*.ts are thin wrappers (rate-limit + env
// wiring) over the two functions here, mirroring handlers.ts's convention.
//
// Security shape: the client holds only the invite CODE, never a grantId. Both
// handlers resolve the code to a grantId server-side via lookupInviteByCode and
// bind that resolved id into the nonce domain (grantRedeemDomain). A caller
// that supplied a grantId directly (bypassing the code) could otherwise probe
// or race redemption of a grant it was never handed the invite link for;
// possession of the link is what gates redemption, not knowledge of the id.
import { issueNonce } from './nonce.js';
import { grantDoorRoles } from './roles.js';
import { sessionGrantRoles } from './derivedRoles.js';
import { governanceActionTitle } from '../governance/view.js';
import { lookupInviteByCode, redeemGrant } from '../db/proposerGrants.js';
import { createSession, buildSessionCookie } from './session.js';
import { sessionDeviceLabel } from './deviceLabel.js';
import { sessionActivityHook } from './sessionActivity.js';
import { isValidCode, verifyInviteSignature, type InviteRedeemBody, type InviteSignatureDeps } from './inviteSignature.js';
import type { CardanoNetwork } from '../config/network.js';
// Re-exported from a client-safe module so the redeem island can import the
// limit without dragging this server-only module into the client bundle.
import { MAX_CO_PROPOSER_NAME } from './coProposerLimits.js';

export { MAX_CO_PROPOSER_NAME };

export interface RedeemInviteView {
  proposerStakeAddr: string;
  govActionId: string;
  actionTitle: string;
  teamLabel: string | null;
}

/**
 * Resolves an invite code for the redeem page: who invited, which action
 * (title with a type plus short id fallback, so two untitled actions still
 * look different) and the optional team name. Null for any unusable code.
 */
export async function loadRedeemInvite(
  db: D1Database,
  code: string,
  opts?: { now?: number },
): Promise<RedeemInviteView | null> {
  const invite = await lookupInviteByCode(db, code, opts);
  if (!invite) return null;
  const action = await db
    .prepare('SELECT type, title FROM governance_actions WHERE id = ?1')
    .bind(invite.govActionId)
    .first<{ type: string; title: string | null }>();
  return {
    proposerStakeAddr: invite.proposerStakeAddr,
    govActionId: invite.govActionId,
    actionTitle: governanceActionTitle({ title: action?.title, type: action?.type, id: invite.govActionId }),
    teamLabel: invite.teamLabel,
  };
}

/** Nonce domain a redemption proof must be signed under, bound to the resolved grant. */
export function grantRedeemDomain(grantId: string): string {
  return `proposer_grant_redeem:${grantId}`;
}

// ---------------------------------------------------------------------------
// Challenge handler
// ---------------------------------------------------------------------------

export interface RedeemChallengeInput {
  db: D1Database;
  code: string;
  now?: number;
}

export interface RedeemChallengeResult {
  status: number;
  json: unknown;
}

/**
 * Resolves an invite code to its grant and issues a single-use nonce bound to
 * that grant. Returns 404 for any code that does not resolve to a pending,
 * unexpired invite (unknown, already redeemed, or expired all look alike to
 * the caller, so a probing attacker learns nothing about which case applied).
 */
export async function handleRedeemChallenge(input: RedeemChallengeInput): Promise<RedeemChallengeResult> {
  try {
    const { db, code, now } = input;
    if (!isValidCode(code)) {
      return { status: 404, json: { ok: false, error: 'invite unavailable' } };
    }
    const invite = await lookupInviteByCode(db, code, { now });
    if (!invite) {
      return { status: 404, json: { ok: false, error: 'invite unavailable' } };
    }
    const { payload } = await issueNonce(db, { domain: grantRedeemDomain(invite.grantId), now });
    return { status: 200, json: { payload } };
  } catch {
    // Unexpected internal error: fail closed with a generic 500.
    return { status: 500, json: { ok: false, error: 'internal error' } };
  }
}

// ---------------------------------------------------------------------------
// Redeem handler
// ---------------------------------------------------------------------------

export type RedeemGrantBody = InviteRedeemBody;

export interface RedeemGrantInput {
  body: RedeemGrantBody;
  sessionKv: KVNamespace;
  db: D1Database;
  network: CardanoNetwork;
  now?: number;
  secure?: boolean;
  // Raw User-Agent of the redeeming device, kept only as a coarse session label.
  userAgent?: string | null;
}

/** Injected dependencies for handleRedeemGrant. All fields optional, defaults are the real implementations. */
export type RedeemGrantDeps = InviteSignatureDeps;

export interface RedeemGrantResult {
  status: number;
  json: unknown;
  setCookie?: string;
}

/**
 * Full invite-redemption flow with fail-closed semantics (flow mirrors
 * handleVerify in handlers.ts). Returns a structured result (status + json +
 * optional Set-Cookie). Never throws to the caller; all failures are caught
 * and returned as a 4xx/5xx result.
 *
 * Validation order matters and is exercised by the test suite: body
 * shape/bounds first (400, before any nonce consumption), then the code
 * lookup (410), then the nonce consume (401), then the CIP-8 verify (401),
 * then the reward-address header check (401), and only then the account
 * resolve and the atomic grant claim.
 */
export async function handleRedeemGrant(input: RedeemGrantInput, deps?: RedeemGrantDeps): Promise<RedeemGrantResult> {
  try {
    return await handleRedeemGrantInternal(input, deps);
  } catch {
    // Unexpected internal error (including a session-mint failure after the
    // grant claim already committed): fail closed with a generic 500. The
    // grant itself stays active; recovering the stranded session is the
    // proposer-login fallback's job (out of scope here).
    return { status: 500, json: { ok: false, error: 'internal error' } };
  }
}

async function handleRedeemGrantInternal(input: RedeemGrantInput, deps?: RedeemGrantDeps): Promise<RedeemGrantResult> {
  const { body, db, sessionKv, network, now, secure } = input;
  const nowSec = Math.floor(now ?? Date.now() / 1000);

  // Steps 1 to 5 (body, code lookup, nonce, CIP-8, reward address, account)
  // live in verifyInviteSignature, shared with draft invite redemption.
  const verified = await verifyInviteSignature(
    {
      body,
      db,
      network,
      nowSec,
      domain: grantRedeemDomain,
      lookup: async (code) => {
        const invite = await lookupInviteByCode(db, code, { now: nowSec });
        return invite ? { inviteId: invite.grantId } : null;
      },
    },
    deps,
  );
  if (!verified.ok) {
    return { status: verified.status, json: { ok: false, error: verified.error } };
  }
  const { user, stakeAddr, displayName } = verified;

  // Step 6: atomic claim. The D1 partial unique index (one active mandate per
  // co stake key) and the proposer_stake_addr <> co_stake_addr guard are the
  // real enforcement; redeemGrant just reports which case applied.
  const res = await redeemGrant(db, {
    grantId: verified.inviteId,
    coUserId: user.id,
    coStakeAddr: stakeAddr,
    displayName,
    now: nowSec,
  });
  if (!res.ok) {
    if (res.reason === 'mandate_taken') {
      return { status: 409, json: { ok: false, error: 'mandate_taken' } };
    }
    if (res.reason === 'self') {
      return { status: 400, json: { ok: false, error: 'cannot invite yourself' } };
    }
    return { status: 410, json: { ok: false, error: 'invite unavailable' } };
  }

  // Step 7: the account's own roles plus the derived ones. The grant was just
  // claimed, so co-proposer is always among them, and a draft invite holder
  // keeps draft-author. proposer only comes from the user row itself, the
  // drep, spo and cc flags need the writer door's on-chain check.
  const roles = await sessionGrantRoles(db, user.id, grantDoorRoles(user, null), nowSec);

  // Step 8: mint the session and return it. If this throws, the outer catch
  // reports 500. The grant claim above already committed, so it stays active
  // for the login fallback to recover later.
  const token = await createSession(
    sessionKv,
    {
      id: user.id,
      roles,
      drepId: null,
    },
    { now: nowSec, onCreate: sessionActivityHook(db), label: sessionDeviceLabel(input.userAgent) },
  );

  return {
    status: 200,
    json: { ok: true, user: { id: user.id, roles } },
    setCookie: buildSessionCookie(token, { secure }),
  };
}
