// POST /api/addendums/prepare
// Computes the strict URDNA2015 blake2b-256 canonical bodyHash for CIP-0008
// wallet signData before finalizing and anchoring a CIP-0185 addendum.
import type { APIRoute } from 'astro';
import { ADDENDUM_RATE_POLICIES, gateAddendumRequest } from '@/lib/addendums/apiGate';
import { prepareAddendumBodyHash } from '@/lib/addendums/publishHandler';
import { jsonResponse } from '@/lib/api/response';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  const gate = await gateAddendumRequest({ request, locals }, ADDENDUM_RATE_POLICIES.prepare);
  if (gate instanceof Response) return gate;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'invalid JSON' }, 400);
  }

  const result = await prepareAddendumBodyHash({ body, db: gate.db });
  return jsonResponse(result.json, result.status);
};
