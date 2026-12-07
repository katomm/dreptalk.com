// Role predicates over a session's roles array (locals.user.roles). The role
// strings are issued at login: on-chain roles 'drep' | 'spo' | 'cc' | 'proposer',
// the moderation roles 'admin' | 'moderator', and the fallback 'member'.

/** On-chain roles that prove a wallet-verified governance identity. */
export const WRITER_ROLES = ['drep', 'spo', 'cc', 'proposer'] as const;

/** Session role of a user who acts under a per-action co-proposer grant. Not a writer role. */
export const CO_PROPOSER_ROLE = 'co-proposer';

/** Session role of a user who may open drafts they were invited to. Not a writer role. */
export const DRAFT_AUTHOR_ROLE = 'draft-author';

/**
 * Narrow session role of a key DRep whose registration is retired or inactive but whose key sits
 * in the policy of an active DRep group. It lets the key sign group actions and nothing else.
 * Not a writer role.
 */
export const GROUP_SIGNER_ROLE = 'group-signer';

/** Moderation roles granted via the operator allowlist. */
export const MODERATOR_ROLES = ['admin', 'moderator'] as const;

/**
 * True when the user holds at least one on-chain writer role. These are the
 * users allowed to post and to flag posts; the wallet-proven identity (and, for
 * DReps, the on-chain deposit) is what makes participation accountable.
 */
export function isWriter(roles: readonly string[]): boolean {
  return roles.some((r) => (WRITER_ROLES as readonly string[]).includes(r));
}

/** True when the user holds a moderation role (admin or moderator). */
export function isModerator(roles: readonly string[]): boolean {
  return roles.some((r) => (MODERATOR_ROLES as readonly string[]).includes(r));
}

// Human-readable labels for the header's signed-in badge.
const ROLE_DISPLAY: Record<string, string> = {
  drep: 'DRep',
  spo: 'SPO',
  cc: 'CC',
  proposer: 'Proposer',
  'co-proposer': 'Co-proposer',
  'draft-author': 'Draft author',
  'group-signer': 'Group signer',
  admin: 'Admin',
  moderator: 'Moderator',
  member: 'Member',
};

// Badge priority: the governance identity role comes first (it answers "who you
// are"), then moderation privileges, then the plain member fallback.
export const ROLE_PRIORITY = ['drep', 'spo', 'cc', 'proposer', 'co-proposer', 'draft-author', 'group-signer', 'admin', 'moderator', 'member'] as const;

/**
 * Display labels for the roles a session holds, in priority order. Unknown role
 * strings are ignored; an empty/unknown set falls back to ['Member']. Used for
 * the header's "Signed in as ..." hover title.
 */
export function roleLabels(roles: readonly string[]): string[] {
  const known = ROLE_PRIORITY.filter((r) => roles.includes(r)).map((r) => ROLE_DISPLAY[r]);
  return known.length > 0 ? known : [ROLE_DISPLAY.member];
}

/**
 * Known session roles, deduplicated, in canonical ROLE_PRIORITY order.
 */
export function normalizeSessionRoles(roles: readonly string[]): string[] {
  const set = new Set(roles);
  return ROLE_PRIORITY.filter((r) => set.has(r));
}

/**
 * Builds the session role list from a user row's on-chain flags plus the
 * moderator role, which is re-evaluated from the allowlist per login and never
 * persisted on the row.
 *
 * Shared by wallet/offline login and by device-pairing redemption so the two can
 * never drift into granting different roles for the same account.
 */
export function rolesFromUser(
  user: {
    is_drep: boolean;
    is_proposer: boolean;
    is_spo: boolean;
    is_cc: boolean;
  },
  modRole: string | null,
): string[] {
  const roles: string[] = [];
  if (user.is_drep) roles.push('drep');
  if (user.is_proposer) roles.push('proposer');
  if (user.is_spo) roles.push('spo');
  if (user.is_cc) roles.push('cc');
  if (modRole) roles.push(modRole);
  if (roles.length === 0) roles.push('member');
  return roles;
}

/**
 * Adds the co-proposer role to a session role list: drops the placeholder
 * member role and normalizes. An empty list yields just the co-proposer role.
 */
export function withCoProposerRole(roles: readonly string[]): string[] {
  return normalizeSessionRoles([...roles.filter((r) => r !== 'member'), CO_PROPOSER_ROLE]);
}

/**
 * Adds the draft-author role to a session role list: drops the placeholder
 * member role and normalizes. An empty list yields just the draft-author role.
 */
export function withDraftAuthorRole(roles: readonly string[]): string[] {
  return normalizeSessionRoles([...roles.filter((r) => r !== 'member'), DRAFT_AUTHOR_ROLE]);
}

/**
 * Session roles for an account that holds an active co-proposer grant: its own
 * roles from the user row and the moderator role, plus co-proposer. Shared by
 * every login door and invite redemption so the role assembly cannot drift.
 */
export function coProposerRoles(
  user: { is_drep: boolean; is_proposer: boolean; is_spo: boolean; is_cc: boolean },
  modRole: string | null,
): string[] {
  return withCoProposerRole(rolesFromUser(user, modRole));
}
