import type { DelegatorFollowRow } from '@/lib/db/delegatorFollows.js';
import { expectationLive } from './expectation.js';
import { drepCredentialHexFromId } from '../cardano/identity.js';
import { defaultOptionByDrepId } from '../dreps/defaultOptions.js';

export type DelegationView =
  | { kind: 'no-follow' }
  | { kind: 'pending' }
  | { kind: 'drep'; drepId: string; staleError: boolean }
  | { kind: 'abstain'; staleError: boolean }
  | { kind: 'no_confidence'; staleError: boolean }
  | { kind: 'none'; staleError: boolean };

/** Derives the display state from the follow row. staleError = a refresh most
 *  recently failed (refresh_error_at set), but the baseline still stands; the
 *  component then shows a "last confirmed state" hint. */
export function resolveDelegationView(follow: DelegatorFollowRow | null): DelegationView {
  if (!follow) return { kind: 'no-follow' };
  if (follow.resolution_status !== 'resolved' || !follow.delegation_type) return { kind: 'pending' };
  const staleError = follow.refresh_error_at != null;
  if (follow.delegation_type === 'drep' && follow.drep_id) {
    return { kind: 'drep', drepId: follow.drep_id, staleError };
  }
  if (follow.delegation_type === 'abstain') return { kind: 'abstain', staleError };
  if (follow.delegation_type === 'no_confidence') return { kind: 'no_confidence', staleError };
  return { kind: 'none', staleError };
}

/**
 * The delegation a wallet submitted that the chain has not confirmed yet, or
 * null. A layer over the view rather than a state of its own: the row
 * underneath can be pending, none or an old drep follow, and all three still
 * need their own copy. Null once the resolved value equals the expectation or
 * the window has passed, so the page falls back to the chain by itself.
 */
export function resolveAwaiting(
  follow: DelegatorFollowRow | null,
  view: DelegationView,
  now: number,
): { drepId: string; txHash: string | null } | null {
  if (!follow?.expected_drep_id || !expectationLive(follow.expected_at, now)) return null;
  if (view.kind === 'drep' && view.drepId === follow.expected_drep_id) return null;
  // A predefined option is confirmed once the resolved type matches it. The
  // follow row keeps no drep_id for these, so the type is what to compare.
  const option = defaultOptionByDrepId(follow.expected_drep_id);
  if (option && view.kind === option.option) return null;
  return { drepId: follow.expected_drep_id, txHash: follow.expected_tx };
}

/** The delegation states the "My DRep" page has something to report on. */
export type TrackedDelegation = 'drep' | 'abstain' | 'no_confidence';

/**
 * The tracked delegation behind a view, or null when there is nothing to report
 * on. Pending, missing and undelegated follows return null, and so does a drep
 * row without a drep_id (resolveDelegationView already reads that as none), so
 * an entry point to /my-drep/ never opens a page with nothing on it.
 */
export function trackedDelegationKind(view: DelegationView): TrackedDelegation | null {
  switch (view.kind) {
    case 'drep':
    case 'abstain':
    case 'no_confidence':
      return view.kind;
    default:
      return null;
  }
}

const RETIRED_STATUSES = new Set(['deregistered', 'retired']);

/**
 * Whether the raw Koios status means the registration has ended. Deliberately
 * narrower than `!active`, which also covers a DRep that merely went inactive by
 * not voting for the no-vote window and is still allowed to vote. Callers that
 * make a claim about what a DRep COULD have done must use this, not `!active`.
 */
export function isRetiredStatus(status: string): boolean {
  return RETIRED_STATUSES.has(status.toLowerCase());
}

/**
 * The 28-byte credential a delegation to this DRep targets: the stored Koios
 * `hex`, else derived from the id. Null when the DRep cannot receive one, which
 * includes a retired DRep.
 */
export function delegateCredentialHex(d: { drepId: string; hex: string | null; status: string }): string | null {
  return isRetiredStatus(d.status) ? null : (d.hex ?? drepCredentialHexFromId(d.drepId));
}

/** Status shown under the name of a DRep that is not active, null for an active one. */
export function offDutyLabel(d: { active: boolean; status: string }): 'Retired' | 'Inactive' | null {
  if (isRetiredStatus(d.status)) return 'Retired';
  return d.active ? null : 'Inactive';
}

/** English status hint for a drep follow, or null when active/normal.
 *  Follows the existing model (active boolean + raw Koios status). */
export function drepStatusHint(active: boolean, status: string): string | null {
  if (active) return null;
  if (isRetiredStatus(status)) {
    return 'This DRep has ended its registration. You should review your delegation.';
  }
  return 'This DRep is currently inactive and may not be participating in votes.';
}
