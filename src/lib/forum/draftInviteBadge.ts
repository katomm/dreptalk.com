// Wording for draft invite attribution ("Invited by DRep Alice").
import type { InviterRole } from '../db/draftInvites.js';

const ROLE_WORDS: Record<InviterRole, string> = {
  drep: 'DRep',
  spo: 'SPO',
  cc: 'CC member',
  proposer: 'Proposer',
};

/** The word naming the role an inviter invited as. */
export function inviterRoleWord(role: InviterRole): string {
  return ROLE_WORDS[role];
}

/** "<role word> <name>", for example "DRep Alice". */
export function inviterLabel(role: InviterRole, displayName: string): string {
  return `${inviterRoleWord(role)} ${displayName}`;
}
