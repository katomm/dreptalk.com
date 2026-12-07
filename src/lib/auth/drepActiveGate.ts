/// <reference types="@cloudflare/workers-types" />
// The live DRep registration check shared by forum writes and draft invite
// creation. Kept free of forum imports so auth handlers can use it cheaply.
import { WRITER_ROLES } from './roles.js';

/**
 * Session roles are a login-time cache. DRep write authority additionally
 * requires the synced dreps row to still be active, so a deregistered DRep
 * loses posting rights at the next write after the DRep sync instead of
 * keeping them for the session's remaining lifetime. Only applies when 'drep'
 * is the user's sole writer role: any other writer role is its own live
 * identity and keeps its access. A missing dreps row stays permissive, because
 * a freshly registered DRep may not be synced yet and login itself verified
 * the role on-chain.
 */
export async function drepActiveGate(
  db: D1Database,
  user: { id: string; roles: string[] },
): Promise<{ status: number; json: unknown } | null> {
  const writerRoles = user.roles.filter((r) => (WRITER_ROLES as readonly string[]).includes(r));
  if (writerRoles.length !== 1 || writerRoles[0] !== 'drep') return null;
  const row = await db
    .prepare(
      `SELECT d.active AS active FROM users u
         JOIN dreps d ON d.drep_id = u.drep_id
        WHERE u.id = ?1`,
    )
    .bind(user.id)
    .first<{ active: number }>();
  if (row !== null && row.active === 0) {
    return { status: 403, json: { ok: false, error: 'Your DRep registration has ended, so posting is disabled.' } };
  }
  return null;
}
