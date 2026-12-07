// React island of a DRep group page. It reads the session's view from a session aware route, so
// the page around it stays cacheable, and lists the group actions in progress. Everything a signed
// in DRep can do here lives in the panel, which is loaded only for a session, so an anonymous
// visitor does not download the group library or the transaction builder. With `?invite` in the
// address it also fills the invite box at the top of the page, the panel then shows the membership
// there, so joining keeps one code path.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardanoNetwork } from '@/lib/config/network.js';
import type { GroupProfileInput } from '@/lib/groups/profileDocs.js';
import { fetchWithTimeout } from '@/lib/http/fetchWithTimeout.js';
import { h3, JOIN_OPEN_NOTE, JOIN_PERMISSIONED_NOTE, ProgressLine, part } from './groupUi.js';
import { inviteLoginHref, inviteState, joinLoginHref } from './inviteState.js';

const GroupActionsPanel = lazy(() => import('./GroupActionsPanel.js'));

export interface PolicyView {
  hash: string;
  /** Display JSON of the native script. */
  json: string;
  keys: string[];
}

/** Shape returned by GET /api/groups/[id]/state. */
export interface GroupActionView {
  groupId: string;
  mode: 'open' | 'permissioned';
  status: 'active' | 'dissolved';
  seq: string;
  /** The server's wall clock slot when the state was read, the client clock may be off. */
  serverSlot: number;
  control: PolicyView;
  admission: PolicyView | null;
  /** Key hashes that resigned from the control and from the admission role. */
  resignedControl: string[];
  resignedAdmission: string[];
  /** DRep names by key hash. */
  names: Record<string, string>;
  activeKeyMembers: Array<{ drepId: string; keyHash: string; name: string | null }>;
  /** Every active member with its join, key and script DReps. */
  activeMembers: Array<{ joinId: string; drepId: string; name: string | null }>;
  pending: Array<{ joinId: string; drepId: string; name: string | null }>;
  openControl: { id: string | null } | null;
  /** Unresolved actions, those the session may open with what they do in words. `inputSpent`: a fee input was spent by another transaction, the action can no longer be submitted. */
  rows: Array<{ id: string | null; kind: string; status: string; inputSpent?: boolean; lines?: string[] }>;
  viewer: { keyHash: string | null; drepId: string | null; join: { joinId: string; state: 'pending' | 'active' } | null } | null;
  /** A session exists, also when it has no DRep or group key and so no viewer. */
  signedIn: boolean;
}

export interface GroupActionsProps {
  groupId: string;
  network: CardanoNetwork;
  /** The group's current profile, the policy editor starts from it. */
  profile?: GroupProfileInput | null;
  /** The name the page shows for the group, the invite box names it. */
  groupName: string;
  mode: 'open' | 'permissioned';
  /** The status the server page rendered, a closing group counted as dissolved. The invite box uses it while the state loads or after it failed. */
  pageStatus: 'active' | 'dissolved';
}

const INVITE_HEADING = (name: string) => `You are invited to join ${name}`;
const INVITE_CLOSED = 'This group no longer takes new members.';
const INVITE_NOT_DREP = 'Only DReps can join groups.';
const INVITE_LOGIN = 'Log in as a DRep';
const JOIN_HINT = { open: 'DReps can join this group.', permissioned: 'DReps can request to join this group.' } as const;
const JOIN_LOGIN = 'Log in as a DRep to join';

