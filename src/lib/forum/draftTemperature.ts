/// <reference types="@cloudflare/workers-types" />
// Temperature check on a Proposal Draft: storage, the identities a session may
// answer as, the handler behind POST /api/topics/<id>/temperature, and the
// loader the draft page uses. The tally itself is draftTemperatureTally.ts.
import { PROPOSAL_DRAFTS_CATEGORY_SLUG } from '../../../config/categories.js';
import { checkRate } from '../rate.js';
import type { RateLimiter } from '../rateLimiterDO.js';
import { getUserById } from '../db/users.js';
import { drepActiveGate } from '../auth/drepActiveGate.js';
import { getActiveDrepStake } from '../db/stakeParticipation.js';
import { sqlPlaceholders } from '../db/sql.js';
import { STANCES, tallyTemperature, type Stance, type TemperatureRole, type TemperatureRow, type TemperatureTally } from './draftTemperatureTally.js';

export interface TemperatureIdentity {
  role: TemperatureRole;
  voterId: string;
}

/**
 * The on-chain identities this session answers as: a role the login verified
 * against the chain, plus the identity stored with it. A role without its id
 * gives nothing, so a half set up account can not answer anonymously.
 */
export async function temperatureIdentities(
  db: D1Database,
  user: { id: string; roles: readonly string[] } | null | undefined,
): Promise<TemperatureIdentity[]> {
  if (!user) return [];
  const wants = { drep: user.roles.includes('drep'), spo: user.roles.includes('spo'), cc: user.roles.includes('cc') };
  if (!wants.drep && !wants.spo && !wants.cc) return [];
  const row = await getUserById(db, user.id);
  if (!row) return [];
  const out: TemperatureIdentity[] = [];
  if (wants.drep && row.drep_id) out.push({ role: 'drep', voterId: row.drep_id });
  if (wants.spo && row.pool_id) out.push({ role: 'spo', voterId: row.pool_id });
  if (wants.cc && row.cc_cred) out.push({ role: 'cc', voterId: row.cc_cred });
  return out;
}

/**
 * The viewer wrote this draft: the same account, or another account carrying
 * one of the author account's on-chain identities. Accounts are created per
 * credential and never merged, so this also covers a proposer who opened the
 * draft with one key and answers with another account of the same identity.
 * A second key that shares no identity with the author's account stays an
 * accepted gap, as for draft invites.
 */
export async function isOwnDraft(
  db: D1Database,
  authorId: string,
  userId: string,
  identities: readonly TemperatureIdentity[],
): Promise<boolean> {
  if (authorId === userId) return true;
  if (identities.length === 0) return false;
  const author = await getUserById(db, authorId);
  if (!author) return false;
  return identities.some(
    (i) =>
      (i.role === 'drep' && author.drep_id === i.voterId) ||
      (i.role === 'spo' && author.pool_id === i.voterId) ||
      (i.role === 'cc' && author.cc_cred === i.voterId),
  );
}

interface DraftTopicRow {
  author_id: string;
  category_slug: string;
  deleted: number;
  locked: number;
}

async function readDraft(db: D1Database, topicId: string): Promise<DraftTopicRow | null> {
  const t = await db
    .prepare('SELECT author_id, category_slug, deleted, locked FROM topics WHERE id = ?')
    .bind(topicId)
    .first<DraftTopicRow>();
  return t && !t.deleted && t.category_slug === PROPOSAL_DRAFTS_CATEGORY_SLUG ? t : null;
}

export async function readTemperatureRows(db: D1Database, topicId: string): Promise<Array<TemperatureRow & { userId: string }>> {
  const rows =
    (
      await db
        .prepare('SELECT voter_role, voter_id, stance, user_id FROM draft_temperature WHERE topic_id = ? ORDER BY created_at')
        .bind(topicId)
        .all<{ voter_role: TemperatureRole; voter_id: string; stance: Stance; user_id: string }>()
    ).results ?? [];
  return rows.map((r) => ({ voterRole: r.voter_role, voterId: r.voter_id, stance: r.stance, userId: r.user_id }));
}

/** What the card shows about one answering DRep besides its answer. */
export interface TemperatureDrepInfo {
  name: string | null;
  slug: string | null;
  active: boolean;
}

/**
 * The tally for a draft, with the current voting power of every answering
 * DRep. The same dreps read also yields name, slug and active flag for the
 * card's list, so a page view reads the dreps table once.
 */
