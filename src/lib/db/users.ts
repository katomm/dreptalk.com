/// <reference types="@cloudflare/workers-types" />
// Parameterized D1 access for the users table.
// All queries use .prepare().bind() exclusively; never string-concatenated SQL.

import { sqlPlaceholders, chunked, D1_MAX_BINDS, DB_NOW_MS } from './sql.js';
import { SESSION_ACTIVITY_THROTTLE_MS } from '../auth/timing.js';
import { ccColdBech32 } from '../governance/committeeUpdate.js';

export interface User {
  id: string;
  drep_id: string | null;
  stake_addr: string | null;
  pool_id: string | null;
  cc_cred: string | null;
  is_drep: boolean;
  is_spo: boolean;
  is_cc: boolean;
  is_proposer: boolean;
  role: string;
  status: string;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
  created_at: number;
  last_verified_at: number;
  last_seen: number | null;
  /** Coarse origin token, written once when the row was created. Null for
   *  accounts created before this existed, or arrivals with no known origin. */
  signup_ref: string | null;
}

// Raw row shape as stored in D1 (booleans as 0/1 integers).
interface UserRow {
  id: string;
  drep_id: string | null;
  stake_addr: string | null;
  pool_id: string | null;
  cc_cred: string | null;
  is_drep: number;
  is_spo: number;
  is_cc: number;
  is_proposer: number;
  role: string;
  status: string;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
  created_at: number;
  last_verified_at: number;
  last_seen: number | null;
  signup_ref: string | null;
}

/** Maps a raw D1 row to the User type (0/1 integers to JS booleans). */
function rowToUser(row: UserRow): User {
  return {
    id: row.id,
    drep_id: row.drep_id,
    stake_addr: row.stake_addr,
    pool_id: row.pool_id,
    cc_cred: row.cc_cred,
    is_drep: row.is_drep === 1,
    is_spo: row.is_spo === 1,
    is_cc: row.is_cc === 1,
    is_proposer: row.is_proposer === 1,
    role: row.role,
    status: row.status,
    display_name: row.display_name,
    bio: row.bio,
    avatar_url: row.avatar_url,
    created_at: row.created_at,
    last_verified_at: row.last_verified_at,
    last_seen: row.last_seen,
    signup_ref: row.signup_ref,
  };
}

/**
 * Returns the user row for the given id, or null if not found.
 * Uses a single parameterized SELECT.
 */
export async function getUserById(db: D1Database, id: string): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM users WHERE id = ?')
    .bind(id)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

/**
 * The drep_id of the logged-in DRep, or null when the session isn't a DRep (or the
 * user row is gone). The session `id` isn't always the drep_id (a multi-role user
 * keeps its first-verified credential as id), so the value is read off the user row.
 * Centralizes the lookup the DRep-facing pages share.
 *
 * Sessions minted after drepId-on-session carry drep_id, so the common path returns
 * it with no D1 read. Only legacy sessions predating the field (drepId === undefined)
 * fall back to a single getUserById read; those age out within the 30-day session TTL.
 * Pass Astro.locals.user (or an API route's locals.user) directly.
 */
export async function getSelfDrepId(
  db: D1Database,
  user: { id: string; roles: string[]; drepId?: string | null } | null,
): Promise<string | null> {
  if (!user?.roles.includes('drep')) return null;
  if (user.drepId !== undefined) return user.drepId;
  return (await getUserById(db, user.id))?.drep_id ?? null;
}

/** Returns the user row whose drep_id matches, or null. Uses idx_users_drep_id. */
export async function getUserByDrepId(db: D1Database, drepId: string): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM users WHERE drep_id = ? LIMIT 1')
    .bind(drepId)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

/** Returns the user row whose pool_id matches, or null. No index on pool_id (small table, one row per user). */
export async function getUserByPoolId(db: D1Database, poolId: string): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM users WHERE pool_id = ? LIMIT 1')
    .bind(poolId)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

/**
 * Returns the user row whose cc_cred is this committee cold credential, or null.
 * committee_member stores the bare hash without a script flag, so both the key
 * and the script bech32 forms are matched.
 */
