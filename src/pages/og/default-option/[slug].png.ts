// GET /og/default-option/:slug.png
//
// Open Graph card for the page of a predefined delegation option: its name,
// what delegating to it does, and how much stake sits in it. The page puts a
// version of those figures into the URL, so the card refreshes when they move.
import type { APIRoute } from 'astro';
import { runtimeEnv } from '@/lib/api/response';
import { getDrepById } from '@/lib/db/dreps.js';
import { defaultOptionFor } from '@/lib/dreps/defaultOptions.js';
import { formatAdaCompact } from '@/lib/forum/view.js';
import { renderOgCard } from '@/lib/og/render.js';
import { defaultOptionCardHtml } from '@/lib/og/templates.js';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals, request }) => {
  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  const info = params.slug ? defaultOptionFor(params.slug) : null;
  // Only the two readable slugs, the raw ids have no card of their own.
  if (!db || !info || info.slug !== params.slug) return new Response('Not found', { status: 404 });
  return renderOgCard(env.ASSETS as unknown as Fetcher, request.url, async () => {
    const row = await getDrepById(db, info.drepId);
    const stats = [{ value: row?.votingPower != null ? formatAdaCompact(row.votingPower) : 'Pending', label: 'voting power' }];
    if (row?.delegatorCount != null) stats.push({ value: row.delegatorCount.toLocaleString('en-US'), label: row.delegatorCount === 1 ? 'delegator' : 'delegators' });
    return defaultOptionCardHtml({ name: info.name, effect: info.effect, stats });
  });
};
