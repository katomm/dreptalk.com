// POST /api/addendums/finalize
// Verifies the CIP-0008 author witness against the canonical bodyHash and
// either returns the signed JSON-LD for self-hosting ('external'), stores it
// on DRepTalk ('dreptalk') or pins it to Pinata IPFS ('pinata'). Both hosted
// modes are gated to verified authors / fallback stake keys.
import type { APIRoute } from 'astro';
import {
  ADDENDUM_RATE_POLICIES,
  enforceAddendumPinGate,
  gateAddendumRequest,
} from '@/lib/addendums/apiGate';
import { handleAddendumFinalize } from '@/lib/addendums/publishHandler';
import { jsonResponse } from '@/lib/api/response';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  const gate = await gateAddendumRequest({ request, locals }, ADDENDUM_RATE_POLICIES.finalize);
  if (gate instanceof Response) return gate;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'invalid JSON' }, 400);
  }

  const result = await handleAddendumFinalize({
    body,
    db: gate.db,
    network: gate.network.network,
    expectedNetworkId: gate.network.networkId,
    nowMs: Date.now(),
    gateway: gate.gateway,
    pinGate: () =>
      enforceAddendumPinGate({
        request,
        env: gate.env,
        network: gate.network,
      }),
  });
  return jsonResponse(result.json, result.status);
};
