/// <reference types="@cloudflare/workers-types" />
// Reads for how the members of DRep groups voted: the vote section of a group page and the groups
// on the Votes tab of an action. The rules of who counts live in ../groups/groupVotes.ts.
import type { EventRef } from 'drep-groups';
import { resolveNetwork } from '../config/network.js';
import { lateVoterIds } from '../governance/lateVotes.js';
import { CONCLUDED_STATUSES, OPEN_STATUSES } from '../governance/view.js';
import { refBinds, refFromCols, type Row } from '../groups/codec.js';
import {
  countingMembers,
  countVotes,
  isOpenAction,
  type Membership,
  type MemberVote,
  memberVotes,
  sameVote,
  type VoteCounts,
  type VotedAction,
  votingEndEpoch,
} from '../groups/groupVotes.js';
import { groupIdString } from '../groups/ids.js';
import { KEYED, KEYED_WIDTH } from '../groups/store/queries.js';
import { keyedStatements } from '../groups/store/recovery.js';
import { pageRead } from './drepGroups.js';
import { type Drep, getDrepsByIds } from './dreps.js';
import { liveVoteSql } from './drepVotes.js';
import { chunked, D1_MAX_BINDS, sqlPlaceholders } from './sql.js';

/** Actions on one page of a group's votes. */
export const GROUP_VOTES_PAGE_SIZE = 20;
/** Members an action needs before its group shows on the Votes tab. */
export const ACTION_GROUP_MIN_MEMBERS = 2;

const optNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const optStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** Every confirmed stay in each group by group id, in join order. */
export async function groupMemberships(db: D1Database, groups: EventRef[]): Promise<Map<string, Membership[]>> {
  const stmts = keyedStatements(db, KEYED.memberships, KEYED_WIDTH.memberships, groups, refBinds);
  const out = new Map<string, Membership[]>();
  if (stmts.length === 0) return out;
  const rows = (await db.batch<Row>(stmts)).flatMap((r) => r.results ?? []);
  const cols = ['joined_h', 'joined_ti', 'joined_ph', 'joined_ix'] as const;
  rows.sort((a, b) => cols.reduce((d, c) => d || Number(a[c]) - Number(b[c]), 0));
  for (const r of rows) {
    const id = groupIdString(refFromCols(r.group_tx, r.group_ix));
    // The earliest event ends the stay. Block times grow with the chain position.
    const ends = [r.closed_time, r.dissolved_time, r.retired_time].flatMap((t) => optNum(t) ?? []);
    const stay: Membership = {
      drepId: String(r.drep_id),
      from: optNum(r.from_time),
      to: ends.length > 0 ? Math.min(...ends) : null,
      open: r.closed_h === null && r.dissolved_h === null && r.retired_h === null,
    };
    const list = out.get(id);
    if (list) list.push(stay);
    else out.set(id, [stay]);
  }
  return out;
}

export interface GroupVoteRow {
  id: string;
  title: string | null;
  slug: string | null;
  open: boolean;
  /** The epoch voting ended in, null while it is open. */
  epoch: number | null;
  votes: MemberVote[];
  counts: VoteCounts;
  same: boolean;
}

export interface GroupVotesPage {
  rows: GroupVoteRow[];
  dreps: Map<string, Drep>;
  page: number;
  totalPages: number;
}

/**
 * One page of the actions the group's members could vote on: open ones first, then the latest decided.
 * All actions are read without their texts and filtered by membership before paging, so a group whose
 * members left long ago still shows its votes on page one. A page past the end shows the last one.
 */
