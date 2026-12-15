import {
  ADDENDUM_RETRY_BASE_SEC,
  ADDENDUM_RETRY_MAX_SEC,
  ADDENDUM_ANCHORS_PER_ADDENDUM_MAX,
  ADDENDUM_UNVERIFIED_PER_ACTION_MAX,
  ADDENDUM_VERIFIED_STATUSES,
} from './constants.js';
import { isRecord } from '../util/isRecord.js';
import type {
  AddendumAuthorSet,
  AddendumAuthorSetStatus,
  AddendumBindingStatement,
  AddendumExternalUpdate,
  AddendumFetchStatus,
  AddendumReference,
  AddendumVerificationStatus,
  AddendumWarning,
  AnchorUriStatus,
  StoredAddendum,
  VerifiedAuthorKey,
  VerifiedDocumentSigner,
} from './types.js';

// SQL list of the verified statuses, for the queries below. Built from a constant, never from input.
const VERIFIED_STATUS_SQL = ADDENDUM_VERIFIED_STATUSES.map((st) => `'${st}'`).join(', ');

// One action's addendums: every verified one plus the earliest anchored
// `ADDENDUM_UNVERIFIED_PER_ACTION_MAX` of the rest. Binds (ga_id, cap).
const CAPPED_ADDENDUMS_SQL = `
  SELECT *
    FROM (
      SELECT a.*,
             CASE WHEN a.verification_status IN (${VERIFIED_STATUS_SQL}) THEN 0
                  ELSE ROW_NUMBER() OVER (
                         PARTITION BY a.verification_status IN (${VERIFIED_STATUS_SQL})
                         ORDER BY a.first_abs_slot ASC, a.first_tx_index ASC
                       )
             END AS unverified_rank
        FROM ga_addendums a
       WHERE a.ga_id = ?
    )
   WHERE unverified_rank <= ?`;

export interface AddendumSyncStateRow {
  lastBlockHeight: number;
  lastBlockHash: string | null;
  lastSyncedAt: number | null;
}

export interface AddendumAnchorInsert {
  txHash: string;
  gaId: string;
  dataHash: string;
  uri: string;
  blockHeight: number;
  blockHash: string;
  absSlot: number;
  txIndex: number;
  blockTime: number;
  discoveredAt: number;
}

export interface ActionNeedingAuthorSet {
  gaId: string;
  type: string;
  anchorUrl: string | null;
  anchorHash: string | null;
  deposit: string | null;
  returnAddress: string | null;
  onchainPayload: string | null;
  existingAttempts: number;
}

export interface AddendumEvalQueueItem {
  addendum: StoredAddendum;
  returnAddress: string | null;
}

interface StoredAddendumDbRow {
  ga_id: string;
  data_hash: string;
  first_tx_hash: string;
  first_uri: string;
  first_block_height: number;
  first_abs_slot: number;
  first_tx_index: number;
  first_block_time: number;
  anchor_count: number;
  fetch_status: string;
  fetch_attempts: number;
  body_hash: string | null;
  valid_signers_json: string;
  invalid_witness_count: number;
  total_witness_count: number;
  doc_type: string | null;
  signed_gov_action_id: string | null;
  action_match: number;
  update_type: string | null;
  sequence_number: number | null;
  supersedes: number | null;
  update_context_html: string | null;
  binding_statements_json: string | null;
  references_json: string | null;
  comment: string | null;
  external_updates_json: string | null;
  extract_warnings_json: string;
  verification_status: string;
  signed_original_count: number;
  original_author_count: number | null;
  matched_authors_json: string;
  warnings_json: string;
  evaluated_at: number | null;
  updated_at: number;
}

function safeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function safeJsonNullableArray<T>(raw: string | null | undefined): T[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function mapAddendumRow(r: StoredAddendumDbRow): StoredAddendum {
  return {
    gaId: r.ga_id,
    dataHash: r.data_hash,
    firstTxHash: r.first_tx_hash,
    firstUri: r.first_uri,
    firstBlockHeight: r.first_block_height,
    firstAbsSlot: r.first_abs_slot,
    firstTxIndex: r.first_tx_index,
    firstBlockTime: r.first_block_time,
    anchorCount: r.anchor_count,
    fetchStatus: r.fetch_status as AddendumFetchStatus,
    fetchAttempts: r.fetch_attempts,
    bodyHash: r.body_hash,
    validSigners: safeJsonArray<VerifiedDocumentSigner>(r.valid_signers_json),
    invalidWitnessCount: r.invalid_witness_count,
    totalWitnessCount: r.total_witness_count,
    docType: r.doc_type,
    signedGovActionId: r.signed_gov_action_id,
    actionMatch: r.action_match === 1,
    updateType: r.update_type,
    sequenceNumber: r.sequence_number,
    supersedes: r.supersedes,
    updateContextHtml: r.update_context_html,
    bindingStatements: safeJsonNullableArray<AddendumBindingStatement>(r.binding_statements_json),
    references: safeJsonNullableArray<AddendumReference>(r.references_json),
    comment: r.comment,
    externalUpdates: safeJsonNullableArray<AddendumExternalUpdate>(r.external_updates_json),
    extractWarnings: safeJsonArray<AddendumWarning>(r.extract_warnings_json),
    verificationStatus: r.verification_status as AddendumVerificationStatus,
    signedOriginalCount: r.signed_original_count,
    originalAuthorCount: r.original_author_count,
    matchedAuthors: safeJsonArray<VerifiedAuthorKey>(r.matched_authors_json),
    warnings: safeJsonArray<AddendumWarning>(r.warnings_json),
    evaluatedAt: r.evaluated_at,
    updatedAt: r.updated_at,
  };
}

export async function getAddendumSyncState(db: D1Database): Promise<AddendumSyncStateRow> {
  const row = await db
    .prepare(
      'SELECT last_block_height, last_block_hash, last_synced_at FROM ga_addendum_sync_state WHERE id = 1',
    )
    .first<{
      last_block_height: number;
      last_block_hash: string | null;
      last_synced_at: number | null;
    }>();
  if (!row) {
    return { lastBlockHeight: -1, lastBlockHash: null, lastSyncedAt: null };
  }
  return {
    lastBlockHeight: row.last_block_height,
    lastBlockHash: row.last_block_hash,
    lastSyncedAt: row.last_synced_at,
  };
}

export async function setAddendumSyncState(
  db: D1Database,
  state: AddendumSyncStateRow,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ga_addendum_sync_state (id, last_block_height, last_block_hash, last_synced_at)
       VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_block_height = excluded.last_block_height,
         last_block_hash = excluded.last_block_hash,
         last_synced_at = excluded.last_synced_at`,
    )
    .bind(state.lastBlockHeight, state.lastBlockHash, state.lastSyncedAt)
    .run();
}

async function refreshLogicalAddendumAnchor(
  db: D1Database,
  gaId: string,
  dataHash: string,
  updatedAt: number,
): Promise<void> {
  const stats = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM ga_addendum_anchors
       WHERE ga_id = ? AND data_hash = ?`,
    )
    .bind(gaId, dataHash)
    .first<{ cnt: number }>();

  const count = stats?.cnt ?? 0;
  if (count <= 0) {
    await db
      .prepare('DELETE FROM ga_addendums WHERE ga_id = ? AND data_hash = ?')
      .bind(gaId, dataHash)
      .run();
    return;
  }

  const earliest = await db
    .prepare(
      `SELECT tx_hash, uri, block_height, abs_slot, tx_index, block_time
       FROM ga_addendum_anchors
       WHERE ga_id = ? AND data_hash = ?
       ORDER BY abs_slot ASC, tx_index ASC, tx_hash ASC
       LIMIT 1`,
    )
    .bind(gaId, dataHash)
    .first<{
      tx_hash: string;
      uri: string;
      block_height: number;
      abs_slot: number;
      tx_index: number;
      block_time: number;
    }>();

  if (!earliest) return;

  const existing = await db
    .prepare(
      `SELECT anchor_count, fetch_status
       FROM ga_addendums
       WHERE ga_id = ? AND data_hash = ?`,
    )
    .bind(gaId, dataHash)
    .first<{ anchor_count: number; fetch_status: string }>();

  const shouldResetFailedFetch =
    existing != null && count > existing.anchor_count && existing.fetch_status !== 'ok';

  await db
    .prepare(
      `INSERT INTO ga_addendums (
         ga_id, data_hash, first_tx_hash, first_uri, first_block_height,
         first_abs_slot, first_tx_index, first_block_time, anchor_count, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(ga_id, data_hash) DO UPDATE SET
         first_tx_hash = excluded.first_tx_hash,
         first_uri = excluded.first_uri,
         first_block_height = excluded.first_block_height,
         first_abs_slot = excluded.first_abs_slot,
         first_tx_index = excluded.first_tx_index,
         first_block_time = excluded.first_block_time,
         anchor_count = excluded.anchor_count,
         fetch_status = CASE WHEN ? = 1 THEN 'pending' ELSE ga_addendums.fetch_status END,
         fetch_attempts = CASE WHEN ? = 1 THEN 0 ELSE ga_addendums.fetch_attempts END,
         evaluated_at = CASE WHEN ? = 1 THEN NULL ELSE ga_addendums.evaluated_at END,
         updated_at = excluded.updated_at`,
    )
    .bind(
      gaId,
      dataHash,
      earliest.tx_hash,
      earliest.uri,
      earliest.block_height,
      earliest.abs_slot,
      earliest.tx_index,
      earliest.block_time,
      count,
      updatedAt,
      shouldResetFailedFetch ? 1 : 0,
      shouldResetFailedFetch ? 1 : 0,
      shouldResetFailedFetch ? 1 : 0,
    )
    .run();
}

