// GET /og/constitution.png
//
// Open Graph card for the constitution viewer: the version in force and how
// many articles, guardrails and defined terms it has. The page puts the
// enactment epoch into the URL, so a new constitution gets a new card while the
// cached one for the old version simply ages out.
import type { APIRoute } from 'astro';
import { runtimeEnv } from '@/lib/api/response';
import { getConstitutionVersion, listConstitutionVersions } from '@/lib/db/constitution.js';
import { parseConstitution } from '@/lib/constitution/parse.js';
import { constitutionCardModel } from '@/lib/og/constitutionCard.js';
import { renderOgCard } from '@/lib/og/render.js';
import { constitutionCardHtml } from '@/lib/og/templates.js';

export const prerender = false;

export const GET: APIRoute = async ({ locals, request }) => {
  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  if (!db) return new Response('Not found', { status: 404 });
  const latest = (await listConstitutionVersions(db))[0];
  const version = latest ? await getConstitutionVersion(db, latest.enactedEpoch) : null;
  if (!version?.body) return new Response('Not found', { status: 404 });
  return renderOgCard(env.ASSETS as unknown as Fetcher, request.url, () =>
    constitutionCardHtml(constitutionCardModel(parseConstitution(version.body!), version.enactedEpoch)),
  );
};