export async function getUserByCcColdHex(db: D1Database, coldHex: string): Promise<User | null> {
  const forms = [ccColdBech32(coldHex, false), ccColdBech32(coldHex, true)].filter((f): f is string => f != null);
  if (forms.length === 0) return null;
  const row = await db
    .prepare(`SELECT * FROM users WHERE cc_cred IN (${sqlPlaceholders(forms)}) LIMIT 1`)
    .bind(...forms)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

/** Returns the user row whose stake_addr matches, or null. Uses idx_users_stake_addr_unique. */
export async function getUserByStakeAddr(db: D1Database, stakeAddr: string): Promise<User | null> {
  const row = await db
    .prepare('SELECT * FROM users WHERE stake_addr = ? LIMIT 1')
    .bind(stakeAddr)
    .first<UserRow>();
  return row ? rowToUser(row) : null;
}

/**
 * Records a successful credential re-proof on an existing account: bumps
 * last_verified_at only. Deliberately does not touch status (a repeat login must
 * not resurrect a disabled account), mirroring upsertUserFromAuth's conflict path.
 */
export async function touchUserVerification(
  db: D1Database,
  userId: string,
  now: number,
): Promise<User> {
  await db
    .prepare('UPDATE users SET last_verified_at = ? WHERE id = ?')
    .bind(now, userId)
    .run();
  const user = await getUserById(db, userId);
  if (!user) throw new Error(`touchUserVerification: user not found for id=${userId}`);
  return user;
}

/**
 * Records the user as seen now (Unix ms), throttled atomically per user: the
 * write only lands when the stored value is NULL or older than the sliding
 * window, so several concurrent sessions or devices cannot each write. Best
 * effort by contract: callers fire-and-forget it and must never let it affect
 * auth or the response.
 */
export async function bumpLastSeen(db: D1Database, userId: string, nowMs: number): Promise<void> {
  await db
    .prepare('UPDATE users SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)')
    .bind(nowMs, userId, nowMs - SESSION_ACTIVITY_THROTTLE_MS)
    .run();
}

/**
 * Fetches multiple users by id in one batched round-trip (no N+1).
 * Chunked to D1's 100-bind cap: a thread page passes one author id per post,
 * and replies are unbounded, so the list can exceed a single IN clause.
 * Returns an empty Map for empty input without querying D1.
 */
export async function getUsersByIds(db: D1Database, ids: string[]): Promise<Map<string, User>> {
  if (ids.length === 0) return new Map();

  const stmts = chunked(ids, D1_MAX_BINDS).map((chunk) =>
    db.prepare(`SELECT * FROM users WHERE id IN (${sqlPlaceholders(chunk)})`).bind(...chunk),
  );
  const batched = await db.batch<UserRow>(stmts);

  const result = new Map<string, User>();
  for (const res of batched) {
    for (const row of res.results ?? []) {
      result.set(row.id, rowToUser(row));
    }
  }
  return result;
}


/** A writer role proven on-chain at login. */
export type AuthRole = 'drep' | 'proposer' | 'spo' | 'cc';

/**
 * Upserts a user from an auth event.
 *
 * id = drepId ?? stakeAddr ?? poolId ?? ccCred (at least one must be provided);
 * each on-chain credential is its own account in v1 (no cross-credential merge).
 * On INSERT: sets all known fields, created_at and last_verified_at = now.
 *   notif_seen_at starts at the database clock (a cursor comparison, like
 *   every other notification timestamp), so a new account's gov backlog is
 *   marked seen and the badge only reflects activity after this signup.
 * On CONFLICT: updates last_verified_at, ORs in new role flags,
 *   sets the credential strings if not already set (COALESCE).
 *   created_at and notif_seen_at are never overwritten.
 *
 * Returns the resulting row via getUserById.
 */
export async function upsertUserFromAuth(
  db: D1Database,
  args: {
    drepId?: string;
    stakeAddr?: string;
    poolId?: string;
    ccCred?: string;
    roles: AuthRole[];
    now: number;
    /** Coarse origin token for a NEW account. Ignored on an existing row: the
     *  value describes where the account came from, which never changes. */
    signupRef?: string | null;
  },
): Promise<User> {
  const { drepId, stakeAddr, poolId, ccCred, roles, now, signupRef } = args;
  const id = drepId ?? stakeAddr ?? poolId ?? ccCred;
  if (!id) {
    throw new Error('upsertUserFromAuth: at least one credential (drepId, stakeAddr, poolId, ccCred) must be provided');
  }

  const isDrep = roles.includes('drep') ? 1 : 0;
  const isProposer = roles.includes('proposer') ? 1 : 0;
  const isSpo = roles.includes('spo') ? 1 : 0;
  const isCc = roles.includes('cc') ? 1 : 0;

  // Single INSERT ... ON CONFLICT upsert.
  // On conflict: OR in new role flags, COALESCE to keep existing credential strings,
  // update last_verified_at. created_at is never touched on update.
  await db
    .prepare(
      `INSERT INTO users
         (id, drep_id, stake_addr, pool_id, cc_cred, is_drep, is_proposer, is_spo, is_cc, role, status, created_at, last_verified_at, notif_seen_at, signup_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'member', 'active', ?, ?, ${DB_NOW_MS}, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_verified_at = excluded.last_verified_at,
         is_drep          = is_drep | excluded.is_drep,
         is_proposer      = is_proposer | excluded.is_proposer,
         is_spo           = is_spo | excluded.is_spo,
         is_cc            = is_cc | excluded.is_cc,
         drep_id          = COALESCE(drep_id, excluded.drep_id),
         stake_addr       = COALESCE(stake_addr, excluded.stake_addr),
         pool_id          = COALESCE(pool_id, excluded.pool_id),
         cc_cred          = COALESCE(cc_cred, excluded.cc_cred)`,
    // signup_ref is deliberately NOT in the DO UPDATE list: it records where an
    // account came from, so only the INSERT that creates the row may set it.
    )
    .bind(id, drepId ?? null, stakeAddr ?? null, poolId ?? null, ccCred ?? null, isDrep, isProposer, isSpo, isCc, now, now, signupRef ?? null)
    .run();

  const user = await getUserById(db, id);
  if (!user) {
    throw new Error(`upsertUserFromAuth: row not found after upsert for id=${id}`);
  }
  return user;
}
