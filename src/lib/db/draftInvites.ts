/// <reference types="@cloudflare/workers-types" />
// Draft invites: a DRep, SPO, CC member or proposer hands a newcomer a
// one-time link that lets them open one draft. Modeled on proposerGrants.ts:
// the code is stored hashed, the quota is counted inside the INSERT, the
// redeem claim is a single-winner UPDATE ... RETURNING.
//
// All times are unix seconds. "Valid active" always means status = 'active'
// AND expires_at > now, checked at read time, never left to the sweep.

import { GRANT_INVITE_TTL_SEC, randomToken, sha256Hex } from './proposerGrants.js';
import type { WRITER_ROLES } from '../auth/roles.js';

/** Draft deadline after redemption, in seconds (30 days). */
export const DRAFT_INVITE_DRAFT_TTL_SEC = 2_592_000;
/** Most pending-or-active invites one inviter may hold. */
export const MAX_OPEN_DRAFT_INVITES = 3;

export type DraftInviteStatus = 'pending' | 'active' | 'used' | 'revoked';
/** An inviter invites as one of their writer roles. */
export type InviterRole = (typeof WRITER_ROLES)[number];

export interface DraftInvite {
  id: string;
  inviter_user_id: string;
  inviter_role: InviterRole;
  inviter_stake_addr: string | null;
  invitee_user_id: string | null;
  invitee_stake_addr: string | null;
  status: DraftInviteStatus;
  topic_id: string | null;
  created_at: number;
  expires_at: number;
  redeemed_at: number | null;
  used_at: number | null;
  revoked_at: number | null;
}

// Columns making up DraftInvite. Excludes invite_code_hash, never returned.
const COLUMNS =
  'id, inviter_user_id, inviter_role, inviter_stake_addr, invitee_user_id, invitee_stake_addr, status, topic_id, created_at, expires_at, redeemed_at, used_at, revoked_at';

/**
 * Deletes expired pending and active rows. Names both statuses so used and
 * revoked rows, which carry the attribution, are never touched. Batch it
 * before every create and redeem so an expired active row cannot block the
 * unique index.
 */
export function sweepStmt(db: D1Database, now: number): D1PreparedStatement {
  return db
    .prepare(`DELETE FROM draft_invites WHERE status IN ('pending', 'active') AND expires_at <= ?1`)
    .bind(now);
}

/**
 * Creates a pending invite and returns the plain code, the only time it is
 * emitted. Returns null when the inviter already holds MAX_OPEN_DRAFT_INVITES
 * unexpired pending or active invites. The count sits inside the INSERT's own
 * SELECT, so concurrent creates cannot exceed the quota.
 */
export async function createDraftInvite(
  db: D1Database,
  args: { inviterUserId: string; inviterRole: InviterRole; inviterStakeAddr: string | null; now?: number },
): Promise<{ inviteId: string; inviteCode: string; expiresAt: number } | null> {
  const now = Math.floor(args.now ?? Date.now() / 1000);
  const inviteId = crypto.randomUUID();
  const inviteCode = randomToken();
  const codeHash = await sha256Hex(inviteCode);
  const expiresAt = now + GRANT_INVITE_TTL_SEC;

  const results = await db.batch([
    sweepStmt(db, now),
    db
      .prepare(
        `INSERT INTO draft_invites
           (id, inviter_user_id, inviter_role, inviter_stake_addr, invite_code_hash, status, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7
         WHERE (SELECT COUNT(*) FROM draft_invites
                 WHERE inviter_user_id = ?2 AND status IN ('pending', 'active') AND expires_at > ?6)
               < ${MAX_OPEN_DRAFT_INVITES}`,
      )
      .bind(inviteId, args.inviterUserId, args.inviterRole, args.inviterStakeAddr, codeHash, now, expiresAt),
  ]);
  if ((results[1]?.meta?.changes ?? 0) === 0) return null;
  return { inviteId, inviteCode, expiresAt };
}

