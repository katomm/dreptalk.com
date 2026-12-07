// Client-side draft invite redemption. Same wallet-sign flow as the
// co-proposer redeem (see redeemCoProposer.ts), pointed at the draft invite
// endpoints. Client-safe: no server imports, so the island bundle stays clean.
import { redeemInviteWithWallet, friendlyRedeemError, type RedeemCoProposerResult } from './redeemCoProposer.js';
import type { WalletApi } from './walletLogin.js';
import type { CardanoNetwork } from '../config/network.js';

/** Fallback destination when the server names none. Matches DRAFT_REDEEM_NEXT on the server. */
export const DRAFT_REDEEM_DEST = '/c/proposal-drafts/';

const DRAFT_INVITE_ENDPOINTS = {
  challenge: '/api/auth/draft-invite/challenge',
  redeem: '/api/auth/draft-invite/redeem',
};

/** Runs the wallet-sign draft invite redemption. Never throws. */
export function redeemDraftInvite(
  api: WalletApi,
  network: CardanoNetwork,
  code: string,
  displayName: string,
  deps?: { fetchImpl?: typeof fetch },
): Promise<RedeemCoProposerResult> {
  return redeemInviteWithWallet(api, network, DRAFT_INVITE_ENDPOINTS, code, displayName, deps);
}

/** A same-site path to go to after redeeming, never an absolute or protocol-relative URL. */
export function draftRedeemDest(next: string | undefined): string {
  // Browsers read "/\host" like "//host", so a backslash after the slash is refused too.
  return next !== undefined && /^\/(?![/\\])/.test(next) ? next : DRAFT_REDEEM_DEST;
}

/** Maps the draft invite error codes to sentences, the rest to the shared co-proposer wording. */
export function friendlyDraftRedeemError(error: string | undefined, network: CardanoNetwork): string {
  const e = (error ?? '').toLowerCase();
  if (e.includes('invite unavailable')) {
    return 'This invite is no longer valid. Ask the person who invited you to send a new one.';
  }
  if (e.includes('invite_unused')) {
    return 'This wallet already holds an invite it has not used yet. Open your draft with that one first.';
  }
  return friendlyRedeemError(error, network);
}
