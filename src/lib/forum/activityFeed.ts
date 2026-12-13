/// <reference types="@cloudflare/workers-types" />
// Reads the newest activity events and hydrates them into ready view models for
// the "Latest activity" feed (homepage + /discussions). All hydration is batched
// through existing loaders (getTopicsByIds, getGovernanceActionsByTopicIds,
// loadAuthorIdentities), so there is no N+1. Events whose topic was deleted are
// dropped, so removed content never surfaces in the feed.

import { getActivityPage, type ActivityKind, type ActivityRow, type GroupActivityKind } from '../db/activity.js';
import { groupIdString } from '../groups/ids.js';
import { hostedAvatarHash } from '../groups/view.js';
import { getTopicsByIds, type Topic } from '../db/forum.js';
import { getGovernanceActionsByTopicIds } from '../db/governance.js';
import { getParticipantCounts } from '../db/discussions.js';
import { loadAuthorIdentities, type AuthorDescriptor } from './author.js';
import { getCategory } from '../../../config/categories.js';

export type ActivityFilter = 'all' | 'governance' | 'comments';

// Tab order + labels for the /discussions feed; the single source of both. The
// 'comments' filter covers all human forum activity (new topics and replies),
// so its tab reads "Discussion", not "Comments" (which would undersell the
// topic-starts it also includes).
export const ACTIVITY_TABS: readonly { filter: ActivityFilter; label: string }[] = [
  { filter: 'all', label: 'All' },
  { filter: 'governance', label: 'Governance Actions' },
  { filter: 'comments', label: 'Discussion' },
];

const VALID_FILTERS = new Set<string>(ACTIVITY_TABS.map((t) => t.filter));

// Default tab/feed: everything, so the feed shows the full picture of what is
// happening across governance and discussion. The "Discussion" tab still narrows
// to human forum activity (topics + replies) for anyone who wants only that.
export const DEFAULT_ACTIVITY_FILTER: ActivityFilter = 'all';

/** Parses the ?filter= param; defaults to the full feed for anything unrecognized. */
export function parseActivityFilter(value: string | null): ActivityFilter {
  return value && VALID_FILTERS.has(value) ? (value as ActivityFilter) : DEFAULT_ACTIVITY_FILTER;
}

export interface ActivityEvent {
  kind: ActivityKind;
  createdAt: number;
  /**
   * When we learned of the event, which for governance is days after createdAt
   * (the on-chain epoch boundary). Read this, not createdAt, when comparing
   * against a notification cursor; null only on rows predating migration 0067.
   */
  notifiedAt: number | null;
  /** Resolved author, or null for system events (gov_created, gov_status). */
  actor: AuthorDescriptor | null;
  topic: {
    title: string;
    slug: string;
    categoryName: string;
    source: Topic['source'];
    postCount: number;
  };
  /** Current governance status, for the badge on gov_created / gov_status. */
  governanceStatus: string | null;
  /** The from/to of a gov_status event; null otherwise. */
  statusTransition: { from: string; to: string } | null;
  /** Reply post id for the deep link on reply_created; null otherwise. */
  refPostId: string | null;
  /** Distinct posters on the topic, only computed when withParticipants is set; null otherwise. */
  participants: number | null;
}

/** A DRep group founded or dissolved, as one feed line. */
export interface GroupActivityEvent {
  kind: GroupActivityKind;
  createdAt: number;
  notifiedAt: number | null;
  group: { id: string; name: string | null; imageHash: string | null };
}

export type FeedEvent = ActivityEvent | GroupActivityEvent;

export const isGroupEvent = (e: FeedEvent): e is GroupActivityEvent => e.kind === 'group_founded' || e.kind === 'group_dissolved';

const isGroupRow = (r: ActivityRow) => r.type === 'group_founded' || r.type === 'group_dissolved';

/** The group reference a group row carries in its payload. */
function groupRef(payload: string | null): { tx: string; ix: number } | null {
  try {
    const p = JSON.parse(payload ?? '') as { tx?: unknown; ix?: unknown };
    return typeof p.tx === 'string' && typeof p.ix === 'number' ? { tx: p.tx, ix: p.ix } : null;
  } catch {
    return null;
  }
}

/** Name and hosted image of each group, by `tx#ix`. A page holds at most 50 rows, so one bounded read. */
async function groupProfiles(db: D1Database, refs: Array<{ tx: string; ix: number }>): Promise<Map<string, { name: string | null; image: string | null }>> {
  const out = new Map<string, { name: string | null; image: string | null }>();
  if (refs.length === 0) return out;
  const res = await db
    .prepare(
      `SELECT lower(hex(group_tx)) AS tx, group_ix AS ix, name, image FROM drep_group_profiles
       WHERE lower(hex(group_tx)) || '#' || group_ix IN (${refs.map(() => '?').join(', ')})`,
    )
    .bind(...refs.map((r) => `${r.tx}#${r.ix}`))
    .all<{ tx: string; ix: number; name: string | null; image: string | null }>();
  for (const r of res.results ?? []) out.set(`${r.tx}#${r.ix}`, { name: r.name, image: r.image });
  return out;
}

