import { hasActiveGrantForCoUser } from '../db/proposerGrants.js';
import { hasDraftAuthorInvite } from '../db/draftInvites.js';
import { CO_PROPOSER_ROLE, DRAFT_AUTHOR_ROLE, withDerivedRole } from './roles.js';

/**
 * Adds the roles that are derived from live records rather than from the users row: co-proposer
 * (an active proposer grant) and draft-author (a valid or used draft invite). Every sign-in path
 * and device pairing goes through here so the two derived roles cannot drift apart.
 *
 * `nowSec` is unix SECONDS. Neither role is a writer role, so a member cap still holds. With no
 * derived role the input list is returned unchanged.
 */
export async function sessionGrantRoles(
  db: D1Database,
  userId: string,
  roles: readonly string[],
  nowSec: number,
): Promise<string[]> {
  const [hasGrant, hasInvite] = await Promise.all([
    hasActiveGrantForCoUser(db, userId),
    hasDraftAuthorInvite(db, userId, nowSec),
  ]);
  let result = [...roles];
  if (hasGrant) result = withDerivedRole(result, CO_PROPOSER_ROLE);
  if (hasInvite) result = withDerivedRole(result, DRAFT_AUTHOR_ROLE);
  return result;
}