/** Reads a pending, unexpired invite by its plain code. Null for unknown, redeemed and expired codes. */
export async function lookupDraftInviteByCode(
  db: D1Database,
  code: string,
  opts?: { now?: number },
): Promise<{
  inviteId: string;
  inviterUserId: string;
  inviterRole: InviterRole;
  inviterStakeAddr: string | null;
} | null> {
  const now = Math.floor(opts?.now ?? Date.now() / 1000);
  const codeHash = await sha256Hex(code);
  const row = await db
    .prepare(
      `SELECT id, inviter_user_id, inviter_role, inviter_stake_addr FROM draft_invites
        WHERE invite_code_hash = ?1 AND status = 'pending' AND expires_at > ?2`,
    )
    .bind(codeHash, now)
    .first<{ id: string; inviter_user_id: string; inviter_role: InviterRole; inviter_stake_addr: string | null }>();
  return row === null
    ? null
    : {
        inviteId: row.id,
        inviterUserId: row.inviter_user_id,
        inviterRole: row.inviter_role,
        inviterStakeAddr: row.inviter_stake_addr,
      };
}

/**
 * Redeems a pending invite: sets the invitee, status active and the 30 day
 * draft deadline in one statement. Refuses the inviter (by user id or stake
 * address) with 'self', and an invitee who already holds a valid active invite
 * with 'invite_unused'. A UNIQUE hit from a raced redeem also returns
 * 'invite_unused' and leaves the losing pending row in place. Fills an empty
 * users.display_name in the same batch, only when the claim won.
 */
export async function redeemDraftInvite(
  db: D1Database,
  args: { inviteId: string; inviteeUserId: string; inviteeStakeAddr: string; displayName: string; now?: number },
): Promise<{ ok: true } | { ok: false; reason: 'unavailable' | 'self' | 'invite_unused' }> {
  const now = Math.floor(args.now ?? Date.now() / 1000);

  // Both preflight reads run at once, 'self' still wins over 'invite_unused'.
  const [own, open] = await Promise.all([
    db
      .prepare(`SELECT inviter_user_id, inviter_stake_addr FROM draft_invites WHERE id = ?1`)
      .bind(args.inviteId)
      .first<{ inviter_user_id: string; inviter_stake_addr: string | null }>(),
    db
      .prepare(
        `SELECT 1 FROM draft_invites
          WHERE invitee_stake_addr = ?1 AND status = 'active' AND expires_at > ?2 LIMIT 1`,
      )
      .bind(args.inviteeStakeAddr, now)
      .first(),
  ]);
  if (
    own &&
    (own.inviter_user_id === args.inviteeUserId ||
      (own.inviter_stake_addr !== null && own.inviter_stake_addr === args.inviteeStakeAddr))
  ) {
    return { ok: false, reason: 'self' };
  }
  if (open) return { ok: false, reason: 'invite_unused' };

  try {
    const results = await db.batch([
      sweepStmt(db, now),
      db
        .prepare(
          `UPDATE draft_invites
              SET status = 'active', invitee_user_id = ?1, invitee_stake_addr = ?2,
                  redeemed_at = ?3, expires_at = ?3 + ${DRAFT_INVITE_DRAFT_TTL_SEC}
            WHERE id = ?4 AND status = 'pending' AND expires_at > ?3
              AND (inviter_stake_addr IS NULL OR inviter_stake_addr <> ?2)
              AND inviter_user_id <> ?1
            RETURNING id`,
        )
        .bind(args.inviteeUserId, args.inviteeStakeAddr, now, args.inviteId),
      // Fills only an empty name, and only when the claim above won.
      db
        .prepare(
          `UPDATE users SET display_name = ?1
            WHERE id = ?2 AND (display_name IS NULL OR display_name = '')
              AND EXISTS (SELECT 1 FROM draft_invites
                           WHERE id = ?3 AND status = 'active' AND invitee_user_id = ?2 AND redeemed_at = ?4)`,
        )
        .bind(args.displayName, args.inviteeUserId, args.inviteId, now),
    ]);
    if (!results[1]?.results?.[0]) return { ok: false, reason: 'unavailable' };
    return { ok: true };
  } catch (err) {
    // The one-active-per-stake-address index aborted the batch (two codes
    // redeemed at once). The pending row stays so the inviter can reuse it.
    if (String(err).includes('UNIQUE')) return { ok: false, reason: 'invite_unused' };
    throw err;
  }
}

/** The user's invite that is active and not past its deadline, or null. */
export async function getValidActiveInvite(db: D1Database, userId: string, now: number): Promise<DraftInvite | null> {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM draft_invites
        WHERE invitee_user_id = ?1 AND status = 'active' AND expires_at > ?2
        ORDER BY redeemed_at DESC LIMIT 1`,
    )
    .bind(userId, now)
    .first<DraftInvite>();
}

/** True for a valid active invite or any used invite of this user as invitee. */
export async function hasDraftAuthorInvite(db: D1Database, userId: string, now: number): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM draft_invites
        WHERE invitee_user_id = ?1
          AND (status = 'used' OR (status = 'active' AND expires_at > ?2)) LIMIT 1`,
    )
    .bind(userId, now)
    .first();
  return row !== null;
}

