// Workers-runtime tests for draft invite redemption. Same fixture and nonce
// strategy as coProposerRedeem.workers.test.ts: the CIP-8 stake-key vector
// signs a fixed payload, so tests inject a single-use, domain-scoped
// consumeNonceForDomain override. The override only accepts the domain it was
// issued for, which is what the domain separation test relies on.

import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import vectors from './__fixtures__/cip8-vectors.json';
import {
  draftInviteRedeemDomain,
  handleDraftRedeemChallenge,
  handleRedeemDraftInvite,
  loadDraftRedeemInvite,
} from './draftInviteRedeem.js';
import { grantRedeemDomain, handleRedeemGrant } from './coProposerRedeem.js';
import { createDraftInvite, type InviterRole } from '../db/draftInvites.js';
import { createGrantInvite } from '../db/proposerGrants.js';
import { upsertUserFromAuth } from '../db/users.js';
import { getSession } from './session.js';
import { handleVerify } from './handlers.js';
import { handleLinkStake } from './linkStake.js';
import { makeCoseSignature, type6Address } from './__fixtures__/makeCose.js';

const db = () => env.DB as D1Database;
const NOW = 1_700_000_000;

const stakeVector = vectors.vectors.find((v) => v.label === 'stake-key-valid')!;
const STAKE_ADDR = stakeVector.expectedStakeAddress;
const FIXTURE_PAYLOAD = stakeVector.payloadUtf8;

let seq = 0;
function nextId(): string {
  seq += 1;
  return `${NOW}-${seq}`;
}

/** Creates an inviter account and a pending draft invite. */
async function makeDraftInvite(opts?: { inviterStakeAddr?: string; inviterRole?: InviterRole; now?: number }) {
  const inviterStakeAddr = opts?.inviterStakeAddr ?? `stake_test1-inviter-${nextId()}`;
  const inviter = await upsertUserFromAuth(db(), { stakeAddr: inviterStakeAddr, roles: [], now: NOW });
  const invite = await createDraftInvite(db(), {
    inviterUserId: inviter.id,
    inviterRole: opts?.inviterRole ?? 'drep',
    inviterStakeAddr,
    now: opts?.now ?? NOW,
  });
  if (!invite) throw new Error('makeDraftInvite: createDraftInvite returned null');
  return { inviterUserId: inviter.id, inviterStakeAddr, ...invite };
}

/** Single-use, domain-scoped nonce override. */
function nonceFor(domain: string) {
  let used = false;
  return async (_db: D1Database, payloadArg: string, domainArg: string): Promise<boolean> => {
    if (domainArg !== domain || payloadArg !== FIXTURE_PAYLOAD || used) return false;
    used = true;
    return true;
  };
}

async function redeem(code: string, opts?: { nonceDomain?: string; now?: number; inviteId?: string }) {
  return handleRedeemDraftInvite(
    {
      db: db(),
      sessionKv: env.SESSIONS,
      network: 'preprod',
      now: opts?.now ?? NOW,
      secure: false,
      body: {
        code,
        payload: FIXTURE_PAYLOAD,
        signatureHex: stakeVector.signatureHex,
        keyHex: stakeVector.keyHex,
        displayName: 'Newcomer Nia',
      },
    },
    { consumeNonceForDomain: nonceFor(opts?.nonceDomain ?? draftInviteRedeemDomain(opts?.inviteId ?? '')) },
  );
}

async function sessionOf(setCookie: string | undefined) {
  const token = /dreptalk_session=([^;]+)/.exec(setCookie ?? '')![1];
  return getSession(env.SESSIONS, token, { now: NOW });
}

async function sessionRoles(setCookie: string | undefined): Promise<string[]> {
  return (await sessionOf(setCookie))?.roles ?? [];
}

async function inviteStatus(inviteId: string): Promise<string | null> {
  const row = await db().prepare('SELECT status FROM draft_invites WHERE id = ?1').bind(inviteId).first<{ status: string }>();
  return row?.status ?? null;
}

describe('handleDraftRedeemChallenge', () => {
  it('404s for an unknown code', async () => {
    const result = await handleDraftRedeemChallenge({ db: db(), code: 'not-a-real-code', now: NOW });
    expect(result.status).toBe(404);
  });

  it('issues a payload bound to the draft invite domain', async () => {
    const invite = await makeDraftInvite();
    const result = await handleDraftRedeemChallenge({ db: db(), code: invite.inviteCode, now: NOW });
    expect(result.status).toBe(200);
    const { payload } = result.json as { payload: string };
    expect(payload).toMatch(new RegExp(`^dreptalk:draft_invite:${invite.inviteId}:[^:]+:\\d+$`));
  });
});

