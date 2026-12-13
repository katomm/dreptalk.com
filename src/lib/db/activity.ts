/// <reference types="@cloudflare/workers-types" />
// Append only forum activity event log: an insert builder used by the emission
// sites (createTopic, createPost, opted-in vote-rationale cross-posts, gov sync
// discovery, gov tally sync) and the single read query that powers the "Latest
// activity" feed. The feed's hydration (titles, authors, governance) lives in
// src/lib/forum/activityFeed.ts.

import { sqlPlaceholders, DB_NOW_MS } from './sql.js';

export type ActivityKind = 'topic_created' | 'reply_created' | 'gov_created' | 'gov_status';

/**
 * Feed rows that are read from the DRep group store instead of the activity log: a group's founding
 * and its dissolution. They only show in the 'all' feed.
 */
export type GroupActivityKind = 'group_founded' | 'group_dissolved';

/**
 * Builds the SQL placeholder and bind list for a notified_at column: `'db-now'`
 * stamps the database clock inline (no bind), anything else falls back to the
 * given value and binds it as a placeholder. Shared by activityInsert and
 * insertGovStatusEventIfNew, whose INSERT statements both end with this column.
 */
function notifiedAtValue(notifiedAt: number | 'db-now' | undefined, fallback: number): { sql: string; binds: unknown[] } {
  if (notifiedAt === 'db-now') return { sql: DB_NOW_MS, binds: [] };
  return { sql: '?', binds: [notifiedAt ?? fallback] };
}

// Raw row shape as stored in D1. payload is a JSON string (or null); the feed
// loader parses it for gov_status.
export interface ActivityRow {
  id: string;
  type: ActivityKind | GroupActivityKind;
  actor_id: string | null;
  topic_id: string;
  ref_post_id: string | null;
  payload: string | null;
  created_at: number;
  /**
   * Detection time (migration 0067). Set on every insert, so it is only null on
   * rows read through a query that does not select it.
   */
  notified_at?: number | null;
}

/**
 * Builds an INSERT for one activity event as a prepared statement, so callers
 * can append it to their existing D1 batch (the event is then atomic with the
 * write that caused it). The id is a fresh UUID; payload is JSON-encoded when
 * present. System events (gov_created, gov_status) pass no actorId.
 *
 * createdAt is the feed date (for governance events, the on-chain epoch
 * boundary, which may be days in the past). notifiedAt is when we LEARNED of
 * the event and defaults to createdAt; governance events pass the real
 * detection time so a back-dated action still counts as new against the
 * notification cursors (see migration 0067 and govThreadsSinceSql).
 * `'db-now'` stamps the database clock (DB_NOW_MS). Governance events use it,
 * since notified_at is what the delivery cursors compare against.
 *
 * `guard`, when given, conditions the insert on `EXISTS (guard.sql)`, so the
 * event is written only together with the guarded write it belongs to.
 */
export function activityInsert(
  db: D1Database,
  a: {
    type: ActivityKind;
    topicId: string;
    actorId?: string | null;
    refPostId?: string | null;
    payload?: Record<string, unknown> | null;
    createdAt: number;
    notifiedAt?: number | 'db-now';
  },
  guard?: { sql: string; binds: unknown[] },
): D1PreparedStatement {
  const notified = notifiedAtValue(a.notifiedAt, a.createdAt);
  const binds: unknown[] = [
    crypto.randomUUID(),
    a.type,
    a.actorId ?? null,
    a.topicId,
    a.refPostId ?? null,
    a.payload ? JSON.stringify(a.payload) : null,
    a.createdAt,
    ...notified.binds,
  ];
  const values = `?, ?, ?, ?, ?, ?, ?, ${notified.sql}`;
  const source = guard ? `SELECT ${values} WHERE EXISTS (${guard.sql})` : `VALUES (${values})`;
  return db
    .prepare(
      `INSERT INTO activity (id, type, actor_id, topic_id, ref_post_id, payload, created_at, notified_at)
       ${source}`,
    )
    .bind(...binds, ...(guard ? guard.binds : []));
}

/**
 * Statement that moves a topic's gov_created feed event to the given date (the
 * exact on-chain submission time). Returned unrun so the governance post-date
 * backfill batches it with the topic-timestamp statements: the topic and its
 * feed event move atomically, keeping the two in agreement. notified_at is
 * deliberately untouched: it is the detection-time cursor value the
 * notification paths compare on (see govThreadsSinceSql), and rewriting it
 * would re-notify already-seen actions. A topic without such an event
 * (predating the activity feed) is a no-op.
 */
export function buildSetGovCreatedEventDate(db: D1Database, topicId: string, createdAt: number): D1PreparedStatement {
  return db
    .prepare("UPDATE activity SET created_at = ? WHERE type = 'gov_created' AND topic_id = ?")
    .bind(createdAt, topicId);
}

/**
 * Records a gov_status transition event, but only if one for the same topic and
 * target status does not already exist. A terminal transition happens once per
 * topic, so (topic_id, payload.to) is its stable identity: two overlapping tally
 * runs (both holding the pre-transition status), or a re-run over an
 * already-recorded transition, cannot double-post the same milestone to the feed.
 * The guard is a single INSERT ... WHERE NOT EXISTS, so it stays cheap and needs
 * no separate read.
 */
