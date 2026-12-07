// GET /api/addendums/context?gaId=<txHash>%23<index>
// Returns CIP-0185 authoring context (next sequence number, verified original
// author set O, deposit return account eligibility, and Pinata status).
import type { APIRoute } from 'astro';
import { ADDENDUM_RATE_POLICIES, gateAddendumRequest } from '@/lib/addendums/apiGate';
import { handleAddendumContext } from '@/lib/addendums/publishHandler';
import { jsonResponse } from '@/lib/api/response';

export const prerender = false;

export const GET: APIRoute = async ({ request, locals }) => {
  const gate = await gateAddendumRequest({ request, locals }, ADDENDUM_RATE_POLICIES.context);
  if (gate instanceof Response) return gate;

  const url = new URL(request.url);
  const gaId = url.searchParams.get('gaId') ?? '';

  const result = await handleAddendumContext({
    db: gate.db,
    gaId,
    network: gate.network.network,
    nowMs: Date.now(),
    hasPinataJwt: gate.hasPinataJwt,
    gateway: gate.gateway,
  });
  return jsonResponse(result.json, result.status);
};
