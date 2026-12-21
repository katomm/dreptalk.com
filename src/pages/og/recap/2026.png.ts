// GET /og/recap/2026.png
//
// Share image of the 2026 recap overview: title plus how the governance types
// split across all recaps, from the same rows the overview page lists.
import type { APIRoute } from 'astro';
import { runtimeEnv } from '@/lib/api/response';
import { listRecapOverview } from '@/lib/db/recap.js';
import { recapOverviewCardHtml } from '@/lib/og/recapOverviewCard.js';
import { renderOgCard } from '@/lib/og/render.js';
import { recapTypeCounts } from '@/lib/recap/typeCounts.js';
import { RECAP_YEAR } from '@/lib/recap/year.js';

export const prerender = false;

export const GET: APIRoute = async ({ locals, request }) => {
  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  if (!db) return new Response('Not found', { status: 404 });
  return renderOgCard(env.ASSETS as unknown as Fetcher, request.url, async () => {
    const rows = await listRecapOverview(db, RECAP_YEAR);
    return recapOverviewCardHtml({ year: RECAP_YEAR, types: recapTypeCounts(rows.map((r) => r.archetype)) });
  });
};
