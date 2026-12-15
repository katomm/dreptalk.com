// Pure flow logic for submitting topic/post forms from the Composer island.
// All I/O is injected via fetchImpl so tests can supply a fake fetch.

import { threadPageUrl } from './paging.js';
import type { VoteRefRole } from './voteReply.js';

export interface ComposerPayload {
  categorySlug?: string;
  title?: string;
  topicId?: string;
  bodyMd: string;
  /** Reply target for mode 'post' (one-level threading). */
  parentPostId?: string;
  /** Proposal Drafts only: whose voice the write speaks with. Omitted when there is no choice. */
  actAs?: 'self' | 'invite' | { proposerStakeAddr: string };
  /** Vote reply mode: the vote this top-level post answers. */
  voteRef?: { role: VoteRefRole; key: string };
}

/** A proposer the viewer holds an active grant from, as the composer's picker lists it. */
export interface MandateProposer {
  proposerStakeAddr: string;
  label: string;
}

/** The proposer choice a page hands over when a draft write has a real choice. */
export interface MandateOptions {
  proposers: MandateProposer[];
  /** The viewer holds a writer role of their own and may post as themselves. */
  allowSelf: boolean;
  /**
   * "<role word> <name>" of the inviter, present when the viewer may write as
   * themselves under a draft invite. Only sessions without a writer role get it.
   */
  inviteLabel?: string;
}

export interface ComposerResult {
  ok: boolean;
  slug?: string;
  /** The created post's id (mode 'post'); drives the post-submit scroll target. */
  postId?: string;
  error?: string;
  /** The team's reply that already holds the vote's slot, sent with a 409. */
  existingPostId?: string;
}

/** Where a new vote reply opens: the post on the discussion tab, without replyVote. */
export function voteReplySuccessUrl(topicSlug: string, postId: string): string {
  return threadPageUrl({ slug: topicSlug, governance: true, hash: `#post-${postId}` });
}

/**
 * Submit a new topic or reply post to the forum API.
 *
 * mode 'topic': POST /api/topics with { categorySlug, title, bodyMd }.
 *   On 201 resolves { ok: true, slug }.
 * mode 'post': POST /api/topics/<topicId>/posts with { bodyMd } and, when
 *   replying to a specific post, parentPostId.
 *   On 201 resolves { ok: true, postId }.
 * Any non-2xx response resolves { ok: false, error }.
 * Never throws: network errors are caught and returned as { ok: false, error }.
 */
export async function submitComposer(args: {
  mode: 'topic' | 'post';
  payload: ComposerPayload;
  fetchImpl?: typeof fetch;
}): Promise<ComposerResult> {
  const fetcher = args.fetchImpl ?? fetch;
  const { mode, payload } = args;

  try {
    let url: string;
    let body: Record<string, unknown>;

    if (mode === 'topic') {
      url = '/api/topics';
      body = {
        categorySlug: payload.categorySlug,
        title: payload.title,
        bodyMd: payload.bodyMd,
        actAs: payload.actAs,
      };
    } else {
      url = `/api/topics/${payload.topicId}/posts`;
      body = { bodyMd: payload.bodyMd, parentPostId: payload.parentPostId, actAs: payload.actAs };
      if (payload.voteRef) body.voteRef = { role: payload.voteRef.role, key: payload.voteRef.key };
    }

    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (response.status >= 200 && response.status < 300) {
      if (mode === 'topic') {
        const data = (await response.json()) as { ok: boolean; slug?: string };
        return { ok: true, slug: data.slug };
      }
      const data = (await response.json().catch(() => null)) as { postId?: string } | null;
      return { ok: true, postId: data?.postId };
    }

    // Non-2xx: try to read a message from the response body. A readable
    // message, when the server sends one next to the error code, wins.
    let errorMessage: string | undefined;
    let existingPostId: string | undefined;
    try {
      const data = (await response.json()) as { error?: string; message?: string; existingPostId?: unknown };
      errorMessage = data.message ?? data.error;
      if (response.status === 409 && typeof data.existingPostId === 'string') existingPostId = data.existingPostId;
    } catch {
      // Body unreadable; fall through to fallback.
    }

    return {
      ok: false,
      error: errorMessage ?? `Request failed with status ${response.status}`,
      ...(existingPostId ? { existingPostId } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

/**
 * Submit an edit to an existing post body. POST /api/posts/<postId>/edit with
 * { bodyMd }. On 2xx resolves { ok: true }; any non-2xx resolves { ok: false, error }.
 * Never throws.
 */
export async function submitEdit(args: {
  postId: string;
  bodyMd: string;
  fetchImpl?: typeof fetch;
}): Promise<ComposerResult> {
  const fetcher = args.fetchImpl ?? fetch;
  try {
    const response = await fetcher(`/api/posts/${args.postId}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bodyMd: args.bodyMd }),
    });
    if (response.status >= 200 && response.status < 300) {
      return { ok: true };
    }
    let errorMessage: string | undefined;
    try {
      const data = (await response.json()) as { error?: string };
      errorMessage = data.error;
    } catch {
      // Body unreadable; fall through to fallback.
    }
    return { ok: false, error: errorMessage ?? `Request failed with status ${response.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}