export default function GroupActions({ groupId, network, profile = null, groupName, mode, pageStatus }: GroupActionsProps) {
  // The state with the performance clock reading of when it arrived.
  const [loaded, setLoaded] = useState<'loading' | 'failed' | { v: GroupActionView; at: number }>('loading');
  // The invite box: set in an effect, so the server render and the first client render stay as without it.
  const [inviteBox, setInviteBox] = useState<HTMLElement | null>(null);
  // The element in the invite box the panel shows the membership in.
  const [membershipTarget, setMembershipTarget] = useState<HTMLElement | null>(null);

  const load = useCallback(async () => {
    // A failed read after a good one keeps the state shown, so a reload after an action does not
    // take away the panel with the outcome of that action.
    const fail = () => setLoaded((p) => (typeof p === 'object' ? p : 'failed'));
    try {
      const res = await fetchWithTimeout(`/api/groups/${groupId}/state`);
      if (res.ok) {
        const body = (await res.json()) as GroupActionView;
        setLoaded({ v: body, at: performance.now() });
      } else fail();
    } catch {
      fail();
    }
  }, [groupId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('invite')) setInviteBox(document.getElementById('group-invite'));
  }, []);

  const v = typeof loaded === 'object' ? loaded.v : null;
  const invite = inviteBox ? inviteState(v ?? (loaded as 'loading' | 'failed'), pageStatus) : null;
  const heading = <h2>{INVITE_HEADING(groupName)}</h2>;
  const inviteContent =
    invite === null || invite.kind === 'loading' ? null : (
      <section className="group-invite" aria-label="Invitation">
        {invite.kind === 'signed_out' && (
          <>
            {heading}
            <p>{mode === 'open' ? JOIN_OPEN_NOTE : JOIN_PERMISSIONED_NOTE}</p>
            <p>
              <a className="btn btn-primary" href={inviteLoginHref(groupId)}>
                {INVITE_LOGIN}
              </a>
            </p>
          </>
        )}
        {invite.kind === 'can_join' && heading}
        {invite.kind === 'closed' && <p>{INVITE_CLOSED}</p>}
        {invite.kind === 'not_drep' && <p>{INVITE_NOT_DREP}</p>}
        {invite.kind === 'in_progress' && (
          <ul className="group-invite__rows">
            {invite.rows.map((r, i) => (
              <li key={r.id ?? `row-${i}`}>
                <ProgressLine row={r} />
              </li>
            ))}
          </ul>
        )}
        {/* One element at one place for every kind with a membership, so a draft opened here keeps its outcome here after the reload. */}
        {(invite.kind === 'can_join' || invite.kind === 'in_progress' || invite.kind === 'member' || invite.kind === 'pending') && <div ref={setMembershipTarget} />}
      </section>
    );
  const invitePortal = inviteBox && inviteContent ? createPortal(inviteContent, inviteBox) : null;

  // The panel has something to offer only to a DRep on an active group, everyone else sees the actions in progress at most.
  const panel = v !== null && v.viewer !== null && v.status === 'active' && (v.viewer.drepId !== null || v.viewer.keyHash !== null);
  // The rows the invite box already lists stay out of the Manage list.
  const manageRows = loaded !== 'loading' && loaded !== 'failed' ? (invite?.kind === 'in_progress' ? loaded.v.rows.filter((r) => !invite.rows.includes(r)) : loaded.v.rows) : [];
  const manage =
    typeof loaded !== 'object' || (manageRows.length === 0 && !panel) ? null : (
      <section className="group-manage" aria-labelledby="group-manage-heading">
        <h2 id="group-manage-heading" className="group-manage__h">
          Manage
        </h2>
        <div className="group-manage__body">
          {manageRows.length > 0 && (
            <section aria-label="Group actions in progress" style={part}>
              <h3 style={h3}>In progress</h3>
              <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.25rem' }}>
                {manageRows.map((r, i) => (
                  <li key={r.id ?? `row-${i}`}>
                    <ProgressLine row={r} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {panel && loaded.v.viewer && (
            <Suspense fallback={null}>
              <GroupActionsPanel
                v={loaded.v}
                fetchedAt={loaded.at}
                network={network}
                profile={profile}
                reload={load}
                membershipTarget={inviteBox ? membershipTarget : null}
              />
            </Suspense>
          )}
        </div>
      </section>
    );

  // A signed out visitor on an active group learns that DReps can join, the invite box says it already on an invite link.
  const joinHint =
    v !== null && !v.signedIn && v.status === 'active' && pageStatus === 'active' && !inviteBox ? (
      <p className="group-join-hint">
        {JOIN_HINT[mode]} <a href={joinLoginHref(groupId)}>{JOIN_LOGIN}</a>
      </p>
    ) : null;

  return (
    <>
      {invitePortal}
      {joinHint}
      {manage}
    </>
  );
}
