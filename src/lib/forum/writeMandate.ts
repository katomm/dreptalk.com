/// <reference types="@cloudflare/workers-types" />
// Per-write co-proposer mandate resolution. A grant names one governance
// action, so a write is stamped with a grant only in that action's thread, or
// in Proposal Drafts (a draft has no action yet, so the proposer is chosen).
// Every call reads D1, which makes a revoked grant stop working at the next
// write. Nothing here looks at the session's roles: a found grant is its own
// authority, and without one the caller applies the usual writer rules.

import { PROPOSAL_DRAFTS_CATEGORY_SLUG } from '../../../config/categories.js';
import { getActiveGrantIdForTopic, listActiveGrantsForCoUser } from '../db/proposerGrants.js';
import { isWriter } from '../auth/roles.js';
import { proposerName } from './mandate.js';
import { inviteOfOwnTopic, ownUsedInvite } from './inviteAuthority.js';
import { inviterLabel } from './draftInviteBadge.js';
import { loadAuthorIdentity } from './author.js';
import { getValidActiveInvite, type DraftInvite } from '../db/draftInvites.js';
import type { MandateOptions, MandateProposer } from './composer.js';

/**
 * Who a Proposal Drafts write speaks for: the writer alone, one of their
 * proposers, or (for a session without a writer role) the person alone under a
 * draft invite.
 */
export type ActAs = 'self' | 'invite' | { proposerStakeAddr: string };

export type MandateResult = { grantId: string } | { grantId: null } | { error: 'choose_proposer' };

/**
 * Reads the client's actAs field strictly: exactly 'self' or 'invite', or a
 * plain object holding nothing but a non-empty proposerStakeAddr string.
 * Anything else is treated as absent.
 */
export function parseActAs(raw: unknown): ActAs | undefined {
  if (raw === 'self' || raw === 'invite') return raw;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const keys = Object.keys(raw);
  if (keys.length !== 1 || keys[0] !== 'proposerStakeAddr') return undefined;
  const addr = (raw as { proposerStakeAddr: unknown }).proposerStakeAddr;
  return typeof addr === 'string' && addr.length > 0 ? { proposerStakeAddr: addr } : undefined;
}

/**
 * The Proposal Drafts choice. 'self' and 'invite' take no mandate. A proposer choice takes
 * the oldest active grant of this user from that proposer, else none, so a
 * forged address borrows nothing. Without a choice, grants from exactly one
 * proposer pick its oldest grant and grants from several need a choice.
 */
async function resolveDraftMandate(db: D1Database, userId: string, actAs: ActAs | undefined): Promise<MandateResult> {
  if (actAs === 'self' || actAs === 'invite') return { grantId: null };
  // Oldest first, so the first match per proposer is its oldest grant.
  const grants = await listActiveGrantsForCoUser(db, userId);
  if (actAs !== undefined) {
    const hit = grants.find((g) => g.proposer_stake_addr === actAs.proposerStakeAddr);
    return { grantId: hit ? hit.id : null };
  }
  if (grants.length === 0) return { grantId: null };
  const proposers = new Set(grants.map((g) => g.proposer_stake_addr));
  if (proposers.size > 1) return { error: 'choose_proposer' };
  return { grantId: grants[0].id };
}

/**
 * The grant a reply by this user in this topic is stamped with. In the thread
 * of a governance action that is the user's active grant for exactly that
 * action, actAs plays no part there. In Proposal Drafts the choice rule
 * applies. Everywhere else no mandate.
 */
export async function resolvePostMandate(
  db: D1Database,
  userId: string,
  topic: { id: string; category_slug: string },
  actAs?: ActAs,
): Promise<MandateResult> {
  if (topic.category_slug === PROPOSAL_DRAFTS_CATEGORY_SLUG) return resolveDraftMandate(db, userId, actAs);
  return { grantId: await getActiveGrantIdForTopic(db, userId, topic.id) };
}

/** The grant a new topic is stamped with: only Proposal Drafts takes a mandate. */
export async function resolveTopicMandate(
  db: D1Database,
  userId: string,
  categorySlug: string,
  actAs?: ActAs,
): Promise<MandateResult> {
  if (categorySlug !== PROPOSAL_DRAFTS_CATEGORY_SLUG) return { grantId: null };
  return resolveDraftMandate(db, userId, actAs);
}

