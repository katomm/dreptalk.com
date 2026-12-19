// GET /og/protocol-parameters/:slug.png
//
// Open Graph card for one protocol parameter page: ledger name, plain name,
// today's value and a mini history line. Stored in R2 per content version, so
// it renders once per change. The version comes from the loaded data, never
// from the request, and an unknown slug or an empty log answers 404.
import type { APIRoute } from 'astro';
import { getEntry } from 'astro:content';
import { currentNetwork, runtimeEnv } from '@/lib/api/response';
import { requestDb } from '@/lib/db/requestDb.js';
import { paramCardKey, paramCardModel, paramCardVersion } from '@/lib/og/paramCard.js';
import { renderStoredOgCard } from '@/lib/og/render.js';
import { paramCardHtml } from '@/lib/og/templates.js';
import { archiveBySlug } from '@/lib/params/archive.js';
import { loadParamPage } from '@/lib/params/data.js';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals, request }) => {
  const slug = params.slug ?? '';
  const entry = archiveBySlug(slug);
  const content = entry ? await getEntry('parameters', slug) : undefined;
  const db = requestDb();
  if (!entry || !content || !db) return new Response('Not found', { status: 404 });
  const cfg = currentNetwork();
  const page = await loadParamPage(db, cfg, slug, Date.now());
  if (!page || page.freshness.asOfEpoch === null) return new Response('Not found', { status: 404 });

  const plainName = content.data.plainName;
  const env = runtimeEnv(locals as App.Locals);
  const key = paramCardKey(cfg.network, slug, paramCardVersion(page, plainName));
  return renderStoredOgCard(env.ASSETS as unknown as Fetcher, env.AVATARS as R2Bucket | undefined, key, request.url, () =>
    paramCardHtml(paramCardModel(page, plainName)),
  );
};
