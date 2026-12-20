// GET /og/recap/2026/:id.png
//
// Share image of a DRep's 2026 recap (the intro card), used as the recap page's
// og:image and by its Download image button (?download=1). `id` is the DRep slug
// or raw drep id. 404 whenever the recap page itself would not exist: the live
// DRep row fails the gate or there is no recap row for the year.
import type { APIRoute } from 'astro';
import { runtimeEnv } from '@/lib/api/response';
import { getDrepByIdOrSlug } from '@/lib/db/dreps.js';
import { getRecap } from '@/lib/db/recap.js';
import type { ImagesLike } from '@/lib/dreps/avatarStore.js';
import { loadAvatar } from '@/lib/og/assets.js';
import { recapCardHtml } from '@/lib/og/recapCard.js';
import { renderOgCard } from '@/lib/og/render.js';
import { ARCHETYPE_COPY } from '@/lib/recap/archetype.js';
import { recapDisplayName, recapPageAllowed } from '@/lib/recap/gate.js';
import { RECAP_YEAR } from '@/lib/recap/year.js';

export const prerender = false;

export const GET: APIRoute = async ({ params, locals, request }) => {
  const env = runtimeEnv(locals as App.Locals);
  const db = env.DB as D1Database | undefined;
  const id = params.id;
  if (!db || !id) return new Response('Not found', { status: 404 });

  const drep = await getDrepByIdOrSlug(db, id);
  if (!drep || !recapPageAllowed(drep)) return new Response('Not found', { status: 404 });
  const recap = await getRecap(db, RECAP_YEAR, drep.drepId);
  if (!recap) return new Response('Not found', { status: 404 });

  // The download flag does not change the picture, so both variants share one cache entry.
  const url = new URL(request.url);
  const download = url.searchParams.get('download') === '1';
  url.searchParams.delete('download');

  const res = await renderOgCard(env.ASSETS as unknown as Fetcher, url.toString(), async () => {
    // Without an own picture the card shows the initial, like the recap's intro card.
    const avatarDataUrl = drep.imageContentHash
      ? await loadAvatar(
          env.AVATARS as R2Bucket | undefined,
          drep.hex ?? drep.drepId,
          drep.imageContentHash,
          env.IMAGES as ImagesLike | undefined,
        )
      : null;
    return recapCardHtml({
      name: recapDisplayName(drep, recap),
      avatarDataUrl,
      archetypeName: ARCHETYPE_COPY[recap.archetype.id].name,
      year: RECAP_YEAR,
    });
  });

  // The static fallback is a JPEG, never offered under a .png file name.
  if (download && res.headers.get('content-type') === 'image/png') {
    res.headers.set('Content-Disposition', `attachment; filename="${drep.slug ?? drep.drepId}-${RECAP_YEAR}-recap.png"`);
  }
  return res;
};
