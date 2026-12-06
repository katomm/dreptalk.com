import { describe, expect, it } from 'vitest';
import { drepIdForCredential, groupIdString } from '@/lib/groups/ids.js';
import type { GroupActionView } from './GroupActions.js';
import { inviteHref, inviteLoginHref, inviteState } from './inviteState.js';

const key = (c: string) => c.repeat(56);
const A = key('a');
const C = key('c');
const drep = (k: string) => drepIdForCredential({ kind: 'key', hash: k });
const GID = groupIdString({ txHash: '10'.repeat(32), index: 0 });
const CAROL_JOIN = `${'30'.repeat(32)}#0`;

function view(o: Partial<GroupActionView> = {}): GroupActionView {
  return {
    groupId: GID,
    mode: 'permissioned',
    status: 'active',
    seq: '0',
    serverSlot: 1_000_000,
    control: { hash: 'h', json: {}, keys: [A] },
    admission: null,
    resignedControl: [],
    resignedAdmission: [],
    names: {},
    activeKeyMembers: [],
    activeMembers: [],
    pending: [],
    openControl: null,
    rows: [],
    viewer: null,
    signedIn: o.viewer != null,
    ...o,
  } as GroupActionView;
}

const viewer = (k: string, join: { joinId: string; state: 'pending' | 'active' } | null = null) => ({ keyHash: k, drepId: drep(k), join });

describe('inviteState', () => {
  it('loading', () => expect(inviteState('loading', 'active')).toEqual({ kind: 'loading' }));
  it('failed on an active page is signed_out', () => expect(inviteState('failed', 'active')).toEqual({ kind: 'signed_out' }));
  it('failed on a dissolved page is closed', () => expect(inviteState('failed', 'dissolved')).toEqual({ kind: 'closed' }));
  it('a dissolved group is closed', () => expect(inviteState(view({ status: 'dissolved', viewer: viewer(C) }), 'active')).toEqual({ kind: 'closed' }));
  it('an open join row is in_progress', () => {
    const row = { id: 'r1', kind: 'group_join', status: 'collecting', inputSpent: true };
    expect(inviteState(view({ viewer: viewer(C), rows: [row] }), 'active')).toEqual({ kind: 'in_progress', rows: [row] });
  });
  it('a cancelled row does not count', () => {
    expect(inviteState(view({ viewer: viewer(C), rows: [{ id: 'r1', kind: 'group_join', status: 'cancelled' }] }), 'active')).toEqual({ kind: 'can_join' });
  });
  it('an active join is member', () => {
    expect(inviteState(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'active' }) }), 'active')).toEqual({ kind: 'member' });
  });
  it('a pending join is pending', () => {
    expect(inviteState(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'pending' }) }), 'active')).toEqual({ kind: 'pending' });
  });
  it('a DRep without a join can_join', () => expect(inviteState(view({ viewer: viewer(C) }), 'active')).toEqual({ kind: 'can_join' }));
  it('a signed in non DRep viewer is not_drep', () => {
    expect(inviteState(view({ viewer: { keyHash: A, drepId: null, join: null }, signedIn: true }), 'active')).toEqual({ kind: 'not_drep' });
  });
  it('a session without a viewer is not_drep', () => expect(inviteState(view({ viewer: null, signedIn: true }), 'active')).toEqual({ kind: 'not_drep' }));
  it('no session is signed_out', () => expect(inviteState(view({ viewer: null, signedIn: false }), 'active')).toEqual({ kind: 'signed_out' }));
  it('builds the links', () => {
    expect(inviteHref(GID)).toBe(`/groups/${GID}/?invite`);
    expect(inviteLoginHref(GID)).toBe(`/login/?next=${encodeURIComponent(`/groups/${GID}/?invite`)}&role=drep`);
  });
});