export async function insertGovStatusEventIfNew(
  db: D1Database,
  a: { topicId: string; from: string; to: string; createdAt: number; notifiedAt?: number | 'db-now' },
): Promise<void> {
  const notified = notifiedAtValue(a.notifiedAt, a.createdAt);
  const binds: unknown[] = [
    crypto.randomUUID(),
    a.topicId,
    JSON.stringify({ from: a.from, to: a.to }),
    a.createdAt,
    ...notified.binds,
    a.topicId,
    a.to,
  ];
  await db
    .prepare(
      `INSERT INTO activity (id, type, actor_id, topic_id, ref_post_id, payload, created_at, notified_at)
       SELECT ?, 'gov_status', NULL, ?, NULL, ?, ?, ${notified.sql}
       WHERE NOT EXISTS (
         SELECT 1 FROM activity
         WHERE type = 'gov_status' AND topic_id = ? AND json_extract(payload, '$.to') = ?
       )`,
    )
    .bind(...binds)
    .run();
}

// Activity types each feed filter includes. 'all' is handled by skipping the type
// clause entirely. Constant per filter (never user input). 'comments' is all human
// forum activity: a new topic by a person counts like a reply, so it is included
// here (governance covers the system on-chain events). Together they partition the
// four types: every event is in exactly one of governance/comments.
const FILTER_TYPES: Record<'governance' | 'comments', ActivityKind[]> = {
  governance: ['gov_created', 'gov_status'],
  comments: ['topic_created', 'reply_created'],
};

// The block time of a group transaction, from the transaction row or, before that is filled, the
// ledger row of the same transaction.
const groupTxTime = (col: string) =>
  `(SELECT COALESCE(t.block_time, (SELECT l.block_time FROM drep_group_ledger l WHERE l.tx_hash = t.tx_hash LIMIT 1)) * 1000
    FROM drep_group_txs t WHERE t.tx_hash = g.${col})`;

// A group shows once a DRep has joined it, so a group nobody ever joined (anyone can found one for
// a transaction fee) never reaches the feed. topic_id carries the group key, its rows join no topic.
// payload holds the group reference the feed hydrates the name and image from.
const groupEvent = (kind: GroupActivityKind, col: 'created_tx' | 'dissolved_tx') =>
  `SELECT '${kind}:' || lower(hex(g.group_tx)) || '#' || g.group_ix AS id, '${kind}' AS type, NULL AS actor_id,
          'group:' || lower(hex(g.group_tx)) || '#' || g.group_ix AS topic_id, NULL AS ref_post_id,
          json_object('tx', lower(hex(g.group_tx)), 'ix', g.group_ix) AS payload,
          ${groupTxTime(col)} AS created_at, ${groupTxTime(col)} AS notified_at
   FROM drep_groups g
   WHERE (g.counted_members >= 1 OR g.former >= 1)${col === 'dissolved_tx' ? ' AND g.dissolved_tx IS NOT NULL' : ''}`;

const GROUP_EVENTS = `SELECT * FROM (${groupEvent('group_founded', 'created_tx')} UNION ALL ${groupEvent('group_dissolved', 'dissolved_tx')})
  WHERE created_at IS NOT NULL`;

/**
 * One page of activity events for a feed filter, newest first, joined to topics
 * so deleted-topic events are excluded in SQL (the count then matches the rows).
 * 'all' applies no type clause; 'governance'/'comments' restrict by type. Returns
 * the page rows plus the full matching count for pagination. limit clamped to
 * [1,50]; offset >= 0. The id DESC tiebreaker keeps equal-created_at order stable.
 */
export async function getActivityPage(
  db: D1Database,
  opts: { filter: 'all' | 'governance' | 'comments'; limit: number; offset: number },
): Promise<{ rows: ActivityRow[]; total: number }> {
  const limit = Math.min(Math.max(opts.limit, 1), 50);
  const offset = Math.max(opts.offset, 0);

  const types = opts.filter === 'all' ? [] : FILTER_TYPES[opts.filter];
  const typeClause = types.length ? ` AND a.type IN (${sqlPlaceholders(types)})` : '';
  // One row per thread: its newest event within the filter. A governance action
  // therefore always reads its current status ("ratified" until it flips to
  // "enacted", never both), and a busy discussion shows once with its latest
  // reply instead of once per reply. The row already carries the reply and
  // participant counts. rn = 1 is the row to show.
  const cols = 'a.id, a.type, a.actor_id, a.topic_id, a.ref_post_id, a.payload, a.created_at';
  const partition = 'PARTITION BY a.topic_id';
  // notified_at is reported as the partition's NEWEST detection time, not the
  // surviving row's own: the collapse picks by created_at, so a thread whose
  // gov_created was discovered late would otherwise report the older gov_status
  // detection time. This makes the returned value mean "when this thread last had
  // news", matching govThreadsSinceSql's per-thread notification semantics, so the
  // inbox's unread marker and the header badge agree.
  // The 'all' feed also carries DRep groups. A group's founding and dissolution share its key as
  // topic_id, so a dissolved group shows once, as dissolved.
  const logged = `SELECT ${cols}, a.notified_at FROM activity a JOIN topics t ON t.id = a.topic_id WHERE t.deleted = 0${typeClause}`;
  const source = opts.filter === 'all' ? `${logged} UNION ALL ${GROUP_EVENTS}` : logged;
  const ranked =
    `SELECT ${cols},
            MAX(a.notified_at) OVER (${partition}) AS notified_at,
            ROW_NUMBER() OVER (
              ${partition}
              ORDER BY a.created_at DESC, a.id DESC
            ) AS rn
     FROM (${source}) a`;
  const base = `FROM (${ranked}) a WHERE a.rn = 1`;

  const [pageRes, countRow] = await Promise.all([
    db
      .prepare(`SELECT ${cols}, a.notified_at ${base} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`)
      .bind(...types, limit, offset)
      .all<ActivityRow>(),
    db.prepare(`SELECT COUNT(*) AS n ${base}`).bind(...types).first<{ n: number }>(),
  ]);

  return { rows: pageRes.results ?? [], total: countRow?.n ?? 0 };
}