/**
 * The distinct proposers behind this user's active grants, oldest grant
 * first, for the composer's proposer choice. The label follows the mandate
 * badge: curated name when known, else the shortened stake address.
 */
export async function mandateProposers(
  db: D1Database,
  userId: string,
): Promise<MandateProposer[]> {
  const grants = await listActiveGrantsForCoUser(db, userId);
  const out: MandateProposer[] = [];
  const seen = new Set<string>();
  for (const g of grants) {
    if (seen.has(g.proposer_stake_addr)) continue;
    seen.add(g.proposer_stake_addr);
    out.push({ proposerStakeAddr: g.proposer_stake_addr, label: proposerName(g) });
  }
  return out;
}

export interface ComposerMandate {
  /**
   * The viewer may write here without a writer role: a grant would stamp the
   * write, or (Proposal Drafts) a draft invite covers it. The composer shows.
   */
  hasMandate: boolean;
  /** Proposal Drafts only: the picker data when there is a real choice, else undefined. */
  options?: MandateOptions;
  /** The draft invite is the only authority, so the composer sends actAs 'invite' with no picker. */
  inviteOnly?: true;
}

/**
 * What the page needs to decide on the reply or topic composer. In an action
 * thread the grant for that action decides, no picker. In Proposal Drafts a
 * picker is offered only with two or more choices: several proposers, or one
 * proposer plus the viewer's own writer role or the draft invite this topic
 * was opened under. Only a session without a writer role uses an invite.
 *
 * `topicInvite` is the row of topic.draft_invite_id when the caller already
 * loads it (any status, any invitee), so it is not read twice. Omitted, the
 * invite is read here.
 */
export async function composerMandate(
  db: D1Database,
  user: { id: string; roles: string[] },
  topic: { id: string; category_slug: string; draft_invite_id: string | null },
  topicInvite?: Promise<DraftInvite | null>,
): Promise<ComposerMandate> {
  if (topic.category_slug !== PROPOSAL_DRAFTS_CATEGORY_SLUG) {
    const mandate = await resolvePostMandate(db, user.id, topic);
    return { hasMandate: 'grantId' in mandate && mandate.grantId !== null };
  }
  const ownInvite = isWriter(user.roles)
    ? null
    : topicInvite
      ? topicInvite.then((invite) => ownUsedInvite(invite, user.id))
      : inviteOfOwnTopic(db, user.id, topic);
  const [proposers, invite] = await Promise.all([mandateProposers(db, user.id), ownInvite]);
  return draftMandate(db, user, proposers, invite);
}

/**
 * The same decision for the new-topic composer in the Proposal Drafts
 * category, where a valid active invite counts. `nowSec` is unix seconds.
 */
export async function draftComposerMandate(
  db: D1Database,
  user: { id: string; roles: string[] },
  nowSec: number,
): Promise<ComposerMandate> {
  const [proposers, invite] = await Promise.all([
    mandateProposers(db, user.id),
    isWriter(user.roles) ? null : getValidActiveInvite(db, user.id, nowSec),
  ]);
  return draftMandate(db, user, proposers, invite);
}

/** Shared Proposal Drafts rule. `invite` is only ever set for a session without a writer role. */
async function draftMandate(
  db: D1Database,
  user: { roles: string[] },
  proposers: MandateProposer[],
  invite: Pick<DraftInvite, 'inviter_user_id' | 'inviter_role'> | null,
): Promise<ComposerMandate> {
  if (proposers.length === 0) {
    return invite ? { hasMandate: true, inviteOnly: true } : { hasMandate: false, options: undefined };
  }
  const allowSelf = isWriter(user.roles);
  const choices = proposers.length + (allowSelf ? 1 : 0) + (invite ? 1 : 0);
  if (choices < 2) return { hasMandate: true, options: undefined };
  const options: MandateOptions = { proposers, allowSelf };
  if (invite) {
    const identity = await loadAuthorIdentity(db, invite.inviter_user_id);
    options.inviteLabel = inviterLabel(invite.inviter_role, identity.displayName);
  }
  return { hasMandate: true, options };
}
