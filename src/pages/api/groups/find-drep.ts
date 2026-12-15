// GET /api/groups/find-drep?q=<name>
// DReps that could be a founder or an admin, found by name for the field that adds them: registered
// key DReps only. The final check of a picked DRep stays with check-drep. All of it is public data.
import type { APIRoute } from 'astro';
import { currentNetwork, jsonResponse, runtimeEnv } from '@/lib/api/response';
import { searchSignableDreps } from '@/lib/db/search';
import { drepGroupsAvailable } from '@/lib/groups/gate';
import { normalizeQuery } from '@/lib/search/handler';
import { buildMatch } from '@/lib/search/match';

export const prerender = false;

const LIMIT = 6;

export const GET: APIRoute = async ({ url, locals }) => {
  if (!drepGroupsAvailable(currentNetwork().network)) return jsonResponse({ error: 'not found' }, 404);
  const db = runtimeEnv(locals as App.Locals).DB as D1Database | undefined;
  if (!db) return jsonResponse({ error: 'service unavailable' }, 503);
  const query = normalizeQuery(url.searchParams.get('q'));
  const match = query.length >= 2 ? buildMatch(query) : null;
  try {
    const dreps = match ? await searchSignableDreps(db, match, LIMIT) : [];
    return jsonResponse({ dreps }, 200, { 'Cache-Control': 'public, max-age=60' });
  } catch (err) {
    console.error('[drep-groups] finding DReps by name failed', err);
    return jsonResponse({ error: 'service unavailable' }, 503);
  }
};
