/// <reference types="@cloudflare/workers-types" />
// Testable handlers for draft invite redemption: a logged-out holder of a
// draft invite link proves their wallet with a CIP-8 signature, the invite
// turns active for their stake address and they get a session carrying the
// draft-author role. Astro routes in src/pages/api/auth/draft-invite/
// (challenge.ts, redeem.ts) are thin wrappers over the two handlers here,
// the same split as coProposerRedeem.ts.
//
// The client holds only the invite CODE. Both handlers resolve it to the
// invite id server-side and bind that id into the nonce domain
// (draftInviteRedeemDomain), which differs from the co-proposer domain, so a
// nonce issued for one invite kind never redeems the other.
import { issueNonce } from './nonce.js';
import { sessionGrantRoles } from './derivedRoles.js';
import { createSession, buildSessionCookie } from './session.js';
import { sessionDeviceLabel } from './deviceLabel.js';
import { sessionActivityHook } from './sessionActivity.js';
import { isValidCode, verifyInviteSignature, type InviteRedeemBody, type InviteSignatureDeps } from './inviteSignature.js';
import { lookupDraftInviteByCode, redeemDraftInvite } from '../db/draftInvites.js';
import { authorProfileHref, loadAuthorIdentity } from '../forum/author.js';
import { inviterLabel } from '../forum/draftInviteBadge.js';
import type { CardanoNetwork } from '../config/network.js';

/** Where a newcomer goes after a successful redemption. */
export const DRAFT_REDEEM_NEXT = '/c/proposal-drafts/';

/** Nonce domain a draft invite redemption proof must be signed under, bound to the resolved invite. */
export function draftInviteRedeemDomain(inviteId: string): string {
  return `draft_invite:${inviteId}`;
}

export interface DraftRedeemInviteView {
  /** "<role word> <name>", for example "DRep Alice". */
  inviterLabel: string;
  /** Profile link for DRep and SPO inviters, null for CC members and proposers. */
  inviterHref: string | null;
}

/** Resolves an invite code for the redeem page. Null for any unusable code. */
export async function loadDraftRedeemInvite(
  db: D1Database,
  code: string,
  opts?: { now?: number },
): Promise<DraftRedeemInviteView | null> {
  const invite = await lookupDraftInviteByCode(db, code, opts);
  if (!invite) return null;
  const identity = await loadAuthorIdentity(db, invite.inviterUserId);
  const linked = invite.inviterRole === 'drep' || invite.inviterRole === 'spo';
  return {
    inviterLabel: inviterLabel(invite.inviterRole, identity.displayName),
    inviterHref: linked ? authorProfileHref(identity) : null,
  };
}

// ---------------------------------------------------------------------------
// Challenge handler
// ---------------------------------------------------------------------------

export interface DraftRedeemChallengeInput {
  db: D1Database;
  code: string;
  /** Unix seconds. */
  now?: number;
}

export interface DraftRedeemChallengeResult {
  status: number;
  json: unknown;
}

/**
 * Resolves an invite code and issues a single-use nonce bound to that invite.
 * Unknown, redeemed and expired codes all return the same 404.
 */
export async function handleDraftRedeemChallenge(input: DraftRedeemChallengeInput): Promise<DraftRedeemChallengeResult> {
  try {
    const { db, code, now } = input;
    if (!isValidCode(code)) {
      return { status: 404, json: { ok: false, error: 'invite unavailable' } };
    }
    const invite = await lookupDraftInviteByCode(db, code, { now });
    if (!invite) {
      return { status: 404, json: { ok: false, error: 'invite unavailable' } };
    }
    const { payload } = await issueNonce(db, { domain: draftInviteRedeemDomain(invite.inviteId), now });
    return { status: 200, json: { payload } };
  } catch {
    return { status: 500, json: { ok: false, error: 'internal error' } };
  }
}

// ---------------------------------------------------------------------------
// Redeem handler
// ---------------------------------------------------------------------------

export interface RedeemDraftInviteInput {
  body: InviteRedeemBody;
  sessionKv: KVNamespace;
  db: D1Database;
  network: CardanoNetwork;
  /** Unix seconds. */
  now?: number;
  secure?: boolean;
  // Raw User-Agent of the redeeming device, kept only as a coarse session label.
  userAgent?: string | null;
}

export type RedeemDraftInviteDeps = InviteSignatureDeps;

export interface RedeemDraftInviteResult {
  status: number;
  json: unknown;
  setCookie?: string;
}

/**
 * Full draft invite redemption, fail closed. Validation runs in
 * verifyInviteSignature (400, 410, 401, 401, 401), then the atomic claim
 * (409 invite_unused, 400 self, 410 unavailable), then the session mint.
 * Never throws, an unexpected error is a generic 500.
 */
export async function handleRedeemDraftInvite(
  input: RedeemDraftInviteInput,
  deps?: RedeemDraftInviteDeps,
): Promise<RedeemDraftInviteResult> {
  try {
    return await handleRedeemDraftInviteInternal(input, deps);
  } catch {
    // Includes a session-mint failure after the claim committed. The invite
    // stays active and a normal sign-in later derives draft-author from it.
    return { status: 500, json: { ok: false, error: 'internal error' } };
  }
}

async function handleRedeemDraftInviteInternal(
  input: RedeemDraftInviteInput,
  deps?: RedeemDraftInviteDeps,
): Promise<RedeemDraftInviteResult> {
  const { body, db, sessionKv, network, now, secure } = input;
  const nowSec = Math.floor(now ?? Date.now() / 1000);

  const verified = await verifyInviteSignature(
    {
      body,
      db,
      network,
      nowSec,
      domain: draftInviteRedeemDomain,
      lookup: async (code) => {
        const invite = await lookupDraftInviteByCode(db, code, { now: nowSec });
        return invite ? { inviteId: invite.inviteId } : null;
      },
    },
    deps,
  );
  if (!verified.ok) {
    return { status: verified.status, json: { ok: false, error: verified.error } };
  }
  const { user, stakeAddr, displayName } = verified;

  // Atomic claim. The one-active-per-stake-address index and the inviter
  // guards in the UPDATE are the real enforcement, the reason maps the case.
  const res = await redeemDraftInvite(db, {
    inviteId: verified.inviteId,
    inviteeUserId: user.id,
    inviteeStakeAddr: stakeAddr,
    displayName,
    now: nowSec,
  });
  if (!res.ok) {
    if (res.reason === 'invite_unused') {
      return { status: 409, json: { ok: false, error: 'invite_unused' } };
    }
    if (res.reason === 'self') {
      return { status: 400, json: { ok: false, error: 'cannot invite yourself' } };
    }
    return { status: 410, json: { ok: false, error: 'invite unavailable' } };
  }

  // Only a stake-key signature backs this session, so it is member capped with
  // no drepId, like the delegator door. Writer roles need the writer door,
  // which revalidates them on-chain. The claim just committed, so draft-author
  // is among the derived roles, and an active co-proposer grant stays.
  const roles = await sessionGrantRoles(db, user.id, ['member'], nowSec);

  const token = await createSession(
    sessionKv,
    { id: user.id, roles, drepId: null },
    { now: nowSec, onCreate: sessionActivityHook(db), label: sessionDeviceLabel(input.userAgent) },
  );

  return {
    status: 200,
    json: { ok: true, next: DRAFT_REDEEM_NEXT },
    setCookie: buildSessionCookie(token, { secure }),
  };
}
