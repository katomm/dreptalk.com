// GET /og/protocol-parameters.png
//
// Open Graph card for the protocol parameter overview: the parameters in use,
// how often they changed and the protocol version. Stored in R2 per content
// version like the parameter cards. An empty log answers 404.
import type { APIRoute } from 'astro';
import { currentNetwork, runtimeEnv } from '@/lib/api/response';
import { requestDb } from '@/lib/db/requestDb.js';
import { paramCardKey, paramsIndexCardModel, paramsIndexCardVersion } from '@/lib/og/paramCard.js';
import { renderStoredOgCard } from '@/lib/og/render.js';
import { paramsIndexCardHtml } from '@/lib/og/templates.js';
import { loadOverview } from '@/lib/params/data.js';

export const prerender = false;

export const GET: APIRoute = async ({ locals, request }) => {
  const db = requestDb();
  if (!db) return new Response('Not found', { status: 404 });
  const cfg = currentNetwork();
  const overview = await loadOverview(db, cfg, Date.now());
  if (overview.freshness.asOfEpoch === null || overview.rows.length === 0) return new Response('Not found', { status: 404 });

  const env = runtimeEnv(locals as App.Locals);
  const key = paramCardKey(cfg.network, null, paramsIndexCardVersion(overview));
  return renderStoredOgCard(env.ASSETS as unknown as Fetcher, env.AVATARS as R2Bucket | undefined, key, request.url, () =>
    paramsIndexCardHtml(paramsIndexCardModel(overview)),
  );
};