function parseTransition(payload: string | null): { from: string; to: string } | null {
  if (!payload) return null;
  try {
    const p = JSON.parse(payload) as { from?: unknown; to?: unknown };
    if (typeof p.from === 'string' && typeof p.to === 'string') return { from: p.from, to: p.to };
  } catch {
    // Malformed payload: treat as no transition rather than throwing in a render path.
  }
  return null;
}

/**
 * Loads one page of activity events as ready view models, newest first, for the
 * given type filter. getActivityPage already excludes deleted-topic events in SQL,
 * so the returned total matches the rows. Hydration is batched (topics, authors,
 * governance). Default limit 20, capped at 50.
 */
export async function loadActivityFeed(
  db: D1Database,
  opts: { filter?: ActivityFilter; limit: number; offset?: number; withParticipants?: boolean },
): Promise<{ events: FeedEvent[]; total: number }> {
  const filter = opts.filter ?? DEFAULT_ACTIVITY_FILTER;
  const limit = Math.min(Math.max(opts.limit, 1), 50);
  const offset = Math.max(opts.offset ?? 0, 0);

  const { rows: all, total } = await getActivityPage(db, { filter, limit, offset });
  if (all.length === 0) return { events: [], total };
  const rows = all.filter((r) => !isGroupRow(r));
  const groupRows = all.flatMap((r) => {
    const ref = isGroupRow(r) ? groupRef(r.payload) : null;
    return ref ? [{ r, ref }] : [];
  });

  const topicIds = [...new Set(rows.map((r) => r.topic_id))];
  const topicsById = await getTopicsByIds(db, topicIds);

  // Defensive: a topic deleted between the page query and this read would still be
  // returned by getTopicsByIds; drop those so removed content never renders.
  const live = rows.filter((r) => {
    const t = topicsById.get(r.topic_id);
    return t && !t.deleted;
  });

  const govTopicIds = live
    .filter((r) => topicsById.get(r.topic_id)?.source === 'governance')
    .map((r) => r.topic_id);
  const liveTopicIds = [...new Set(live.map((r) => r.topic_id))];

  const [identities, govByTopic, participantsMap, profiles] = await Promise.all([
    loadAuthorIdentities(db, live.map((r) => r.actor_id)),
    govTopicIds.length ? getGovernanceActionsByTopicIds(db, govTopicIds) : Promise.resolve(new Map()),
    opts.withParticipants ? getParticipantCounts(db, liveTopicIds) : Promise.resolve(null),
    groupProfiles(db, groupRows.map((g) => g.ref)),
  ]);

  const groupEvents = new Map<string, GroupActivityEvent>(
    groupRows.map(({ r, ref }) => {
      const p = profiles.get(`${ref.tx}#${ref.ix}`);
      return [
        r.id,
        {
          kind: r.type as GroupActivityKind,
          createdAt: r.created_at,
          notifiedAt: r.notified_at ?? null,
          group: { id: groupIdString({ txHash: ref.tx, index: ref.ix }), name: p?.name ?? null, imageHash: hostedAvatarHash(p?.image) },
        },
      ];
    }),
  );

  const topicEvents = new Map<string, ActivityEvent>(
    live.map((r) => {
      // Non-null: live was filtered to events whose topic is present.
      const t = topicsById.get(r.topic_id)!;
      const gov = govByTopic.get(r.topic_id);
      const transition = r.type === 'gov_status' ? parseTransition(r.payload) : null;
      const e: ActivityEvent = {
        kind: r.type as ActivityKind,
        createdAt: r.created_at,
        notifiedAt: r.notified_at ?? null,
        actor: r.actor_id ? identities.describe(r.actor_id) : null,
        topic: {
          title: t.title,
          slug: t.slug,
          categoryName: getCategory(t.category_slug)?.name ?? t.category_slug,
          source: t.source,
          postCount: t.post_count,
        },
        governanceStatus: gov?.status ?? transition?.to ?? null,
        statusTransition: transition,
        refPostId: r.ref_post_id,
        participants: participantsMap ? (participantsMap.get(r.topic_id) ?? 0) : null,
      };
      return [r.id, e];
    }),
  );

  // Back in page order, group lines among the topic lines.
  const events = all.flatMap((r) => {
    const e = groupEvents.get(r.id) ?? topicEvents.get(r.id);
    return e ? [e] : [];
  });
  return { events, total };
}
