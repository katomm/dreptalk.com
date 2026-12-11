import { afterEach, describe, expect, it, vi } from 'vitest';
import { assembleAction } from './groupUi.js';

const reply = (status: number, body: unknown) => Response.json(body, { status });

describe('assembleAction', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tries again while the group index catches up', async () => {
    const answers = [reply(503, { error: 'ledger data is catching up' }), reply(503, { error: 'group index is catching up' }), reply(200, { assembledTxHex: 'ab' })];
    const fetch = vi.fn(async () => answers.shift() as Response);
    vi.stubGlobal('fetch', fetch);
    const wait = vi.fn(async () => {});
    const res = await assembleAction('x1', wait);
    expect(res.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('returns any other refusal at once', async () => {
    const fetch = vi.fn(async () => reply(503, { error: 'service unavailable' }));
    vi.stubGlobal('fetch', fetch);
    const res = await assembleAction('x1', async () => {});
    expect(res.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after half a minute', async () => {
    const fetch = vi.fn(async () => reply(503, { error: 'ledger data is catching up' }));
    vi.stubGlobal('fetch', fetch);
    const res = await assembleAction('x1', async () => {});
    expect(res.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(6);
  });
});
