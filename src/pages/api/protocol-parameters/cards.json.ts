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
import { loadOpenProposals, loadOverview, loadParamPage } from '@/lib/params/data.js';
import { loadEpochTotals } from '@/lib/params/epochTotals.js';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'no-store' };

export const GET: APIRoute = async () => {
  const db = requestDb();
  if (!db) return jsonResponse({ cards: [] }, 200, NO_STORE);
  const cfg = currentNetwork();
  const now = Date.now();
  const overview = await loadOverview(db, cfg, now);
  if (overview.freshness.asOfEpoch === null || overview.rows.length === 0) return jsonResponse({ cards: [] }, 200, NO_STORE);

  // The log state, open proposals and totals are the same for every page, so they are read once.
  const [parameters, open, totals] = await Promise.all([getCollection('parameters'), loadOpenProposals(db), loadEpochTotals(db)]);
  const names = new Map(parameters.map((e) => [e.id, e.data.plainName]));
  const shared = { lastEpoch: overview.freshness.asOfEpoch, open, totals };
  const cards = [paramCardPath(null, paramsIndexCardVersion(overview))];
  // One parameter after the other: one log read each, well inside the per request query limit.
  for (const entry of ARCHIVE) {
    const plainName = names.get(entry.slug);
    if (plainName === undefined) continue;
    const page = await loadParamPage(db, cfg, entry.slug, now, shared);
    if (page && page.freshness.asOfEpoch !== null) cards.push(paramCardPath(entry.slug, paramCardVersion(page, plainName)));
  }
  return jsonResponse({ cards }, 200, NO_STORE);
};
