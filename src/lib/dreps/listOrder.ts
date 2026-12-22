// Ordering of the DRep directory. DReps who vote regularly (the first group) come
// first in an order that changes daily, everyone else follows by participation.
// Pure functions only, no database access.

import { isoDate } from '@/lib/format/date.js';

/** The columns of the default table that sort it from their header. */
export type DrepListColumn = 'voted' | 'rationales';
export type DrepListSort = 'active' | 'power' | 'delegators' | DrepListColumn;

/** Sort options of the control above the list with their labels, in display order. */
export const DREP_LIST_SORTS: readonly { mode: DrepListSort; label: string }[] = [
  { mode: 'active', label: 'Active first' },
  { mode: 'power', label: 'Voting power' },
  { mode: 'delegators', label: 'Delegators' },
];

/** Every value `?sort=` accepts: the control above the list plus the column headers. */
export const DREP_LIST_SORT_MODES: readonly DrepListSort[] = [...DREP_LIST_SORTS.map((s) => s.mode), 'voted', 'rationales'];

/** What a reader sees without a `sort` param. */
export const DEFAULT_DREP_LIST_SORT: DrepListSort = 'active';

/** Reads the `sort` query param. A missing or unknown value is the default. */
export function parseDrepListSort(raw: string | null | undefined): DrepListSort {
  return explicitDrepListSort(raw) ?? DEFAULT_DREP_LIST_SORT;
}

/** The value when `raw` is a known sort, else null. Drives the in-list links. */
export function explicitDrepListSort(raw: string | null | undefined): DrepListSort | null {
  return DREP_LIST_SORT_MODES.find((mode) => mode === raw) ?? null;
}

/** Minimum participation (percent) for a DRep to be in the first group. */
export const FIRST_GROUP_MIN_PARTICIPATION_PCT = 70;

export interface DrepOrderRow {
  drepId: string;
  active: boolean;
  hasName: boolean;
  /** Lovelace as text, as stored. */
  votingPower: string | null;
  doNotList: boolean;
  participationPct: number | null;
  rationalePct: number | null;
}

export type FirstGroupMiss =
  | 'inactive' | 'no_name' | 'below_floor' | 'no_report_card' | 'below_threshold' | 'do_not_list';