export async function groupVotesPage(db: D1Database, group: EventRef, network: string, page: number): Promise<GroupVotesPage> {
  const empty: GroupVotesPage = { rows: [], dreps: new Map(), page: 1, totalPages: 0 };
  return pageRead('group votes', empty, async () => {
    const statuses = [...OPEN_STATUSES, ...CONCLUDED_STATUSES];
    const [memberships, actionRows] = await Promise.all([
      groupMemberships(db, [group]),
      db
        .prepare(
          `SELECT g.id, g.status, g.ratified_epoch, g.decided_epoch, g.expiry_epoch, g.title, t.slug FROM governance_actions g
           LEFT JOIN topics t ON t.id = g.topic_id AND t.deleted = 0 WHERE g.status IN (${sqlPlaceholders(statuses)})`,
        )
        .bind(...statuses)
        .all<Row>(),
    ]);
    const stays = memberships.get(groupIdString(group)) ?? [];
    if (stays.length === 0) return empty;
    const cfg = resolveNetwork(network);
    const actions = (actionRows.results ?? [])
      .map((r) => {
        const action: VotedAction = { id: String(r.id), status: String(r.status), ratifiedEpoch: optNum(r.ratified_epoch), decidedEpoch: optNum(r.decided_epoch) };
        // Open actions sort by their expiry, so the ones submitted last come first like the decided ones.
        return { action, title: optStr(r.title), slug: optStr(r.slug), sort: votingEndEpoch(action) ?? Number(r.expiry_epoch ?? 0), members: countingMembers(stays, action, cfg) };
      })
      .filter((a) => a.members.length > 0)
      .sort((a, b) => Number(isOpenAction(b.action)) - Number(isOpenAction(a.action)) || b.sort - a.sort || (a.action.id < b.action.id ? -1 : 1));
    if (actions.length === 0) return empty;

    const totalPages = Math.ceil(actions.length / GROUP_VOTES_PAGE_SIZE);
    const shown = Math.min(page, totalPages);
    const onPage = actions.slice((shown - 1) * GROUP_VOTES_PAGE_SIZE, shown * GROUP_VOTES_PAGE_SIZE);
    const gaIds = onPage.map((a) => a.action.id);
    const drepIds = [...new Set(onPage.flatMap((a) => a.members))];
    const [voteRows, dreps] = await Promise.all([
      db.batch<Row>(
        chunked(drepIds, D1_MAX_BINDS - GROUP_VOTES_PAGE_SIZE).map((ids) =>
          db
            .prepare(
              `SELECT ga_id, voter_id, vote, block_time FROM drep_votes
               WHERE ga_id IN (${sqlPlaceholders(gaIds)}) AND voter_id IN (${sqlPlaceholders(ids)}) AND ${liveVoteSql()}`,
            )
            .bind(...gaIds, ...ids),
        ),
      ),
      getDrepsByIds(db, drepIds),
    ]);
    const votes = new Map<string, Array<{ voter_id: string; vote: string; block_time: number | null }>>(gaIds.map((id) => [id, []]));
    for (const r of voteRows.flatMap((x) => x.results ?? [])) {
      votes.get(String(r.ga_id))?.push({ voter_id: String(r.voter_id), vote: String(r.vote), block_time: optNum(r.block_time) });
    }
    const rows = onPage.map(({ action, title, slug, members }): GroupVoteRow => {
      const cast = votes.get(action.id) ?? [];
      const mv = memberVotes(members, new Map(cast.map((v) => [v.voter_id, v])), lateVoterIds(cast, action, network));
      return { id: action.id, title, slug, open: isOpenAction(action), epoch: votingEndEpoch(action), votes: mv, counts: countVotes(mv), same: sameVote(mv) };
    });
    return { rows, dreps, page: shown, totalPages };
  });
}

export interface ActionGroup {
  groupId: string;
  name: string | null;
  image: string | null;
  counts: VoteCounts;
}

/**
 * The listed groups of the DReps who voted on an action, with the head counts of their members' votes.
 * `votes` are all votes on the action by voter id. Most voting members first, then the most member power.
 */
export async function actionGroups(
  db: D1Database,
  action: VotedAction,
  votes: ReadonlyMap<string, { role: string; vote: string; block_time: number | null }>,
  network: string,
): Promise<ActionGroup[]> {
  const voters = [...votes].flatMap(([id, v]) => (v.role === 'DRep' ? [{ voter_id: id, block_time: v.block_time }] : []));
  if (voters.length === 0) return [];
  return pageRead('action groups', [], async () => {
    const found = await db.batch<Row>(keyedStatements(db, KEYED.listedGroupsOf, KEYED_WIDTH.listedGroupsOf, voters, (v) => [v.voter_id]));
    const groups = new Map<string, { ref: EventRef; name: string | null; image: string | null; power: bigint }>();
    for (const r of found.flatMap((x) => x.results ?? [])) {
      const ref = refFromCols(r.group_tx, r.group_ix);
      groups.set(groupIdString(ref), { ref, name: optStr(r.name), image: optStr(r.image), power: BigInt(String(r.member_power)) });
    }
    if (groups.size === 0) return [];
    const memberships = await groupMemberships(db, [...groups.values()].map((g) => g.ref));
    const cfg = resolveNetwork(network);
    const late = lateVoterIds(voters, action, network);
    return [...groups]
      .map(([groupId, g]) => ({
        groupId,
        name: g.name,
        image: g.image,
        power: g.power,
        counts: countVotes(memberVotes(countingMembers(memberships.get(groupId) ?? [], action, cfg), votes, late)),
      }))
      .filter((g) => g.counts.members >= ACTION_GROUP_MIN_MEMBERS && g.counts.voted + g.counts.late > 0)
      .sort((a, b) => b.counts.voted - a.counts.voted || (a.power > b.power ? -1 : a.power < b.power ? 1 : 0) || (a.groupId < b.groupId ? -1 : 1))
      .map(({ power: _, ...g }) => g);
  });
}