/** Invite `inviteId` when `userId` is its invitee and it is used (not revoked), else null. */
export async function getUsedInviteOf(db: D1Database, inviteId: string, userId: string): Promise<DraftInvite | null> {
  return db
    .prepare(`SELECT ${COLUMNS} FROM draft_invites WHERE id = ?1 AND invitee_user_id = ?2 AND status = 'used'`)
    .bind(inviteId, userId)
    .first<DraftInvite>();
}

/** The invite with this id in any status, or null. A topic's draft_invite_id points here. */
export async function getDraftInviteById(db: D1Database, inviteId: string): Promise<DraftInvite | null> {
  return db.prepare(`SELECT ${COLUMNS} FROM draft_invites WHERE id = ?1`).bind(inviteId).first<DraftInvite>();
}

/**
 * Statement that flips active to used when the draft opens. Changes 0 rows for
 * a revoked, expired or foreign invite, so batching it with the topic insert
 * guards against a second draft or a draft after a revoke.
 */
export function markUsedStmt(
  db: D1Database,
  args: { inviteId: string; userId: string; topicId: string; now: number },
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE draft_invites SET status = 'used', topic_id = ?1, used_at = ?2
        WHERE id = ?3 AND invitee_user_id = ?4 AND status = 'active' AND expires_at > ?2`,
    )
    .bind(args.topicId, args.now, args.inviteId, args.userId);
}

/**
 * Slug of the newest draft the user opened under an invite that is still used
 * (not revoked), skipping deleted topics, or null.
 */
export async function getUsedInviteDraftSlug(db: D1Database, userId: string): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT t.slug AS slug FROM draft_invites d JOIN topics t ON t.id = d.topic_id
        WHERE d.invitee_user_id = ?1 AND d.status = 'used' AND t.deleted = 0 ORDER BY d.used_at DESC LIMIT 1`,
    )
    .bind(userId)
    .first<{ slug: string }>();
  return row?.slug ?? null;
}

/**
 * An inviter's invites, newest first, each with the slug of its draft when one
 * exists. Pending and active only while unexpired, used and revoked always.
 */
/** An inviter's invite with the opened draft and the invitee's name, where known. */
export type InviterInviteRow = DraftInvite & {
  topic_slug: string | null;
  topic_title: string | null;
  invitee_name: string | null;
};

export async function listInvitesForInviter(
  db: D1Database,
  inviterUserId: string,
  now: number,
): Promise<InviterInviteRow[]> {
  const columns = COLUMNS.split(', ').map((c) => `d.${c}`).join(', ');
  // A deleted draft gives no slug or title, so the list never links to it.
  const { results } = await db
    .prepare(
      `SELECT ${columns},
              CASE WHEN t.deleted = 0 THEN t.slug END AS topic_slug,
              CASE WHEN t.deleted = 0 THEN t.title END AS topic_title,
              u.display_name AS invitee_name
         FROM draft_invites d
         LEFT JOIN topics t ON t.id = d.topic_id
         LEFT JOIN users u ON u.id = d.invitee_user_id
        WHERE d.inviter_user_id = ?1
          AND (d.status IN ('used', 'revoked') OR d.expires_at > ?2)
        ORDER BY d.created_at DESC, d.id DESC`,
    )
    .bind(inviterUserId, now)
    .all<InviterInviteRow>();
  return results ?? [];
}

/** Deletes a pending invite that was never redeemed. */
export async function withdrawDraftInvite(
  db: D1Database,
  args: { inviteId: string; inviterUserId: string },
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM draft_invites WHERE id = ?1 AND inviter_user_id = ?2 AND status = 'pending'`)
    .bind(args.inviteId, args.inviterUserId)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Flips an active or used invite to revoked. Allowed for the inviter or a moderator. */
export async function revokeDraftInvite(
  db: D1Database,
  args: { inviteId: string; actorUserId: string; isModerator: boolean; now?: number },
): Promise<boolean> {
  const now = Math.floor(args.now ?? Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE draft_invites SET status = 'revoked', revoked_at = ?1
        WHERE id = ?2 AND status IN ('active', 'used')
          AND (inviter_user_id = ?3 OR ?4 = 1)`,
    )
    .bind(now, args.inviteId, args.actorUserId, args.isModerator ? 1 : 0)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}