export async function loadTemperatureTally(
  db: D1Database,
  topicId: string,
): Promise<TemperatureTally & { rows: Array<TemperatureRow & { userId: string }>; drepInfo: Map<string, TemperatureDrepInfo> }> {
  const rows = await readTemperatureRows(db, topicId);
  const drepIds = rows.filter((r) => r.voterRole === 'drep').map((r) => r.voterId);
  const power = new Map<string, number>();
  const drepInfo = new Map<string, TemperatureDrepInfo>();
  const readDreps = async () => {
    // A draft collects at most a few hundred answers. Chunked anyway to stay
    // under the bound parameter limit.
    for (let i = 0; i < drepIds.length; i += 90) {
      const chunk = drepIds.slice(i, i + 90);
      const res =
        (
          await db
            .prepare(`SELECT drep_id, voting_power, active, name, slug FROM dreps WHERE drep_id IN (${sqlPlaceholders(chunk)})`)
            .bind(...chunk)
            .all<{ drep_id: string; voting_power: string | null; active: number; name: string | null; slug: string | null }>()
        ).results ?? [];
      for (const r of res) {
        // Only active DReps carry weight, the same set as the denominator
        // (getActiveDrepStake). An inactive DRep keeps its power on record but
        // it counts in no vote, so here it counts as zero.
        power.set(r.drep_id, r.active === 1 ? Number(r.voting_power ?? 0) || 0 : 0);
        drepInfo.set(r.drep_id, { name: r.name, slug: r.slug, active: r.active === 1 });
      }
    }
  };
  const [, active] = await Promise.all([readDreps(), getActiveDrepStake(db)]);
  return { ...tallyTemperature(rows, power, active.total || null), rows, drepInfo };
}

export interface TemperatureHandlerInput {
  user: { id: string; roles: string[] } | null | undefined;
  topicId: string;
  body: unknown;
  db: D1Database;
  rateLimiter: DurableObjectNamespace<RateLimiter>;
  /** Unix milliseconds. */
  now: number;
  clientIp: string;
}

export interface TemperatureHandlerResult {
  status: number;
  json: unknown;
}

/** Sets, changes or withdraws the session's answer. Never throws. */
export async function handleDraftTemperature(input: TemperatureHandlerInput): Promise<TemperatureHandlerResult> {
  try {
    const { user, topicId, db, rateLimiter, now } = input;
    if (!user) return { status: 401, json: { ok: false, error: 'unauthorized' } };
    const raw = (input.body as { stance?: unknown } | null)?.stance;
    if (raw !== null && !(STANCES as readonly unknown[]).includes(raw)) {
      return { status: 400, json: { ok: false, error: 'invalid stance' } };
    }
    const stance = raw as Stance | null;

    const topic = await readDraft(db, topicId);
    if (!topic) return { status: 404, json: { ok: false, error: 'not found' } };
    if (topic.locked) return { status: 409, json: { ok: false, error: 'closed' } };
    const identities = await temperatureIdentities(db, user);
    if (await isOwnDraft(db, topic.author_id, user.id, identities)) return { status: 403, json: { ok: false, error: 'own draft' } };
    if (identities.length === 0) return { status: 403, json: { ok: false, error: 'no governance role' } };
    // Session roles are a login cache. A DRep whose registration ended since
    // then answers no more, like the forum write paths.
    const gate = await drepActiveGate(db, user);
    if (gate) return { status: 403, json: { ok: false, error: 'drep inactive' } };

    const [userOk, ipOk] = await Promise.all([
      checkRate(rateLimiter, `temp:u:${user.id}`, { max: 30, windowSec: 600, now }),
      checkRate(rateLimiter, `temp:ip:${input.clientIp}`, { max: 60, windowSec: 600, now }),
    ]);
    if (!userOk || !ipOk) return { status: 429, json: { ok: false, error: 'rate_limited' } };

    const sec = Math.floor(now / 1000);
    await db.batch(
      identities.map((id) =>
        stance === null
          ? db.prepare('DELETE FROM draft_temperature WHERE topic_id = ? AND voter_role = ? AND voter_id = ?').bind(topicId, id.role, id.voterId)
          : db
              .prepare(
                `INSERT INTO draft_temperature (topic_id, voter_role, voter_id, user_id, stance, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(topic_id, voter_role, voter_id) DO UPDATE SET stance = excluded.stance, user_id = excluded.user_id, updated_at = excluded.updated_at`,
              )
              .bind(topicId, id.role, id.voterId, user.id, stance, sec, sec),
      ),
    );

    const { rows: _rows, drepInfo: _info, ...tally } = await loadTemperatureTally(db, topicId);
    return { status: 200, json: { ok: true, stance, tally } };
  } catch {
    return { status: 500, json: { ok: false, error: 'internal error' } };
  }
}
