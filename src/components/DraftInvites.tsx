// React island: the inviter's draft invites on /home. Creating an invite is
// client-only (the one-time link is emitted exactly once by the server and is
// shown here, never persisted). Withdraw and revoke are fetch-then-reload, the
// server-rendered list is the source of truth.
//
// Client bundle: only client-safe imports, row types come as types only.
import { useState } from 'react';
import { fetchWithTimeout } from '@/lib/http/fetchWithTimeout.js';
import { REVOKE_INVITE_CONFIRM } from '@/lib/forum/draftInviteRevoke.js';
import { CopyButton } from '@/components/CopyButton.tsx';
import { formatEpochDate } from '@/lib/governance/view.js';
import type { DraftInviteView } from '@/lib/db/draftInviteHome.js';

interface Props {
  invites: DraftInviteView[];
  canCreate: boolean;
  /** At most this many open invites per inviter. */
  maxOpen: number;
}

type CreateState =
  | { status: 'idle' }
  | { status: 'creating' }
  | { status: 'created'; url: string; expiresAt: number }
  | { status: 'error'; message: string };

function friendlyError(error: string | undefined): string {
  const e = (error ?? '').toLowerCase();
  if (e.includes('limit reached')) return 'You already have the most open invites. Withdraw or revoke one to create another.';
  if (e.includes('registration has ended')) return 'Your DRep registration has ended, so you cannot create invites.';
  if (e.includes('rate_limited')) return 'Too many attempts. Please wait a bit and try again.';
  if (e.includes('unauthorized') || e.includes('forbidden')) return 'Please sign in again.';
  return 'Could not create an invite. Please try again.';
}

function rowText(i: DraftInviteView): { title: string; meta: string } {
  switch (i.status) {
    case 'pending':
      return { title: 'Link not used yet', meta: `Link valid until ${formatEpochDate(i.expiresAt)}` };
    case 'active':
      return {
        title: 'Link redeemed, no draft yet',
        meta: `${i.redeemedAt !== null ? `Redeemed ${formatEpochDate(i.redeemedAt)}, ` : ''}draft due by ${formatEpochDate(i.expiresAt)}`,
      };
    case 'used': {
      const by = i.inviteeName ? `Opened by ${i.inviteeName}` : 'Opened';
      return {
        title: i.draftTitle ?? 'Draft opened',
        meta: i.usedAt !== null ? `${by} on ${formatEpochDate(i.usedAt)}` : by,
      };
    }
    default:
      return { title: 'Invite withdrawn', meta: i.revokedAt !== null ? formatEpochDate(i.revokedAt) : '' };
  }
}

export default function DraftInvites({ invites, canCreate, maxOpen }: Props) {
  const [create, setCreate] = useState<CreateState>({ status: 'idle' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const open = invites.filter((i) => i.status === 'pending' || i.status === 'active').length;
  const atLimit = open >= maxOpen;

  async function createInvite() {
    setActionError(null);
    setCreate({ status: 'creating' });
    try {
      const res = await fetchWithTimeout('/api/auth/draft-invite/invite', { method: 'POST' });
      const data = (await res.json().catch(() => null)) as { inviteUrl?: string; expiresAt?: number; error?: string } | null;
      if (!res.ok || !data?.inviteUrl || !data.expiresAt) {
        setCreate({ status: 'error', message: friendlyError(data?.error) });
        return;
      }
      setCreate({ status: 'created', url: `${window.location.origin}${data.inviteUrl}`, expiresAt: data.expiresAt });
    } catch {
      setCreate({ status: 'error', message: 'Could not create an invite. Please try again.' });
    }
  }

  async function post(path: string, inviteId: string) {
    setActionError(null);
    setBusyId(inviteId);
    try {
      const res = await fetchWithTimeout(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inviteId }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      setActionError('That did not work. Please try again.');
    } catch {
      setActionError('That did not work. Please try again.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="pa">
      {canCreate && (
        <div className="pa__head">
          <div className="pa__headtext">
            <p className="pa__note">
              An invite only means you let this person open a draft. It says nothing about whether you support the proposal. Up to {maxOpen} open invites at a time.
            </p>
          </div>
          <div className="pa__headactions">
            <button
              type="button"
              className="btn btn-secondary pa__btn"
              disabled={atLimit || create.status === 'creating'}
              onClick={() => void createInvite()}
            >
              {create.status === 'creating' ? 'Creating invite...' : 'Invite someone to draft'}
            </button>
          </div>
        </div>
      )}

      {create.status === 'created' && (
        <div className="callout callout--success pa__callout" role="status">
          <div className="callout__body">
            <div className="pa__invite">
              <span className="pa__inviteurl">{create.url}</span>
              <CopyButton value={create.url} label="Copy invite link" />
            </div>
            <p className="pa__invitehint">
              Shown only once. Valid until {formatEpochDate(create.expiresAt)}, single use. <a href="/help/get-feedback-on-a-proposal/#no-governance-role-yet">Share it over a private channel.</a>
            </p>
          </div>
        </div>
      )}

      {create.status === 'error' && (
        <div className="callout callout--error pa__callout" role="alert">
          <div className="callout__body">{create.message}</div>
        </div>
      )}

      {actionError && (
        <p role="alert" className="pa__error">
          {actionError}
        </p>
      )}

      {invites.length > 0 && (
        <ul className="pa__grants">
          {invites.map((i) => {
            const { title, meta } = rowText(i);
            return (
              <li key={i.id} className="nset__row pa__grant">
                <div className="nset__rowtext">
                  <p className="nset__rowtitle">{i.draftHref ? <a href={i.draftHref}>{title}</a> : title}</p>
                  {meta && <p className="nset__rowmeta">{meta}</p>}
                </div>
                <div className="nset__rowactions">
                  {i.status === 'pending' && (
                    <button
                      type="button"
                      className="btn btn-secondary pa__btn"
                      disabled={busyId === i.id}
                      onClick={() => void post('/api/auth/draft-invite/withdraw', i.id)}
                    >
                      Withdraw
                    </button>
                  )}
                  {(i.status === 'active' || i.status === 'used') && (
                    <button
                      type="button"
                      className="btn btn-secondary pa__btn"
                      disabled={busyId === i.id}
                      onClick={() => {
                        if (!window.confirm(REVOKE_INVITE_CONFIRM)) return;
                        void post('/api/auth/draft-invite/revoke', i.id);
                      }}
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
