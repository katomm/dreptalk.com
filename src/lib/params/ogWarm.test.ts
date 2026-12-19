import { describe, expect, it } from 'vitest';
import { paramCardPath } from '../og/paramCard.js';
import { ogCardVersion } from '../og/version.js';
import { PARAM_CARDS_PATH, warmParamCards } from './ogWarm.js';

const ORIGIN = 'https://dreptalk.test';
const png = () => new Response('png', { headers: { 'content-type': 'image/png' } });

/** A service binding stub answering cards.json with the given paths and each card by the handler. */
function site(paths: unknown, card: (path: string) => Response = png) {
  const requested: string[] = [];
  return {
    requested,
    fetch: async (input: string) => {
      requested.push(input);
      if (input === `${ORIGIN}${PARAM_CARDS_PATH}`) return Response.json({ cards: paths });
      return card(input.slice(ORIGIN.length));
    },
  };
}

describe('warmParamCards', () => {
  it('requests every listed card', async () => {
    const paths = ['/og/protocol-parameters.png?v=a', '/og/protocol-parameters/tx-fee-fixed.png?v=b'];
    const s = site(paths);
    expect(await warmParamCards(s, ORIGIN)).toEqual({ requested: 2, failed: 0 });
    expect(s.requested).toEqual([`${ORIGIN}${PARAM_CARDS_PATH}`, ...paths.map((p) => `${ORIGIN}${p}`)]);
  });

  it('accepts the paths the pages put in og:image', async () => {
    const paths = [
      paramCardPath(null, ogCardVersion(['params-index', 1, '33', 'parameters in use'])),
      paramCardPath('min-fee-ref-script-cost-per-byte', ogCardVersion(['param', 1, 'min-fee-ref-script-cost-per-byte', '15'])),
    ];
    expect(await warmParamCards(site(paths), ORIGIN)).toEqual({ requested: 2, failed: 0 });
  });

  it('counts a non-200 answer and a fallback image as failed', async () => {
    const s = site(['/og/protocol-parameters/a.png?v=1', '/og/protocol-parameters/b.png?v=1', '/og/protocol-parameters/c.png?v=1'], (p) =>
      p.includes('/a.') ? new Response('no', { status: 500 }) : p.includes('/b.') ? new Response('jpg', { headers: { 'content-type': 'image/jpeg' } }) : png(),
    );
    expect(await warmParamCards(s, ORIGIN)).toEqual({ requested: 3, failed: 2 });
  });

  it('requests nothing outside the card paths', async () => {
    const s = site(['/api/admin', 'https://elsewhere.test/og/protocol-parameters.png', '/og/protocol-parameters/a.png?v=1']);
    expect(await warmParamCards(s, ORIGIN)).toEqual({ requested: 1, failed: 0 });
    expect(s.requested).toHaveLength(2);
  });

  it('throws when the card list cannot be read', async () => {
    const s = { fetch: async () => new Response('down', { status: 503 }) };
    await expect(warmParamCards(s, ORIGIN)).rejects.toThrow(/503/);
  });
});
