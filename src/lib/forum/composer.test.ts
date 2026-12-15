import { describe, it, expect, vi } from 'vitest';
import { submitComposer, submitEdit, voteReplySuccessUrl, type ComposerPayload } from './composer.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal fake fetch that returns a fixed status + JSON body. */
function fakeFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    ok: status >= 200 && status < 300,
  } as Response);
}

// ---------------------------------------------------------------------------
// mode: 'topic' - happy path
// ---------------------------------------------------------------------------

describe('submitComposer: topic mode, happy path', () => {
  it('POSTs to /api/topics with the correct body and returns ok + slug', async () => {
    const fetch = fakeFetch(201, { ok: true, slug: 'my-topic-ab1234' });

    const result = await submitComposer({
      mode: 'topic',
      payload: {
        categorySlug: 'general',
        title: 'My test topic',
        bodyMd: 'Hello world',
      },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.slug).toBe('my-topic-ab1234');
    expect(result.error).toBeUndefined();

    // Verify URL and method.
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/topics');
    expect(init.method).toBe('POST');

    // Verify request body includes all three fields.
    const sentBody = JSON.parse(init.body as string);
    expect(sentBody.categorySlug).toBe('general');
    expect(sentBody.title).toBe('My test topic');
    expect(sentBody.bodyMd).toBe('Hello world');
  });
});

// ---------------------------------------------------------------------------
// mode: 'post' - happy path
// ---------------------------------------------------------------------------

describe('submitComposer: post mode, happy path', () => {
  it('POSTs to /api/topics/<id>/posts with bodyMd and returns ok + postId', async () => {
    const fetch = fakeFetch(201, { ok: true, postId: 'post-uuid-9' });

    const result = await submitComposer({
      mode: 'post',
      payload: {
        topicId: 'topic-uuid-001',
        bodyMd: '**reply text**',
      },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    expect(result.ok).toBe(true);
    expect(result.slug).toBeUndefined();
    expect(result.postId).toBe('post-uuid-9');
    expect(result.error).toBeUndefined();

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/topics/topic-uuid-001/posts');
    expect(init.method).toBe('POST');

    const sentBody = JSON.parse(init.body as string);
    expect(sentBody.bodyMd).toBe('**reply text**');
    expect(sentBody.parentPostId).toBeUndefined();
  });

  it('sends parentPostId when replying to a specific post', async () => {
    const fetch = fakeFetch(201, { ok: true, postId: 'post-uuid-10' });

    await submitComposer({
      mode: 'post',
      payload: {
        topicId: 'topic-uuid-001',
        bodyMd: 'nested reply',
        parentPostId: 'parent-uuid-1',
      },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    const sentBody = JSON.parse(init.body as string);
    expect(sentBody.parentPostId).toBe('parent-uuid-1');
  });
});

// ---------------------------------------------------------------------------
// Error responses
// ---------------------------------------------------------------------------

describe('submitComposer: non-2xx with a JSON error body', () => {
  const TOPIC: ComposerPayload = { categorySlug: 'general', title: 'X', bodyMd: 'body' };
  const REPLY: ComposerPayload = { topicId: 'tid', bodyMd: 'body' };

  it.each([
    [401, 'topic' as const, TOPIC, 'unauthorized'],
    [400, 'topic' as const, TOPIC, 'title must be 3 to 200 characters'],
    [429, 'post' as const, REPLY, 'rate_limited'],
  ])('%i in %s mode returns ok:false with the server error message', async (status, mode, payload, error) => {
    const fetch = fakeFetch(status, { ok: false, error });

    const result = await submitComposer({
      mode,
      payload,
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    expect(result).toEqual({ ok: false, error });
  });
});

describe('submitComposer: readable message next to the error code', () => {
  it('shows the server message when the body carries one', async () => {
    const fetch = fakeFetch(409, { ok: false, error: 'vote_reply_taken', message: 'Your team has already replied to this vote' });
    const result = await submitComposer({
      mode: 'post',
      payload: { topicId: 'tid', bodyMd: 'body' },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });
    expect(result).toEqual({ ok: false, error: 'Your team has already replied to this vote' });
  });
});

describe('submitComposer: 500 with unparseable body', () => {
  it('returns ok:false with a fallback error message when body is not JSON', async () => {
    const fetch = vi.fn().mockResolvedValue({
      status: 500,
      json: async () => { throw new Error('invalid json'); },
      ok: false,
    } as unknown as Response);

    const result = await submitComposer({
      mode: 'topic',
      payload: { categorySlug: 'general', title: 'Test', bodyMd: 'body' },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/500/);
  });
});

// ---------------------------------------------------------------------------
// Network error
// ---------------------------------------------------------------------------

describe('submitComposer: network error', () => {
  it('returns ok:false when fetch throws', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch'));

    const result = await submitComposer({
      mode: 'topic',
      payload: { categorySlug: 'general', title: 'Test', bodyMd: 'body' },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toBe('Failed to fetch');
  });
});

// ---------------------------------------------------------------------------
// submitEdit
// ---------------------------------------------------------------------------

describe('submitEdit', () => {
  it('POSTs the body to the edit endpoint and resolves ok on 200', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, edited: true }), { status: 200 }),
    ) as unknown as typeof fetch;
    const res = await submitEdit({ postId: 'p1', bodyMd: 'new body', fetchImpl });
    expect(res.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/posts/p1/edit',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('resolves the server error message on a non-2xx response', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error: 'topic_locked' }), { status: 403 }),
    ) as unknown as typeof fetch;
    const res = await submitEdit({ postId: 'p1', bodyMd: 'x', fetchImpl });
    expect(res).toEqual({ ok: false, error: 'topic_locked' });
  });
});

// ---------------------------------------------------------------------------
// Vote replies
// ---------------------------------------------------------------------------

describe('submitComposer: vote reply', () => {
  it('sends the vote reference next to the body', async () => {
    const fetch = fakeFetch(201, { ok: true, postId: 'p9' });
    const result = await submitComposer({
      mode: 'post',
      payload: { topicId: 't1', bodyMd: 'Thanks for the vote', voteRef: { role: 'drep', key: 'drep1abc' } },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });
    expect(result).toEqual({ ok: true, postId: 'p9' });
    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string).voteRef).toEqual({ role: 'drep', key: 'drep1abc' });
  });

  it('sends no vote reference for an ordinary reply', async () => {
    const fetch = fakeFetch(201, { ok: true, postId: 'p9' });
    await submitComposer({
      mode: 'post',
      payload: { topicId: 't1', bodyMd: 'Hi' },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });
    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect('voteRef' in JSON.parse(init.body as string)).toBe(false);
  });

  it('returns the existing reply on a taken slot', async () => {
    const fetch = fakeFetch(409, {
      error: 'vote_reply_taken',
      message: 'Your team has already replied to this vote',
      existingPostId: 'p-old',
    });
    const result = await submitComposer({
      mode: 'post',
      payload: { topicId: 't1', bodyMd: 'x', voteRef: { role: 'cc', key: 'ab12' } },
      fetchImpl: fetch as unknown as typeof globalThis.fetch,
    });
    expect(result).toEqual({ ok: false, error: 'Your team has already replied to this vote', existingPostId: 'p-old' });
  });
});

describe('voteReplySuccessUrl', () => {
  it('opens the new reply on the discussion tab without the vote parameter', () => {
    const url = voteReplySuccessUrl('my-action', 'p9');
    expect(url).toBe('/t/my-action/?tab=discussion#post-p9');
    expect(url).not.toContain('replyVote');
  });
});