/** Lovelace text to BigInt, 0n for null or malformed text. */
function parsePower(raw: string | null): bigint {
  if (raw === null) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

/** null when the row is in the first group, else the first failing condition in the order of the union above. */
export function firstGroupMiss(row: DrepOrderRow, floorLovelace: bigint): FirstGroupMiss | null {
  if (!row.active) return 'inactive';
  if (!row.hasName) return 'no_name';
  if (parsePower(row.votingPower) < floorLovelace) return 'below_floor';
  if (row.participationPct === null) return 'no_report_card';
  if (row.participationPct < FIRST_GROUP_MIN_PARTICIPATION_PCT) return 'below_threshold';
  if (row.doNotList) return 'do_not_list';
  return null;
}

/** 'YYYY-MM-DD' in UTC. */
export function utcDayKey(nowMs: number): string {
  return isoDate(new Date(nowMs));
}

/**
 * A percent for display, rounded down, so 69.5 never reads as 70. The small
 * epsilon keeps an exact ratio stored as a float (29 of 50 as 57.99999999999999)
 * from reading one point low.
 */
export function wholePercent(pct: number): number {
  return Math.floor(pct + 1e-9);
}

// FNV-1a over the UTF-16 code units of "<day>:<drepId>", as an unsigned 32-bit integer.
function dayHash(day: string, drepId: string): number {
  const text = `${day}:${drepId}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function compareId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The first group in a per-day order, then everyone else by participation
 * (no report card last), power and id. Independent of the input order.
 */
export function orderDrepList(
  rows: DrepOrderRow[],
  opts: { day: string; floorLovelace: bigint },
): { ids: string[]; firstGroupSize: number } {
  const first: { id: string; hash: number }[] = [];
  const rest: { id: string; pct: number | null; power: bigint }[] = [];
  for (const row of rows) {
    if (firstGroupMiss(row, opts.floorLovelace) === null) {
      first.push({ id: row.drepId, hash: dayHash(opts.day, row.drepId) });
    } else {
      rest.push({ id: row.drepId, pct: row.participationPct, power: parsePower(row.votingPower) });
    }
  }
  first.sort((a, b) => a.hash - b.hash || compareId(a.id, b.id));
  rest.sort((a, b) => {
    if (a.pct !== b.pct) {
      if (a.pct === null) return 1;
      if (b.pct === null) return -1;
      return b.pct - a.pct;
    }
    if (a.power !== b.power) return a.power > b.power ? -1 : 1;
    return compareId(a.id, b.id);
  });
  return { ids: [...first, ...rest].map((r) => r.id), firstGroupSize: first.length };
}

// Descending, null last.
function compareDesc(a: number | bigint | null, b: number | bigint | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a > b ? -1 : 1;
}

/**
 * Every DRep by one column, highest first and no value last. Many share the
 * same percent, so a tie goes by the other column before power and id. Percents
 * compare as the table shows them, so rows that read the same are a tie.
 */
export function orderByColumn(rows: DrepOrderRow[], column: DrepListColumn): string[] {
  const shown = (pct: number | null) => (pct === null ? null : wholePercent(pct));
  return rows
    .map((r) => {
      const voted = shown(r.participationPct);
      const rationales = shown(r.rationalePct);
      const [key, tie] = column === 'voted' ? [voted, rationales] : [rationales, voted];
      return { id: r.drepId, key, tie, power: parsePower(r.votingPower) };
    })
    .sort((a, b) =>
      compareDesc(a.key, b.key) || compareDesc(a.tie, b.tie) || compareDesc(a.power, b.power) || compareId(a.id, b.id))
    .map((r) => r.id);
}

/**
 * One page of the default view: the ids to load, the id the divider row goes
 * before (keyed on the id, so a skipped id cannot shift it) and whether a next
 * page exists. No divider when the first group is empty or is the whole list.
 */
export function drepListPage(
  ids: string[],
  firstGroupSize: number,
  offset: number,
  pageSize: number,
): { pageIds: string[]; dividerBeforeId: string | null; hasNext: boolean } {
  const pageIds = ids.slice(offset, offset + pageSize);
  const splitsHere = firstGroupSize > 0 && firstGroupSize < ids.length && firstGroupSize >= offset && firstGroupSize < offset + pageSize;
  return {
    pageIds,
    dividerBeforeId: splitsHere ? ids[firstGroupSize] : null,
    hasNext: ids.length > offset + pageSize,
  };
}

export interface DrepListUrlState {
  /** The valid `sort` the URL carries, or null for a bare URL. From explicitDrepListSort. */
  sortInUrl: DrepListSort | null;
  /** True when the URL has all=1. */
  all: boolean;
  /** Group id string of the group filter, or null. */
  group: string | null;
}

/**
 * Href of a link inside the list: always the full path "/dreps/" plus the query, never a bare
 * query string. An empty href would resolve to the current URL and keep its query.
 * Param order: page, all, sort, group. `change.sort` is the sort control: always explicit, page dropped.
 */
export function drepListHref(
  state: DrepListUrlState,
  change: { sort?: DrepListSort; all?: boolean; group?: null; page?: number } = {},
): string {
  const all = change.all ?? state.all;
  const sort = change.sort ?? state.sortInUrl;
  const group = change.group === null ? null : state.group;
  const parts: string[] = [];
  if (change.sort === undefined && change.page !== undefined) parts.push(`page=${change.page}`);
  if (all) parts.push('all=1');
  if (sort) parts.push(`sort=${sort}`);
  // Group ids are bech32, safe in a query without encoding.
  if (group) parts.push(`group=${group}`);
  return parts.length ? `/dreps/?${parts.join('&')}` : '/dreps/';
}

/** The standing line of the signed-in DRep's card in the default view. */
export function firstGroupStandingLine(
  miss: FirstGroupMiss | null,
  participationPct: number | null,
  floorLovelace: bigint,
): string {
  const voted = participationPct === null ? '' : `Voted on ${wholePercent(participationPct)}% of governance actions. `;
  switch (miss) {
    case null:
      return `${voted}In the first group.`;
    case 'inactive':
      return `${voted}Not active, so not in the first group.`;
    case 'no_name':
      return `${voted}Not in the first group: your DRep metadata has no name.`;
    case 'below_floor':
      return `${voted}Not in the first group: voting power is below ${(floorLovelace / 1_000_000n).toLocaleString('en-US')} ada.`;
    case 'no_report_card':
      return `${voted}Not in the first group: no participation figure yet.`;
    case 'below_threshold':
      return `${voted}The first group starts at ${FIRST_GROUP_MIN_PARTICIPATION_PCT}%.`;
    case 'do_not_list':
      return `${voted}Not in the first group: your DRep metadata sets doNotList.`;
  }
}
