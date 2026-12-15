/// <reference types="@cloudflare/workers-types" />
// Decides whether a signed-in user is the proposer of one governance action.
// Only the vote reply path uses it. requireGrantManager (grant management) and
// the invite check keep their own rules, this reads the same fields.
import { getUserById } from '../db/users.js';

/**
 * True when the session holds the proposer role, the user's own row is an
 * active proposer, and its stake address equals the action's return address.
 */
export async function isActionProposer(
  db: D1Database,
  user: { id: string; roles: string[] },
  action: { returnAddress: string | null },
): Promise<boolean> {
  if (!user.roles.includes('proposer')) return false;
  if (!action.returnAddress) return false;
  const row = await getUserById(db, user.id);
  if (!row?.is_proposer || row.status !== 'active') return false;
  return !!row.stake_addr && row.stake_addr === action.returnAddress;
}
