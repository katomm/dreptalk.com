import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { env } from 'cloudflare:workers';
import { requestDb } from '@/lib/db/requestDb.js';
import { getCategories } from '../../config/categories.js';
import { currentNetwork } from '../lib/api/response.js';
import { listCommitteeColdKeys } from '../lib/db/committee.js';
import { listIndexableDrepIds } from '../lib/db/dreps.js';
import { listAllTreasuryRows } from '../lib/db/treasury.js';
import { ccProfilePath } from '../lib/governance/ccNames.js';
import { drepGroupsAvailable } from '../lib/groups/gate.js';
import { archivePaths } from '../lib/params/archive.js';
import { slugFor } from '../lib/review/windows.js';
import { surveysEnabled } from '../lib/surveys/switch.js';
import { DEFAULT_OPTION_LIST, defaultOptionHref } from '@/lib/dreps/defaultOptions.js';
import { groupRecipients } from '../lib/treasury/recipients.js';

export const prerender = false;

// Dynamic sitemap for the forum. A static build-time sitemap would go stale as
// topics are created, so this is rendered per request from the live data.
//
// No XML escaping is needed on the URLs: the origin is our own constant and all
// slugs are restricted to [a-z0-9-] by slugify(), so no value can contain a
// character that is special in XML.
export const GET: APIRoute = async ({ site }) => {
  const origin = site?.origin ?? 'https://dreptalk.com';

  const entries: Array<{ path: string; lastmod?: string }> = [
    { path: '/' },
    { path: '/register-drep/' },
    { path: '/badges/' },
    { path: '/brand/' },
    { path: '/help/' },
    { path: '/match/' },
    { path: '/analytics/' },
    { path: '/discussions/' },
    { path: '/dreps/' },
    { path: '/dreps/movers/' },
    ...DEFAULT_OPTION_LIST.map((o) => ({ path: defaultOptionHref(o.option) })),
    { path: '/treasury/' },
    { path: '/treasury/recipients/' },
    { path: '/governance-review/' },
    ...(await getCollection('review')).map((e) => ({
      path: `/governance-review/${slugFor(e.data.epochFrom, e.data.epochTo)}/`,
      lastmod: (e.data.corrections.at(-1)?.date ?? e.data.published).toISOString(),
    })),
    ...(await getCollection('guides')).map((g) => ({
      path: `/help/${g.id}/`,
      ...(g.data.updated ? { lastmod: g.data.updated.toISOString() } : {}),
    })),
    { path: '/glossary/' },
    { path: '/constitution/' },
    ...archivePaths().map((path) => ({ path })),
    ...(await getCollection('glossary')).map((g) => ({
      path: `/glossary/${g.id}/`,
      ...(g.data.updated ? { lastmod: g.data.updated.toISOString() } : {}),
    })),
    ...getCategories({ surveys: surveysEnabled(env) }).map((c) => ({ path: `/c/${c.slug}/` })),
  ];

  const db = requestDb();
  if (db) {
    const rows =
      (
        await db
          .prepare('SELECT slug, last_post_at FROM topics WHERE deleted = 0 ORDER BY last_post_at DESC LIMIT 5000')
          .all<{ slug: string; last_post_at: number }>()
      ).results ?? [];
    // last_post_at is stored in milliseconds (same as created_at).
    for (const row of rows) {
      entries.push({ path: `/t/${row.slug}/`, lastmod: new Date(row.last_post_at).toISOString() });
    }
    const [drepIds, coldKeys, treasuryRows] = await Promise.all([listIndexableDrepIds(db), listCommitteeColdKeys(db), listAllTreasuryRows(db)]);
    for (const s of groupRecipients(treasuryRows, currentNetwork())) {
      if (s.address) entries.push({ path: `/treasury/recipients/${s.address}/` });
    }
    for (const id of drepIds) {
      entries.push({ path: `/dreps/${id}/` });
    }
    entries.push({ path: '/cc/' });
    for (const hex of coldKeys) {
      entries.push({ path: ccProfilePath(hex) });
    }
    if (drepGroupsAvailable(currentNetwork().network)) {
      entries.push({ path: '/groups/' });
      const { listGroupIdsForSitemap } = await import('../lib/db/drepGroups.js');
      for (const id of await listGroupIdsForSitemap(db, 500)) {
        entries.push({ path: `/groups/${id}/` });
      }
    }
  }

  const urls = entries
    .map((e) => {
      const lastmod = e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : '';
      return `  <url><loc>${origin}${e.path}</loc>${lastmod}</url>`;
    })
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
    },
  });
};