describe('handleRedeemDraftInvite', () => {
  it('redeem mints a session with draft-author', async () => {
    const invite = await makeDraftInvite();
    const result = await redeem(invite.inviteCode, { inviteId: invite.inviteId });

    expect(result.status).toBe(200);
    expect(result.json).toEqual({ ok: true, next: '/c/proposal-drafts/' });
    expect(await sessionRoles(result.setCookie)).toContain('draft-author');
    expect(await inviteStatus(invite.inviteId)).toBe('active');
  });

  it('redeem by a linked DRep account mints a member session without drep', async () => {
    const drep = await drepDoorLogin('draft-drep-1');
    const link = await handleLinkStake(
      {
        db: db(),
        userId: drep.id,
        body: { payload: FIXTURE_PAYLOAD, signatureHex: stakeVector.signatureHex, keyHex: stakeVector.keyHex },
        network: 'preprod',
        now: NOW,
      },
      { consumeNonceForDomain: nonceFor(`link_stake:${drep.id}`) },
    );
    expect(link.status).toBe(200);

    const invite = await makeDraftInvite();
    const result = await redeem(invite.inviteCode, { inviteId: invite.inviteId });
    expect(result.status).toBe(200);
    const session = await sessionOf(result.setCookie);
    expect(session?.roles).toEqual(['draft-author']);
    expect(session?.drepId).toBeNull();
  });

  it('redeem never carries writer roles from the users row', async () => {
    await db()
      .prepare(
        `INSERT INTO users (id, drep_id, stake_addr, is_drep, is_spo, is_cc, created_at, last_verified_at)
         VALUES (?1, ?2, ?3, 1, 1, 1, ?4, ?4)`,
      )
      .bind(`stale-writer-${nextId()}`, `drep1-stale-${nextId()}`, STAKE_ADDR, NOW)
      .run();
    const invite = await makeDraftInvite();
    const result = await redeem(invite.inviteCode, { inviteId: invite.inviteId });
    expect(result.status).toBe(200);
    const session = await sessionOf(result.setCookie);
    expect(session?.roles).not.toContain('drep');
    expect(session?.roles).not.toContain('spo');
    expect(session?.roles).not.toContain('cc');
    expect(session?.roles).toContain('draft-author');
    expect(session?.drepId).toBeNull();
  });

  it('inviter redeeming through another stake address of the same account returns 400', async () => {
    // The inviter account holds STAKE_ADDR, the invite snapshot names a different address.
    const inviter = await upsertUserFromAuth(db(), { stakeAddr: STAKE_ADDR, roles: [], now: NOW });
    const invite = await createDraftInvite(db(), {
      inviterUserId: inviter.id,
      inviterRole: 'drep',
      inviterStakeAddr: `stake_test1-other-${nextId()}`,
      now: NOW,
    });
    const result = await redeem(invite!.inviteCode, { inviteId: invite!.inviteId });
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ ok: false, error: 'cannot invite yourself' });
    expect(await inviteStatus(invite!.inviteId)).toBe('pending');
  });

  it('second invite returns 409 invite_unused', async () => {
    const first = await makeDraftInvite();
    expect((await redeem(first.inviteCode, { inviteId: first.inviteId })).status).toBe(200);

    const second = await makeDraftInvite();
    const result = await redeem(second.inviteCode, { inviteId: second.inviteId });
    expect(result.status).toBe(409);
    expect(result.json).toEqual({ ok: false, error: 'invite_unused' });
    expect(await inviteStatus(second.inviteId)).toBe('pending');
  });

  it('inviter redeeming returns 400', async () => {
    const invite = await makeDraftInvite({ inviterStakeAddr: STAKE_ADDR });
    const result = await redeem(invite.inviteCode, { inviteId: invite.inviteId });
    expect(result.status).toBe(400);
    expect(result.json).toEqual({ ok: false, error: 'cannot invite yourself' });
    expect(await inviteStatus(invite.inviteId)).toBe('pending');
  });

  it('expired code returns 410', async () => {
    const invite = await makeDraftInvite();
    const result = await redeem(invite.inviteCode, { inviteId: invite.inviteId, now: invite.expiresAt + 1 });
    expect(result.status).toBe(410);
    expect(result.json).toEqual({ ok: false, error: 'invite unavailable' });
  });

  it('nonce of the co-proposer domain is rejected', async () => {
    const invite = await makeDraftInvite();
    const result = await redeem(invite.inviteCode, { nonceDomain: grantRedeemDomain(invite.inviteId) });
    expect(result.status).toBe(401);
    expect(result.json).toEqual({ ok: false, error: 'invalid or expired nonce' });
    expect(await inviteStatus(invite.inviteId)).toBe('pending');
  });
});