export async function upsertAddendumAnchors(
  db: D1Database,
  anchors: AddendumAnchorInsert[],
): Promise<number> {
  if (anchors.length === 0) return 0;

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO ga_addendum_anchors (
       tx_hash, ga_id, data_hash, uri, block_height, block_hash,
       abs_slot, tx_index, block_time, discovered_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  await db.batch(
    anchors.map(a =>
      stmt.bind(
        a.txHash,
        a.gaId,
        a.dataHash,
        a.uri,
        a.blockHeight,
        a.blockHash,
        a.absSlot,
        a.txIndex,
        a.blockTime,
        a.discoveredAt,
      ),
    ),
  );

  const pairs = new Map<string, { gaId: string; dataHash: string; updatedAt: number }>();
  for (const a of anchors) {
    const key = `${a.gaId}:${a.dataHash}`;
    if (!pairs.has(key)) {
      pairs.set(key, { gaId: a.gaId, dataHash: a.dataHash, updatedAt: a.discoveredAt });
    }
  }

  for (const pair of pairs.values()) {
    await refreshLogicalAddendumAnchor(db, pair.gaId, pair.dataHash, pair.updatedAt);
  }

  return anchors.length;
}

export async function pruneAnchorsAboveHeight(
  db: D1Database,
  maxKeepHeight: number,
  nowUnix: number,
): Promise<number> {
  const affected = await db
    .prepare(
      `SELECT DISTINCT ga_id, data_hash
       FROM ga_addendum_anchors
       WHERE block_height > ?`,
    )
    .bind(maxKeepHeight)
    .all<{ ga_id: string; data_hash: string }>();

  const del = await db
    .prepare('DELETE FROM ga_addendum_anchors WHERE block_height > ?')
    .bind(maxKeepHeight)
    .run();

  for (const pair of affected.results) {
    await refreshLogicalAddendumAnchor(db, pair.ga_id, pair.data_hash, nowUnix);
  }

  return del.meta.changes ?? 0;
}

export async function getAnchorUrisForAddendum(
  db: D1Database,
  gaId: string,
  dataHash: string,
): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT uri
       FROM ga_addendum_anchors
       WHERE ga_id = ? AND data_hash = ?
       ORDER BY abs_slot ASC, tx_index ASC, tx_hash ASC`,
    )
    .bind(gaId, dataHash)
    .all<{ uri: string }>();

  const seen = new Set<string>();
  const uris: string[] = [];
  for (const row of res.results) {
    if (!seen.has(row.uri)) {
      seen.add(row.uri);
      uris.push(row.uri);
    }
  }
  return uris;
}

export async function recordAnchorUriOutcomes(
  db: D1Database,
  gaId: string,
  dataHash: string,
  outcomes: readonly { uri: string; status: Exclude<AddendumFetchStatus, 'pending'> }[],
  nowUnix: number,
): Promise<void> {
  if (outcomes.length === 0) return;
  const stmt = db.prepare(
    `UPDATE ga_addendum_anchors
     SET last_fetch_status = ?, last_fetched_at = ?
     WHERE ga_id = ? AND data_hash = ? AND uri = ?`,
  );
  await db.batch(outcomes.map(o => stmt.bind(o.status, nowUnix, gaId, dataHash, o.uri)));
}

/**
 * Anchors (with per-URI fetch status) of the addendums `getAddendumsForAction`
 * returns, at most `ADDENDUM_ANCHORS_PER_ADDENDUM_MAX` per document, so
 * re-anchoring one hash over and over cannot inflate the page either.
 */
export async function getAnchorUrisWithStatusForAction(
  db: D1Database,
  gaId: string,
): Promise<Map<string, AnchorUriStatus[]>> {
  const res = await db
    .prepare(
      `SELECT data_hash, tx_hash, uri, last_fetch_status, last_fetched_at
         FROM (
           SELECT n.*,
                  ROW_NUMBER() OVER (PARTITION BY n.data_hash ORDER BY n.abs_slot ASC, n.tx_index ASC, n.tx_hash ASC) AS anchor_rank
             FROM ga_addendum_anchors n
            WHERE n.ga_id = ?
              AND n.data_hash IN (SELECT data_hash FROM (${CAPPED_ADDENDUMS_SQL}))
         )
        WHERE anchor_rank <= ?
        ORDER BY abs_slot ASC, tx_index ASC, tx_hash ASC`,
    )
    .bind(gaId, gaId, ADDENDUM_UNVERIFIED_PER_ACTION_MAX, ADDENDUM_ANCHORS_PER_ADDENDUM_MAX)
    .all<{
      data_hash: string;
      tx_hash: string;
      uri: string;
      last_fetch_status: string | null;
      last_fetched_at: number | null;
    }>();

  const out = new Map<string, AnchorUriStatus[]>();
  for (const row of res.results) {
    const list = out.get(row.data_hash) ?? [];
    list.push({
      txHash: row.tx_hash,
      uri: row.uri,
      lastFetchStatus: (row.last_fetch_status as AddendumFetchStatus | null) ?? null,
      lastFetchedAt: row.last_fetched_at ?? null,
    });
    out.set(row.data_hash, list);
  }
  return out;
}

/**
 * The next addendums to fetch, in an order that keeps a flood of junk anchors
 * from starving real ones:
 * 1. Documents DRepTalk hosts itself (only verified authors may pin) come first.
 * 2. Actions that already hold the maximum of unverified addendums go last.
 * 3. Round robin across actions: each action's best candidate before any
 *    action's second one, fresh candidates before retries.
 * Failed candidates wait out an exponential backoff before they are retried.
 */
export async function getPendingFetchAddendums(
  db: D1Database,
  opts: { maxAttempts: number; limit: number; now: number },
): Promise<StoredAddendum[]> {
  const res = await db
    .prepare(
      `WITH cand AS (
         SELECT a.*,
                ROW_NUMBER() OVER (
                  PARTITION BY a.ga_id
                  ORDER BY a.fetch_attempts ASC, a.first_abs_slot ASC, a.first_tx_index ASC
                ) AS ga_rank
           FROM ga_addendums a
          WHERE a.fetch_status IN ('pending', 'fetch-failed', 'rate-limited')
            AND a.fetch_attempts < ?
            AND (a.fetch_status = 'pending'
                 OR a.updated_at <= ? - MIN(? * (1 << MIN(a.fetch_attempts, 20)), ?))
       ),
       unverified AS (
         SELECT ga_id, COUNT(*) AS n
           FROM ga_addendums
          WHERE verification_status <> 'pending'
            AND verification_status NOT IN (${VERIFIED_STATUS_SQL})
          GROUP BY ga_id
       )
       SELECT cand.*
         FROM cand
         LEFT JOIN unverified u ON u.ga_id = cand.ga_id
        ORDER BY
          CASE WHEN EXISTS (SELECT 1 FROM gov_action_metadata m WHERE m.hash = cand.data_hash) THEN 0 ELSE 1 END,
          CASE WHEN COALESCE(u.n, 0) >= ? THEN 1 ELSE 0 END,
          cand.ga_rank ASC,
          cand.fetch_attempts ASC,
          cand.first_abs_slot ASC,
          cand.first_tx_index ASC
        LIMIT ?`,
    )
    .bind(
      opts.maxAttempts,
      opts.now,
      ADDENDUM_RETRY_BASE_SEC,
      ADDENDUM_RETRY_MAX_SEC,
      ADDENDUM_UNVERIFIED_PER_ACTION_MAX,
      opts.limit,
    )
    .all<StoredAddendumDbRow>();

  return res.results.map(mapAddendumRow);
}

export async function recordAddendumFetchFailure(
  db: D1Database,
  input: {
    gaId: string;
    dataHash: string;
    fetchStatus: Exclude<AddendumFetchStatus, 'pending' | 'ok'>;
    attempts: number;
    updatedAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE ga_addendums
       SET fetch_status = ?,
           fetch_attempts = ?,
           evaluated_at = NULL,
           updated_at = ?
       WHERE ga_id = ? AND data_hash = ?`,
    )
    .bind(input.fetchStatus, input.attempts, input.updatedAt, input.gaId, input.dataHash)
    .run();
}

