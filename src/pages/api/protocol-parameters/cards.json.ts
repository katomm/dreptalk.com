// GET /api/protocol-parameters/cards.json
//
// The current share card paths of the protocol parameter archive, each with
// its content version: the overview and one per parameter. Read by the
// gov-sync cron through its service binding, which then requests every path
// so each new card version is rendered and stored before a preview bot asks.
// Empty while the log has no data. D1 only.
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { currentNetwork, jsonResponse } from '@/lib/api/response';
import { requestDb } from '@/lib/db/requestDb.js';
import { paramCardPath, paramCardVersion, paramsIndexCardVersion } from '@/lib/og/paramCard.js';
import { ARCHIVE } from '@/lib/params/archive.js';
import { loadOverview, loadParamPage } from '@/lib/params/data.js';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'no-store' };

export const GET: APIRoute = async () => {
  const db = requestDb();
  if (!db) return jsonResponse({ cards: [] }, 200, NO_STORE);
  const cfg = currentNetwork();
  const now = Date.now();
  const overview = await loadOverview(db, cfg, now);
  if (overview.freshness.asOfEpoch === null || overview.rows.length === 0) return jsonResponse({ cards: [] }, 200, NO_STORE);

  const names = new Map((await getCollection('parameters')).map((e) => [e.id, e.data.plainName]));
  const cards = [paramCardPath(null, paramsIndexCardVersion(overview))];
  // One parameter after the other: a few reads each, well inside the per request query limit.
  for (const entry of ARCHIVE) {
    const plainName = names.get(entry.slug);
    if (plainName === undefined) continue;
    const page = await loadParamPage(db, cfg, entry.slug, now);
    if (page && page.freshness.asOfEpoch !== null) cards.push(paramCardPath(entry.slug, paramCardVersion(page, plainName)));
  }
  return jsonResponse({ cards }, 200, NO_STORE);
};
