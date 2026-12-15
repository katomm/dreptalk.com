/// <reference types="@cloudflare/workers-types" />
// Reads for the /constitution/ viewer. See constitution/sync.ts for how the
// rows are written: a body is present only after it matched the anchor hash.

export interface ConstitutionVersionMeta {
  actionId: string;
  enactedEpoch: number;
  anchorUrl: string;
  anchorHash: string;
  scriptHash: string | null;
  hasText: boolean;
  fetchedAt: number | null;
}

export interface ConstitutionVersion extends ConstitutionVersionMeta {
  body: string | null;
}

interface Row {
  action_id: string;
  enacted_epoch: number;
  anchor_url: string;
  anchor_hash: string;
  script_hash: string | null;
  has_text: number;
  fetched_at: number | null;
  body?: string | null;
}

function toMeta(r: Row): ConstitutionVersionMeta {
  return {
    actionId: r.action_id,
    enactedEpoch: r.enacted_epoch,
    anchorUrl: r.anchor_url,
    anchorHash: r.anchor_hash,
    scriptHash: r.script_hash,
    hasText: r.has_text === 1,
    fetchedAt: r.fetched_at,
  };
}

const META_COLUMNS =
  'action_id, enacted_epoch, anchor_url, anchor_hash, script_hash, (body IS NOT NULL) AS has_text, fetched_at';

/** Every enacted version, newest first, without the text. */
export async function listConstitutionVersions(db: D1Database): Promise<ConstitutionVersionMeta[]> {
  const rows = (await db.prepare(`SELECT ${META_COLUMNS} FROM constitution_versions ORDER BY enacted_epoch DESC, action_id DESC`).all<Row>()).results ?? [];
  return rows.map(toMeta);
}

/**
 * One version with its text, by enactment epoch. Two constitutions enacted in
 * the same epoch would share the URL, the same tie-break as the list picks one.
 */
export async function getConstitutionVersion(db: D1Database, enactedEpoch: number): Promise<ConstitutionVersion | null> {
  const r = await db
    .prepare(`SELECT ${META_COLUMNS}, body FROM constitution_versions WHERE enacted_epoch = ? ORDER BY action_id DESC LIMIT 1`)
    .bind(enactedEpoch)
    .first<Row>();
  return r ? { ...toMeta(r), body: r.body ?? null } : null;
}