export async function recordAddendumFetched(
  db: D1Database,
  input: {
    gaId: string;
    dataHash: string;
    fetchAttempts: number;
    bodyHash: string | null;
    validSigners: VerifiedDocumentSigner[];
    invalidWitnessCount: number;
    totalWitnessCount: number;
    docType: string | null;
    signedGovActionId: string | null;
    actionMatch: boolean;
    updateType: string | null;
    sequenceNumber: number | null;
    supersedes: number | null;
    updateContextHtml: string | null;
    bindingStatements: AddendumBindingStatement[] | null;
    references: AddendumReference[] | null;
    comment: string | null;
    externalUpdates: AddendumExternalUpdate[] | null;
    extractWarnings: AddendumWarning[];
    updatedAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE ga_addendums
       SET fetch_status = 'ok',
           fetch_attempts = ?,
           body_hash = ?,
           valid_signers_json = ?,
           invalid_witness_count = ?,
           total_witness_count = ?,
           doc_type = ?,
           signed_gov_action_id = ?,
           action_match = ?,
           update_type = ?,
           sequence_number = ?,
           supersedes = ?,
           update_context_html = ?,
           binding_statements_json = ?,
           references_json = ?,
           comment = ?,
           external_updates_json = ?,
           extract_warnings_json = ?,
           evaluated_at = NULL,
           updated_at = ?
       WHERE ga_id = ? AND data_hash = ?`,
    )
    .bind(
      input.fetchAttempts,
      input.bodyHash,
      JSON.stringify(input.validSigners),
      input.invalidWitnessCount,
      input.totalWitnessCount,
      input.docType,
      input.signedGovActionId,
      input.actionMatch ? 1 : 0,
      input.updateType,
      input.sequenceNumber,
      input.supersedes,
      input.updateContextHtml,
      input.bindingStatements ? JSON.stringify(input.bindingStatements) : null,
      input.references ? JSON.stringify(input.references) : null,
      input.comment,
      input.externalUpdates ? JSON.stringify(input.externalUpdates) : null,
      JSON.stringify(input.extractWarnings),
      input.updatedAt,
      input.gaId,
      input.dataHash,
    )
    .run();
}

export async function getAuthorSetForAction(
  db: D1Database,
  gaId: string,
): Promise<AddendumAuthorSet | null> {
  const row = await db
    .prepare('SELECT * FROM ga_action_author_sets WHERE ga_id = ?')
    .bind(gaId)
    .first<{
      ga_id: string;
      anchor_url: string | null;
      anchor_hash: string | null;
      status: string;
      author_keys_json: string;
      onchain_mismatch: number;
      onchain_mismatch_reason: string | null;
      attempts: number;
      verified_at: number | null;
      updated_at: number;
    }>();

  if (!row) return null;
  const parsedKeys = safeJsonArray<unknown>(row.author_keys_json).filter(
    (k): k is VerifiedAuthorKey => isRecord(k) && typeof k.pubKeyHex === 'string',
  );

  return {
    gaId: row.ga_id,
    anchorUrl: row.anchor_url,
    anchorHash: row.anchor_hash,
    status: row.status as AddendumAuthorSetStatus,
    authorKeys: parsedKeys.map(k => ({
      pubKeyHex: k.pubKeyHex,
      name: typeof k.name === 'string' ? k.name : null,
    })),
    onchainMismatch: row.onchain_mismatch === 1,
    onchainMismatchReason: row.onchain_mismatch_reason,
    attempts: row.attempts,
    verifiedAt: row.verified_at,
    updatedAt: row.updated_at,
  };
}

export async function upsertAuthorSet(db: D1Database, authorSet: AddendumAuthorSet): Promise<void> {
  const res = await db
    .prepare(
      `INSERT INTO ga_action_author_sets (
         ga_id, anchor_url, anchor_hash, status, author_keys_json,
         onchain_mismatch, onchain_mismatch_reason, attempts, verified_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(ga_id) DO UPDATE SET
         anchor_url = excluded.anchor_url,
         anchor_hash = excluded.anchor_hash,
         status = excluded.status,
         author_keys_json = excluded.author_keys_json,
         onchain_mismatch = excluded.onchain_mismatch,
         onchain_mismatch_reason = excluded.onchain_mismatch_reason,
         attempts = excluded.attempts,
         verified_at = excluded.verified_at,
         updated_at = excluded.updated_at
       WHERE ga_action_author_sets.status != 'verified'`,
    )
    .bind(
      authorSet.gaId,
      authorSet.anchorUrl,
      authorSet.anchorHash,
      authorSet.status,
      JSON.stringify(authorSet.authorKeys),
      authorSet.onchainMismatch ? 1 : 0,
      authorSet.onchainMismatchReason,
      authorSet.attempts,
      authorSet.verifiedAt,
      authorSet.updatedAt,
    )
    .run();

  if ((res.meta.changes ?? 0) > 0) {
    // Re-evaluate addendums for this action when its original author set changes.
    await db
      .prepare('UPDATE ga_addendums SET evaluated_at = NULL WHERE ga_id = ?')
      .bind(authorSet.gaId)
      .run();
  }
}

export async function getActionsNeedingAuthorSet(
  db: D1Database,
  opts: { maxAttempts: number; limit: number },
): Promise<ActionNeedingAuthorSet[]> {
  const res = await db
    .prepare(
      `SELECT DISTINCT
         ga.id AS ga_id,
         ga.type AS type,
         ga.anchor_url AS anchor_url,
         ga.anchor_hash AS anchor_hash,
         ga.deposit AS deposit,
         ga.return_address AS return_address,
         ga.onchain_payload AS onchain_payload,
         COALESCE(aas.attempts, 0) AS existing_attempts
       FROM governance_actions ga
       INNER JOIN ga_addendums ad ON ad.ga_id = ga.id
       LEFT JOIN ga_action_author_sets aas ON aas.ga_id = ga.id
       WHERE aas.ga_id IS NULL
          OR (aas.status IN ('fetch-failed', 'canonicalize-failed') AND aas.attempts < ?)
       ORDER BY ad.first_abs_slot ASC
       LIMIT ?`,
    )
    .bind(opts.maxAttempts, opts.limit)
    .all<{
      ga_id: string;
      type: string;
      anchor_url: string | null;
      anchor_hash: string | null;
      deposit: string | null;
      return_address: string | null;
      onchain_payload: string | null;
      existing_attempts: number;
    }>();

  return res.results.map(r => ({
    gaId: r.ga_id,
    type: r.type,
    anchorUrl: r.anchor_url,
    anchorHash: r.anchor_hash,
    deposit: r.deposit,
    returnAddress: r.return_address,
    onchainPayload: r.onchain_payload,
    existingAttempts: r.existing_attempts,
  }));
}

export async function getAddendumsNeedingEval(
  db: D1Database,
  limit: number,
): Promise<AddendumEvalQueueItem[]> {
  const res = await db
    .prepare(
      `SELECT ad.*, ga.return_address AS ga_return_address
       FROM ga_addendums ad
       LEFT JOIN governance_actions ga ON ga.id = ad.ga_id
       WHERE ad.evaluated_at IS NULL
       ORDER BY ad.first_abs_slot ASC, ad.first_tx_index ASC
       LIMIT ?`,
    )
    .bind(limit)
    .all<StoredAddendumDbRow & { ga_return_address: string | null }>();

  return res.results.map(r => ({
    addendum: mapAddendumRow(r),
    returnAddress: r.ga_return_address ?? null,
  }));
}

export async function updateAddendumEvaluation(
  db: D1Database,
  input: {
    gaId: string;
    dataHash: string;
    verificationStatus: AddendumVerificationStatus;
    signedOriginalCount: number;
    originalAuthorCount: number | null;
    matchedAuthors: VerifiedAuthorKey[];
    warnings: AddendumWarning[];
    evaluatedAt: number;
    updatedAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE ga_addendums
       SET verification_status = ?,
           signed_original_count = ?,
           original_author_count = ?,
           matched_authors_json = ?,
           warnings_json = ?,
           evaluated_at = ?,
           updated_at = ?
       WHERE ga_id = ? AND data_hash = ?`,
    )
    .bind(
      input.verificationStatus,
      input.signedOriginalCount,
      input.originalAuthorCount,
      JSON.stringify(input.matchedAuthors),
      JSON.stringify(input.warnings),
      input.evaluatedAt,
      input.updatedAt,
      input.gaId,
      input.dataHash,
    )
    .run();
}

/**
 * Addendums of one action in chain order: every verified one, plus at most
 * `ADDENDUM_UNVERIFIED_PER_ACTION_MAX` of the rest (the earliest anchored), so
 * a flood of unverified anchors cannot blow up the page that reads them.
 */
export async function getAddendumsForAction(
  db: D1Database,
  gaId: string,
): Promise<StoredAddendum[]> {
  const res = await db
    .prepare(`${CAPPED_ADDENDUMS_SQL} ORDER BY first_abs_slot ASC, first_tx_index ASC`)
    .bind(gaId, ADDENDUM_UNVERIFIED_PER_ACTION_MAX)
    .all<StoredAddendumDbRow>();

  return res.results.map(mapAddendumRow);
}

export interface GovernanceActionSummaryRow {
  gaId: string;
  govActionId: string | null;
  type: string;
  status: string;
  title: string | null;
  anchorUrl: string | null;
  anchorHash: string | null;
  deposit: string | null;
  returnAddress: string | null;
  onchainPayload: string | null;
}

export async function getGovernanceActionSummary(
  db: D1Database,
  gaId: string,
): Promise<GovernanceActionSummaryRow | null> {
  const row = await db
    .prepare(
      `SELECT id, proposal_id, type, status, title, anchor_url, anchor_hash,
              deposit, return_address, onchain_payload
       FROM governance_actions
       WHERE id = ?`,
    )
    .bind(gaId)
    .first<{
      id: string;
      proposal_id: string | null;
      type: string;
      status: string;
      title: string | null;
      anchor_url: string | null;
      anchor_hash: string | null;
      deposit: string | null;
      return_address: string | null;
      onchain_payload: string | null;
    }>();

  if (!row) return null;
  return {
    gaId: row.id,
    govActionId: row.proposal_id,
    type: row.type,
    status: row.status,
    title: row.title,
    anchorUrl: row.anchor_url,
    anchorHash: row.anchor_hash,
    deposit: row.deposit,
    returnAddress: row.return_address,
    onchainPayload: row.onchain_payload,
  };
}
