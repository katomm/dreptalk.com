// POST /api/drep/multisig/[id]/submitted
// Records the result after the browser submits the assembled tx: marks the
// pending row as submitted and writes an optimistic local vote to drep_votes
// so the vote is visible immediately, before the hourly on-chain sync. A
// rationale hosted here is stored with it, like /api/vote/record does.
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { jsonResponse, runtimeEnv } from '@/lib/api/response';
import { getUserById } from '@/lib/db/users';
import { getPendingVote, markPendingSubmitted } from '@/lib/db/pendingMultisigTx';
import { recordLocalVote } from '@/lib/db/drepVotes';
import { upsertActionRationale } from '@/lib/db/actionRationale';
import { selfHostedRef } from '@/lib/governance/selfHostedDocs';
import { fetchVoteRationale } from '@/lib/governance/voteRationaleAnchor';

export const prerender = false;

const schema = z.object({
  txHash: z.string().regex(/^[0-9a-fA-F]{64}$/),
});

interface PendingVoteParams {
  gaId: string;
  vote: string;
  anchorUrl?: string;
  anchorHashHex?: string;
}

/**
 * Stores the text of a rationale written on this site. The sync only fetches
 * rationales above a voting power floor, so a smaller DRep's text would
 * otherwise never show. The document is read from D1 and checked against the
 * anchor hash, an anchor hosted elsewhere is left to the sync.
 */
async function storeHostedRationale(db: D1Database, drepId: string, params: PendingVoteParams): Promise<void> {
  const { gaId, anchorUrl, anchorHashHex } = params;
  if (!anchorUrl || !anchorHashHex || selfHostedRef(anchorUrl)?.kind !== 'vote-rationale') return;
  const doc = await fetchVoteRationale(anchorUrl, anchorHashHex, { db });
  if (doc.status !== 'ok') return;
  const nowMs = Date.now();
  await upsertActionRationale(db, {
    gaId, voterId: drepId, bodyHtml: doc.bodyHtml,
    source: 'dreptalk', anchorUrl, status: 'ok', createdAt: nowMs, now: nowMs,
  });
}

export const POST: APIRoute = async ({ request, params, locals }) => {
  const user = (locals as App.Locals).user;
  if (!user?.roles.includes('drep')) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const { id } = params;
  if (!id) return jsonResponse({ error: 'invalid input' }, 400);

  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  if (!db) return jsonResponse({ error: 'service unavailable' }, 503);

  const row = await getPendingVote(db, id);
  if (!row) return jsonResponse({ error: 'not found' }, 404);

  // Member gate: the session user's drep_id must match the row's drep_id.
  const dbUser = await getUserById(db, user.id);
  if (!dbUser?.drep_id || dbUser.drep_id !== row.drep_id) {
    return jsonResponse({ error: 'not a member' }, 403);
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonResponse({ error: 'invalid JSON' }, 400);
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) return jsonResponse({ error: 'invalid input' }, 400);
  const { txHash } = parsed.data;

  // Idempotency guard: only accept the first submitted report.
  if (row.status !== 'collecting') {
    return jsonResponse({ error: 'already submitted' }, 409);
  }

  let actionParams: PendingVoteParams;
  try {
    actionParams = JSON.parse(row.action_params) as PendingVoteParams;
  } catch {
    return jsonResponse({ error: 'corrupt record' }, 500);
  }

  const now = Math.floor(Date.now() / 1000);

  // Atomically claim collecting -> submitted; only the winner records the vote.
  // Closes the gap between the stale-read guard above and the write, where two
  // concurrent /submitted calls could both proceed and race on tx_hash.
  const claimed = await markPendingSubmitted(db, id, txHash, now);
  if (!claimed) {
    return jsonResponse({ error: 'already submitted' }, 409);
  }
  await recordLocalVote(db, {
    gaId: actionParams.gaId,
    drepId: row.drep_id,
    voterHex: null,
    vote: actionParams.vote,
    metaUrl: actionParams.anchorUrl ?? null,
    txHash,
    now,
  });
  // The vote is recorded and the row claimed, so a failed copy must not turn
  // into an error the browser would retry against a 409.
  try {
    await storeHostedRationale(db, row.drep_id, actionParams);
  } catch (err) {
    console.error('[multisig] rationale could not be stored', err);
  }

  return jsonResponse({ ok: true }, 200);
};
