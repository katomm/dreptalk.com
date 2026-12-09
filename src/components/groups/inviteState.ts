import { loginHref } from '@/lib/auth/postLoginDest.js';
import type { GroupActionView } from './GroupActions.js';

export type InviteRow = GroupActionView['rows'][number];
export type InviteState =
  | { kind: 'loading' }
  | { kind: 'closed' }
  | { kind: 'in_progress'; rows: InviteRow[] }
  | { kind: 'member' }
  | { kind: 'pending' }
  | { kind: 'can_join' }
  | { kind: 'not_drep' }
  | { kind: 'signed_out' };

/** The unresolved join and leave rows of the session, the panel and the invite box decide on the same set. */
export function ownOpenRows<R extends { kind: string; status: string }>(rows: R[]): R[] {
  return rows.filter((r) => (r.kind === 'group_join' || r.kind === 'group_leave') && r.status !== 'cancelled');
}

/** `load`: the state answer, `'loading'` while the fetch runs, `'failed'` after an error or a non-OK answer. `pageStatus`: the group status the server page rendered, `closing` counted as `'dissolved'`. */
export function inviteState(load: GroupActionView | 'loading' | 'failed', pageStatus: 'active' | 'dissolved'): InviteState {
  if (load === 'loading') return { kind: 'loading' };
  if (load === 'failed') return pageStatus === 'dissolved' ? { kind: 'closed' } : { kind: 'signed_out' };
  const v = load;
  if (v.status !== 'active') return { kind: 'closed' };
  const viewer = v.viewer;
  if (viewer?.drepId) {
    const open = ownOpenRows(v.rows);
    if (open.length > 0) return { kind: 'in_progress', rows: open };
  }
  if (viewer?.join?.state === 'active') return { kind: 'member' };
  if (viewer?.join?.state === 'pending') return { kind: 'pending' };
  if (viewer?.drepId) return { kind: 'can_join' };
  if (v.signedIn) return { kind: 'not_drep' };
  return { kind: 'signed_out' };
}

export function inviteHref(groupId: string): string {
  return `/groups/${groupId}/?invite`;
}

// The login with the wallet tab on DRep, back to the given group page afterwards.
const drepLoginHref = (next: string) => `${loginHref(next)}&role=drep`;

export function inviteLoginHref(groupId: string): string {
  return drepLoginHref(inviteHref(groupId));
}

export function joinLoginHref(groupId: string): string {
  return drepLoginHref(`/groups/${groupId}/`);
}