describe('loadDraftRedeemInvite', () => {
  it('labels the inviter with role word and name', async () => {
    const invite = await makeDraftInvite({ inviterRole: 'cc' });
    await db().prepare('UPDATE users SET display_name = ?1 WHERE id = ?2').bind('Alice', invite.inviterUserId).run();
    const view = await loadDraftRedeemInvite(db(), invite.inviteCode, { now: NOW });
    expect(view).toEqual({ inviterLabel: 'CC member Alice', inviterHref: null });
  });

  it('returns null for an unknown code', async () => {
    expect(await loadDraftRedeemInvite(db(), 'nope', { now: NOW })).toBeNull();
  });
});

describe('co-proposer redeem by a draft invite holder', () => {
  it('keeps draft-author next to co-proposer', async () => {
    const draft = await makeDraftInvite();
    expect((await redeem(draft.inviteCode, { inviteId: draft.inviteId })).status).toBe(200);

    const proposerStakeAddr = `stake_test1-proposer-${nextId()}`;
    const proposer = await upsertUserFromAuth(db(), { stakeAddr: proposerStakeAddr, roles: ['proposer'], now: NOW });
    const grant = await createGrantInvite(db(), {
      proposerUserId: proposer.id,
      proposerStakeAddr,
      govActionId: `${'a'.repeat(64)}#0`,
      teamLabel: null,
      now: NOW,
    });
    const result = await handleRedeemGrant(
      {
        db: db(),
        sessionKv: env.SESSIONS,
        network: 'preprod',
        now: NOW,
        secure: false,
        body: {
          code: grant!.inviteCode,
          payload: FIXTURE_PAYLOAD,
          signatureHex: stakeVector.signatureHex,
          keyHex: stakeVector.keyHex,
          displayName: 'Newcomer Nia',
        },
      },
      { consumeNonceForDomain: nonceFor(grantRedeemDomain(grant!.grantId)) },
    );
    expect(result.status).toBe(200);
    const roles = await sessionRoles(result.setCookie);
    expect(roles).toContain('co-proposer');
    expect(roles).toContain('draft-author');
  });
});

// ---------------------------------------------------------------------------
// DRep door login, as in coProposerRedeem.workers.test.ts
// ---------------------------------------------------------------------------

const DREP_SEED = new Uint8Array(32).fill(33);

/** Logs in through the DRep door with a fresh single-use nonce and returns the session user. */
async function drepDoorLogin(nonce: string): Promise<{ id: string; roles: string[] }> {
  const payload = `dreptalk:dreptalk.com:${nonce}:${NOW}`;
  const { keyHash } = makeCoseSignature({ seed: DREP_SEED, payload, addressBytes: new Uint8Array(28) });
  const cose = makeCoseSignature({ seed: DREP_SEED, payload, addressBytes: type6Address(keyHash, 'preprod') });
  let used = false;
  const result = await handleVerify(
    {
      body: { payload, signatureHex: cose.signatureHex, keyHex: cose.keyHex, role: 'drep' },
      sessionKv: env.SESSIONS,
      db: db(),
      koios: {
        drepInfo: async (id: string) => ({
          drep_id: id,
          hex: 'bb',
          has_script: false,
          drep_status: 'registered',
          active: true,
          deposit: '500000000',
          expires_epoch_no: null,
        }),
        accountInfo: async () => null,
        proposalsByReturnAddress: async () => [],
      },
      network: 'preprod',
      now: NOW,
      secure: false,
    },
    {
      consumeNonce: async (_d: D1Database, p: string) => {
        if (p !== payload || used) return false;
        used = true;
        return true;
      },
    },
  );
  expect(result.status).toBe(200);
  return (result.json as { user: { id: string; roles: string[] } }).user;
}
