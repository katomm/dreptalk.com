// Warms the protocol parameter share cards after a sync. The gov-sync cron
// asks the app through its service binding for the current card paths, then
// requests each one: a card already stored costs the app one R2 read, a new
// version is rendered and stored before the app answers. So every card exists
// before the first preview bot asks for it. No state is kept here.

/** The part of a service binding (Fetcher) this module uses, tests pass a stub. */
export interface CardSite {
  fetch(input: string): Promise<Response>;
}

export const PARAM_CARDS_PATH = '/api/protocol-parameters/cards.json';

// Only card paths are requested, whatever the list holds.
const CARD_PATH = /^\/og\/protocol-parameters(?:\/[a-z0-9-]+)?\.png\?v=[a-z0-9]+$/;

/**
 * Requests every listed card, one after the other so a full re-render after a
 * template change does not run dozens of renders at once. A card that is not a
 * 200 PNG (the fallback image is a 200 JPEG) counts as failed. Throws when the
 * list cannot be read, so the phase records it.
 */
export async function warmParamCards(site: CardSite, origin: string): Promise<{ requested: number; failed: number }> {
  const res = await site.fetch(`${origin}${PARAM_CARDS_PATH}`);
  if (!res.ok) throw new Error(`card list answered ${res.status}`);
  const body = (await res.json()) as { cards?: unknown };
  if (!Array.isArray(body.cards)) throw new Error('card list returned a malformed body');
  const paths = body.cards.filter((p): p is string => typeof p === 'string' && CARD_PATH.test(p));

  let failed = 0;
  for (const path of paths) {
    const card = await site.fetch(`${origin}${path}`);
    const ok = card.status === 200 && card.headers.get('content-type') === 'image/png';
    // Drain the body so the connection is released.
    await card.body?.cancel();
    if (!ok) failed++;
  }
  return { requested: paths.length, failed };
}
