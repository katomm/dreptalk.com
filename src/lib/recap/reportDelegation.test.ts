// @vitest-environment happy-dom
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { PENDING_KEY, reportRecapDelegation, retryPendingRecapDelegation } from './reportDelegation.js';

const TX = 'a'.repeat(64);
const DREP = 'drep1yftc8zs7gjcj4a9nxzplz4wg6cwweya0kxp8adnw59vsyrqvrysud';

function stubFetch(impl: () => Promise<Response>) {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('reportRecapDelegation', () => {
  it('posts the tx hash and DRep id and keeps nothing on success', async () => {
    const fetchMock = stubFetch(async () => new Response('{"ok":true}', { status: 200 }));
    await reportRecapDelegation(TX, DREP);
    expect(fetchMock).toHaveBeenCalledWith('/api/recap/delegation', expect.objectContaining({ method: 'POST', body: JSON.stringify({ txHash: TX, drepId: DREP }) }));
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('keeps the report for a retry on a network error or a server error', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    stubFetch(async () => {
      throw new TypeError('offline');
    });
    await reportRecapDelegation(TX, DREP);
    vi.restoreAllMocks();
    // The original submit time is kept for the retry.
    expect(JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')).toEqual({ txHash: TX, drepId: DREP, submittedAt: 1_800_000_000_000 });

    localStorage.clear();
    stubFetch(async () => new Response('', { status: 503 }));
    await reportRecapDelegation(TX, DREP);
    expect(localStorage.getItem(PENDING_KEY)).not.toBeNull();
  });

  it('drops the report on a 400, a retry could never succeed', async () => {
    stubFetch(async () => new Response('', { status: 400 }));
    await reportRecapDelegation(TX, DREP);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });
});

describe('retryPendingRecapDelegation', () => {
  it('retries a kept report exactly once', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ txHash: TX, drepId: DREP }));
    const fetchMock = stubFetch(async () => new Response('', { status: 503 }));
    await retryPendingRecapDelegation();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
    await retryPendingRecapDelegation();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the original submit time on the retry', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ txHash: TX, drepId: DREP, submittedAt: 1_800_000_000_000 }));
    const fetchMock = stubFetch(async () => new Response('{"ok":true}', { status: 200 }));
    await retryPendingRecapDelegation();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/recap/delegation',
      expect.objectContaining({ body: JSON.stringify({ txHash: TX, drepId: DREP, submittedAt: 1_800_000_000_000 }) }),
    );
  });

  it('ignores a malformed entry without posting', async () => {
    localStorage.setItem(PENDING_KEY, '{"txHash":1}');
    const fetchMock = stubFetch(async () => new Response('', { status: 200 }));
    await retryPendingRecapDelegation();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });
});
