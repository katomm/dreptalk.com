// GET /llms.txt: a curated markdown index of the site for language models,
// generated from the content collections so it cannot go stale when a guide or
// Governance Review edition is added. Prerendered: the collections are build
// time data, so the file is a static asset with no per-request cost.
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { renderLlmsText } from '@/lib/llms/text';
import { ARCHIVE } from '@/lib/params/archive';

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const origin = site?.origin ?? 'https://dreptalk.com';
  const [guides, glossary, review, parameters] = await Promise.all([
    getCollection('guides'),
    getCollection('glossary'),
    getCollection('review'),
    getCollection('parameters'),
  ]);
  // Parameter pages in the archive's order, each with its explanation's plain name.
  const bySlug = new Map(parameters.map((p) => [p.id, p.data]));
  const parameterItems = ARCHIVE.flatMap((e) => {
    const data = bySlug.get(e.slug);
    return data ? [{ slug: e.slug, ledgerKey: e.ledgerKey, plainName: data.plainName, description: data.description }] : [];
  });
  const text = renderLlmsText(origin, {
    guides: guides.map((g) => ({ id: g.id, ...g.data })),
    glossary: glossary.map((g) => ({ id: g.id, ...g.data })),
    editions: review.map((e) => e.data),
    parameters: parameterItems,
  });
  return new Response(text, {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
};
