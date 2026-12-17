/// <reference types="@cloudflare/workers-types" />
// Data for the committee voting page: the seats that can vote today and the
// open actions the committee votes on, with each seat's current vote.
import type { CommitteeMember } from '../koios/client.js';
import { getCommitteeTimeline } from '../db/committee.js';
import { getAllCcMemberNames } from '../db/ccMemberName.js';
import { buildCcNameIndex } from './ccNames.js';
import { isCcEligible, OPEN_STATUSES } from './view.js';

/** How a seat's hot credential can sign, which decides what DRepTalk can offer. */
export type CcSeatKind = 'key' | 'script';

export interface CcSeat {
  hotKeyHashHex: string;
  hotId: string | null;
  coldHex: string | null;
  name: string | null;
  kind: CcSeatKind;
  expirationEpoch: number | null;
}

export interface CcVotableAction {
  id: string;
  title: string | null;
  type: string;
  expiryEpoch: number | null;
  /** Current committee votes by hot key hash: Yes, No or Abstain. */
  votes: Record<string, string>;
}

/** Whether a seat can vote on an action of this type and status now. One rule for the page and the link to it. */
export function ccCanVoteOn(type: string, status: string): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status) && isCcEligible(type);
}

/**
 * The seats with an authorized hot credential, key seats first, then by name.
 * A seat with an unknown script flag is treated as a script seat, never as a
 * key seat. Pure, exported for tests.
 */
export function ccSeatsForVoting(members: CommitteeMember[], nameOf: (hotHex: string, coldHex: string | null) => string | null): CcSeat[] {
  const seats: CcSeat[] = [];
  for (const m of members) {
    const hot = m.cc_hot_hex?.toLowerCase() ?? '';
    if (m.status !== 'authorized' || !/^[0-9a-f]{56}$/.test(hot)) continue;
    const coldHex = m.cc_cold_hex?.toLowerCase() ?? null;
    seats.push({
      hotKeyHashHex: hot,
      hotId: m.cc_hot_id ?? null,
      coldHex,
      name: nameOf(hot, coldHex),
      kind: m.cc_hot_has_script === false ? 'key' : 'script',
      expirationEpoch: m.expiration_epoch ?? null,
    });
  }
  return seats.sort((a, b) => (a.kind === b.kind ? (a.name ?? '~').localeCompare(b.name ?? '~') : a.kind === 'key' ? -1 : 1));
}

export async function listCcVotableActions(db: D1Database): Promise<CcVotableAction[]> {
  const placeholders = OPEN_STATUSES.map(() => '?').join(', ');
  const rows =
    (
      await db
        .prepare(
          `SELECT g.id, g.title, g.type, g.status, g.expiry_epoch,
                  lower(v.voter_hex) AS hot_hex, v.vote
             FROM governance_actions g
             LEFT JOIN drep_votes v ON v.ga_id = g.id AND v.voter_role = 'ConstitutionalCommittee'
            WHERE g.status IN (${placeholders})
            ORDER BY g.expiry_epoch ASC, g.id ASC`,
        )
        .bind(...OPEN_STATUSES)
        .all<{ id: string; title: string | null; type: string; status: string; expiry_epoch: number | null; hot_hex: string | null; vote: string | null }>()
    ).results ?? [];
  const byId = new Map<string, CcVotableAction>();
  for (const r of rows) {
    // The type rule lives in view.ts (stored types, e.g. NewCommittee), not in SQL.
    if (!ccCanVoteOn(r.type, r.status)) continue;
    let a = byId.get(r.id);
    if (!a) {
      a = { id: r.id, title: r.title, type: r.type, expiryEpoch: r.expiry_epoch, votes: {} };
      byId.set(r.id, a);
    }
    if (r.hot_hex && r.vote) a.votes[r.hot_hex] = r.vote;
  }
  return [...byId.values()];
}

/** Names for the seats, from declared rationale authors and the curated list. */
export async function loadCcSeatNamer(db: D1Database): Promise<(hotHex: string, coldHex: string | null) => string | null> {
  const [timeline, nameRows] = await Promise.all([getCommitteeTimeline(db), getAllCcMemberNames(db)]);
  const index = buildCcNameIndex(nameRows, timeline.hotToCold);
  return (hotHex, coldHex) => index.byHot(hotHex) ?? (coldHex ? index.byCold(coldHex) : null);
}

/** The seat of a signed-in committee account: its credential is the cold id, or the hot id as a fallback. */
export function seatForCredential(seats: readonly CcSeat[], members: readonly CommitteeMember[], cred: string | null): CcSeat | null {
  if (!cred) return null;
  const m = members.find((x) => x.status === 'authorized' && (x.cc_cold_id === cred || x.cc_hot_id === cred));
  const hot = m?.cc_hot_hex?.toLowerCase();
  return hot ? (seats.find((s) => s.hotKeyHashHex === hot) ?? null) : null;
}

export interface CcHomeTile {
  href: string;
  stat: string;
  badge?: string;
}

/**
 * The committee voting tile on /home for the signed-in member's seat. Pure,
 * exported for tests. Null without a current seat (resigned, expired, or the
 * committee could not be loaded): the tile would promise a vote that can not
 * be cast.
 */
export function ccHomeTile(seat: CcSeat | null, actions: readonly CcVotableAction[]): CcHomeTile | null {
  if (!seat) return null;
  if (seat.kind === 'script') {
    return { href: '/cc/vote/', stat: 'Your seat votes with a script hot credential, use its own tooling for now' };
  }
  const href = `/cc/vote/?seat=${seat.hotKeyHashHex}`;
  if (actions.length === 0) return { href, stat: 'No open governance action for the committee right now' };
  const open = actions.filter((a) => !a.votes[seat.hotKeyHashHex]).length;
  const plural = (n: number) => `${n} open ${n === 1 ? 'action' : 'actions'}`;
  return open > 0
    ? { href, stat: `${plural(open)} awaiting your vote`, badge: String(open) }
    : { href, stat: `All ${plural(actions.length)} voted` };
}
