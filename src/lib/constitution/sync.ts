/// <reference types="@cloudflare/workers-types" />
// Keeps constitution_versions in step with the constitutions mainnet enacted.
//
// One Koios call lists the enacted NewConstitution actions (there are two as of
// epoch 609, a new one is a rare event). Every version whose text is missing is
// fetched from its anchor and stored only when the raw bytes match the
// on-chain hash. A failed fetch backs off, so a gateway outage costs one
// request per version per run at most, and usually far less.
//
// Mainnet on both networks: preprod has no enacted NewConstitution action, its
// constitution comes from genesis. The viewer always shows Cardano's.
import { resolveNetwork } from '../config/network.js';
import { fetchAnchorText, type AnchorFetchDeps } from '../governance/metadata.js';

const KOIOS_MAINNET = resolveNetwork('mainnet').koiosBaseUrl;
const LIST_PATH =
  '/proposal_list?proposal_type=eq.NewConstitution&enacted_epoch=not.is.null&select=proposal_id,enacted_epoch,proposal_description&order=enacted_epoch.asc';

/** Most anchor fetches per run, a guard against a sudden flood of versions. */
const FETCHES_PER_RUN = 3;
const BACKOFF_BASE_SEC = 3600;
const BACKOFF_MAX_SEC = 7 * 24 * 3600;
/** After this many failures a version is left alone until its anchor changes. */
export const MAX_ATTEMPTS = 10;

const HASH_RE = /^[0-9a-f]{64}$/;
const SCRIPT_RE = /^[0-9a-f]{56}$/;
const ACTION_RE = /^gov_action1[02-9ac-hj-np-z]{20,120}$/;
const MAX_URL_LEN = 2048;

export interface EnactedConstitution {
  actionId: string;
  enactedEpoch: number;
  anchorUrl: string;
  anchorHash: string;
  scriptHash: string | null;
}

/**
 * Reads the enacted constitutions from a Koios proposal_list answer. Untrusted
 * input: anything that does not have the exact NewConstitution shape is
 * skipped, never stored. Pure, exported for tests.
 */
export function readEnactedConstitutions(rows: unknown): EnactedConstitution[] {
  if (!Array.isArray(rows)) return [];
  const out: EnactedConstitution[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const desc = r.proposal_description as { tag?: unknown; contents?: unknown } | null;
    if (typeof r.proposal_id !== 'string' || !ACTION_RE.test(r.proposal_id)) continue;
    if (typeof r.enacted_epoch !== 'number' || !Number.isInteger(r.enacted_epoch) || r.enacted_epoch < 0) continue;
    if (!desc || desc.tag !== 'NewConstitution' || !Array.isArray(desc.contents)) continue;
    // contents is [previous action id or null, { anchor: { url, dataHash }, script }].
    const body = desc.contents.find((c) => c && typeof c === 'object' && 'anchor' in (c as object)) as
      | { anchor?: { url?: unknown; dataHash?: unknown }; script?: unknown }
      | undefined;
    const url = body?.anchor?.url;
    const hash = typeof body?.anchor?.dataHash === 'string' ? body.anchor.dataHash.toLowerCase() : null;
    if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LEN || !hash || !HASH_RE.test(hash)) continue;
    const script = typeof body?.script === 'string' && SCRIPT_RE.test(body.script.toLowerCase()) ? body.script.toLowerCase() : null;
    out.push({ actionId: r.proposal_id, enactedEpoch: r.enacted_epoch, anchorUrl: url, anchorHash: hash, scriptHash: script });
  }
  return out;
}

/** Seconds until the next attempt after `attempts` failures. Pure. */
export function backoffSec(attempts: number): number {
  return Math.min(BACKOFF_MAX_SEC, BACKOFF_BASE_SEC * 2 ** Math.max(0, attempts - 1));
}

export interface ConstitutionSyncDeps {
  fetchImpl?: typeof fetch;
  anchor?: AnchorFetchDeps;
  /** Unix seconds. */
  now: number;
}

export interface ConstitutionSyncResult {
  listed: number;
  fetched: number;
  failed: number;
}

export async function syncConstitutions(db: D1Database, deps: ConstitutionSyncDeps): Promise<ConstitutionSyncResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const res = await fetchImpl(`${KOIOS_MAINNET}${LIST_PATH}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`koios proposal_list answered ${res.status}`);
  const enacted = readEnactedConstitutions(await res.json());

  // A row whose anchor changed (never seen in practice) loses its body, so
  // the text on the page always belongs to the hash next to it.
  if (enacted.length > 0) {
    await db.batch(
      enacted.map((c) =>
        db
          .prepare(
            `INSERT INTO constitution_versions (action_id, enacted_epoch, anchor_url, anchor_hash, script_hash)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(action_id) DO UPDATE SET
               enacted_epoch = excluded.enacted_epoch,
               script_hash = excluded.script_hash,
               body = CASE WHEN constitution_versions.anchor_hash = excluded.anchor_hash THEN constitution_versions.body ELSE NULL END,
               fetched_at = CASE WHEN constitution_versions.anchor_hash = excluded.anchor_hash THEN constitution_versions.fetched_at ELSE NULL END,
               attempts = CASE WHEN constitution_versions.anchor_hash = excluded.anchor_hash THEN constitution_versions.attempts ELSE 0 END,
               next_attempt_at = CASE WHEN constitution_versions.anchor_hash = excluded.anchor_hash THEN constitution_versions.next_attempt_at ELSE 0 END,
               anchor_url = excluded.anchor_url,
               anchor_hash = excluded.anchor_hash`,
          )
          .bind(c.actionId, c.enactedEpoch, c.anchorUrl, c.anchorHash, c.scriptHash),
      ),
    );
  }

  const due =
    (
      await db
        .prepare(
          `SELECT action_id, anchor_url, anchor_hash, attempts FROM constitution_versions
            WHERE body IS NULL AND next_attempt_at <= ? AND attempts < ?
            ORDER BY enacted_epoch DESC LIMIT ?`,
        )
        .bind(deps.now, MAX_ATTEMPTS, FETCHES_PER_RUN)
        .all<{ action_id: string; anchor_url: string; anchor_hash: string; attempts: number }>()
    ).results ?? [];

  let fetched = 0;
  let failed = 0;
  for (const row of due) {
    const doc = await fetchAnchorText(row.anchor_url, row.anchor_hash, deps.anchor);
    if (doc.status === 'ok') {
      await db
        .prepare(
          `UPDATE constitution_versions SET body = ?, fetched_at = ?, last_status = 'ok', attempts = 0, next_attempt_at = 0
            WHERE action_id = ? AND anchor_hash = ?`,
        )
        .bind(doc.text, deps.now, row.action_id, row.anchor_hash)
        .run();
      fetched++;
    } else {
      const attempts = row.attempts + 1;
      await db
        .prepare(
          'UPDATE constitution_versions SET attempts = ?, last_status = ?, next_attempt_at = ? WHERE action_id = ?',
        )
        .bind(attempts, doc.status, deps.now + backoffSec(attempts), row.action_id)
        .run();
      failed++;
    }
  }
  return { listed: enacted.length, fetched, failed };
}
