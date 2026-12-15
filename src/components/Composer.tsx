import { useState, useEffect, useRef } from 'react';
import { submitComposer, submitEdit, voteReplySuccessUrl, type MandateOptions } from '@/lib/forum/composer.js';
import { REPLY_EVENT, type ReplyEventDetail } from '@/lib/forum/replyEvent.js';
import { EDIT_EVENT, type EditEventDetail } from '@/lib/forum/editEvent.js';
import { QUOTE_EVENT, type QuoteEventDetail } from '@/lib/forum/quoteEvent.js';
import { buildQuoteBlock, appendQuote } from '@/lib/forum/quoteFormat.js';
import { initialDraftBody } from '@/lib/forum/draftTemplate.js';
import { maxPostBody } from '@/lib/forum/postLimits.js';
import MarkdownEditor, { type MarkdownEditorHandle } from '@/components/MarkdownEditor.js';
import { threadPageUrl } from '@/lib/forum/paging.js';
import { VOTE_REPLY_LIMIT, type VoteRefRole } from '@/lib/forum/voteReply.js';

const SELF_VALUE = 'self';
const INVITE_VALUE = 'invite';

/** Maps the picker's select value to the actAs field the API expects. */
function toActAs(value: string): 'self' | 'invite' | { proposerStakeAddr: string } {
  if (value === SELF_VALUE) return 'self';
  if (value === INVITE_VALUE) return 'invite';
  return { proposerStakeAddr: value };
}

/** The vote a team member is answering, handed over by the page for a replyVote link. */
export interface ComposerVoteReplyProps {
  role: VoteRefRole;
  key: string;
  /** The voter's name as on the Votes tab. */
  name: string;
  /** Vote replies the team has used in this topic. */
  used: number;
}

// Leaving vote reply mode also hides the server-rendered rationale panel, so
// nothing quotes a vote into an ordinary reply, and drops replyVote from the
// URL, so the reload after an ordinary reply does not reopen vote mode.
function dropVoteReplyPageState(): void {
  document.querySelector<HTMLElement>('[data-quote-source="vote"]')?.setAttribute('hidden', '');
  const url = new URL(window.location.href);
  if (!url.searchParams.has('replyVote')) return;
  url.searchParams.delete('replyVote');
  window.history.replaceState(window.history.state, '', url);
}

interface ComposerProps {
  mode: 'topic' | 'post';
  categorySlug?: string;
  topicId?: string;
  /** The thread's opening post, whose edit may take the longer draft cap. */
  openingPostId?: string;
  /** Proposal Drafts only. The picker shows when there are two or more choices. */
  mandateOptions?: MandateOptions;
  /** Proposal Drafts only: the draft invite is the only authority, so every write sends actAs 'invite'. */
  inviteOnly?: boolean;
  /** Profile slugs of the thread's participants, listed first by the @mention picker. */
  participantSlugs?: string[];
  /** The topic's slug, for links to a post of the thread. */
  topicSlug?: string;
  /** Opens in vote reply mode: a top-level post that answers this vote. */
  voteReply?: ComposerVoteReplyProps;
}

export default function Composer({ mode, categorySlug, topicId, openingPostId, mandateOptions, inviteOnly, participantSlugs, topicSlug, voteReply }: ComposerProps) {
  const choiceCount =
    (mandateOptions?.proposers.length ?? 0) + (mandateOptions?.allowSelf ? 1 : 0) + (mandateOptions?.inviteLabel ? 1 : 0);
  const showPicker = choiceCount >= 2;
  // Default is the first proposer, the mandate, as the spec asks.
  const [actAsValue, setActAsValue] = useState(mandateOptions?.proposers[0]?.proposerStakeAddr ?? SELF_VALUE);
  const [title, setTitle] = useState('');
  const [bodyMd, setBodyMd] = useState(() => initialDraftBody(mode, categorySlug));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The team's reply that already holds the vote's slot, linked next to the error.
  const [existingReplyId, setExistingReplyId] = useState<string | null>(null);
  // Vote reply mode. Mutually exclusive with replyTo and editingPostId: either
  // of those leaves it, and so does its own Cancel.
  const [voteMode, setVoteMode] = useState<ComposerVoteReplyProps | null>(voteReply ?? null);
  // Reply target set by a post's Reply button (one-level threading).
  const [replyTo, setReplyTo] = useState<ReplyEventDetail | null>(null);
  // Post being edited, set by a post's Edit button. Mutually exclusive with replyTo.
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  // Shown briefly after a quote is appended. Fixed-position so it is visible even
  // when the user is scrolled up at the post they quoted.
  const [quoteToast, setQuoteToast] = useState(false);
  const editorRef = useRef<MarkdownEditorHandle>(null);
  // Same cap the server applies: a new draft or an edit of its opening post may
  // run longer than any other post.
  const bodyMax = maxPostBody(categorySlug, mode === 'topic' || (editingPostId !== null && editingPostId === openingPostId));
  const formRef = useRef<HTMLFormElement>(null);

  // The Reply buttons live in server-rendered markup (no island), so they talk
  // to the composer via a window event. Scroll the form into view and focus the
  // textarea so the click lands the user where they can type.
  useEffect(() => {
    if (mode !== 'post') return;
    const onReply = (e: Event) => {
      const detail = (e as CustomEvent<ReplyEventDetail>).detail;
      if (!detail?.postId) return;
      // Reply, edit and vote reply are mutually exclusive: starting a reply
      // leaves the other two.
      setEditingPostId(null);
      setVoteMode(null);
      dropVoteReplyPageState();
      setReplyTo(detail);
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      editorRef.current?.focus();
    };
    window.addEventListener(REPLY_EVENT, onReply);
    return () => window.removeEventListener(REPLY_EVENT, onReply);
  }, [mode]);

  // Edit buttons live in server-rendered markup; they hand the post id + current
  // source here via a window event (the source is fetched by the dispatcher).
  useEffect(() => {
    if (mode !== 'post') return;
    const onEdit = (e: Event) => {
      const detail = (e as CustomEvent<EditEventDetail>).detail;
      if (!detail?.postId) return;
      setReplyTo(null);
      setVoteMode(null);
      dropVoteReplyPageState();
      setEditingPostId(detail.postId);
      setBodyMd(detail.bodyMd);
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      editorRef.current?.focus();
    };
    window.addEventListener(EDIT_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_EVENT, onEdit);
  }, [mode]);

  // The floating "Quote reply" button lives in server-rendered post markup, it
  // hands the selected passage here via a window event. Quoting never touches
  // replyTo (stacked quotes can come from several posts, so there is no single
  // thread parent) and is refused while editing or submitting. A quote from the
  // rationale panel of a vote reply has no post id.
  useEffect(() => {
    if (mode !== 'post') return;
    const onQuote = (e: Event) => {
      const detail = (e as CustomEvent<QuoteEventDetail>).detail;
      if (!detail?.text) return;
      if (editingPostId || submitting) return;
      const block = buildQuoteBlock({ author: detail.author, href: detail.href, text: detail.text });
      const result = appendQuote(bodyMd, block, bodyMax);
      if (!result.ok) {
        setError('That quote would make the reply too long.');
        return;
      }
      setBodyMd(result.value);
      setQuoteToast(true);
    };
    window.addEventListener(QUOTE_EVENT, onQuote);
    return () => window.removeEventListener(QUOTE_EVENT, onQuote);
  }, [mode, editingPostId, submitting, bodyMd, bodyMax]);

  // Auto-dismiss the confirmation.
  useEffect(() => {
    if (!quoteToast) return;
    const t = setTimeout(() => setQuoteToast(false), 4000);
    return () => clearTimeout(t);
  }, [quoteToast]);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setExistingReplyId(null);
    setSubmitting(true);

    // Edit path: update an existing post, then reload onto it.
    if (editingPostId) {
      const result = await submitEdit({ postId: editingPostId, bodyMd: bodyMd.trim() });
      if (result.ok) {
        sessionStorage.setItem('dreptalk:land-on-post', editingPostId);
        window.location.hash = `post-${editingPostId}`;
        window.location.reload();
      } else {
        setError(result.error ?? 'Something went wrong.');
        setSubmitting(false);
      }
      return;
    }

    const result = await submitComposer({
      mode,
      payload: {
        categorySlug,
        title: title.trim(),
        topicId,
        bodyMd: bodyMd.trim(),
        parentPostId: voteMode ? undefined : replyTo?.postId,
        actAs: showPicker ? toActAs(actAsValue) : inviteOnly ? 'invite' : undefined,
        voteRef: voteMode ? { role: voteMode.role, key: voteMode.key } : undefined,
      },
    });

    if (result.ok) {
      if (voteMode && topicSlug && result.postId) {
        // Open the reply without replyVote, so the page shows the ordinary composer.
        sessionStorage.setItem('dreptalk:land-on-post', result.postId);
        window.location.href = voteReplySuccessUrl(topicSlug, result.postId);
      } else if (mode === 'topic' && result.slug) {
        window.location.href = `/t/${result.slug}/`;
      } else {
        if (result.postId) {
          sessionStorage.setItem('dreptalk:land-on-post', result.postId);
          window.location.hash = `post-${result.postId}`;
        }
        window.location.reload();
      }
    } else {
      setError(result.error ?? 'Something went wrong.');
      setExistingReplyId(result.existingPostId ?? null);
      setSubmitting(false);
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      data-composer-state={editingPostId ? 'edit' : submitting ? 'submitting' : 'reply'}
      style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem' }}
    >
      {quoteToast && (
        <div
          role="status"
          style={{
            position: 'fixed',
            left: '50%',
            bottom: '1.5rem',
            transform: 'translateX(-50%)',
            zIndex: 50,
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            padding: '0.5rem 0.875rem',
            borderRadius: '0.5rem',
            background: 'var(--fg)',
            color: 'var(--bg)',
            fontSize: '0.8125rem',
            boxShadow: '0 4px 16px rgba(0,0,0,0.28)',
          }}
        >
          <span>Added to your reply</span>
          <button
            type="button"
            onClick={() => {
              setQuoteToast(false);
              formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              editorRef.current?.focusAtEnd();
            }}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--bg)',
              textDecoration: 'underline',
              cursor: 'pointer',
              padding: 0,
              font: 'inherit',
            }}
          >
            Jump to reply
          </button>
        </div>
      )}
      {editingPostId && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.8125rem',
            color: 'var(--muted)',
            border: '1px solid var(--border)',
            borderRadius: '0.375rem',
            padding: '0.375rem 0.625rem',
            alignSelf: 'flex-start',
          }}
        >
          <span>Editing your post</span>
          <button
            type="button"
            onClick={() => {
              setEditingPostId(null);
              setBodyMd('');
            }}
            aria-label="Cancel edit"
            title="Cancel editing"
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--muted)',
              cursor: 'pointer',
              padding: 0,
              font: 'inherit',
              lineHeight: 1,
            }}
          >
            &#10005;
          </button>
        </div>
      )}
      {voteMode && (
        <div data-vote-reply style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', fontSize: '0.8125rem', color: 'var(--muted)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <span>Replying to the vote of <strong style={{ color: 'var(--fg)' }}>{voteMode.name}</strong></span>
            <button
              type="button"
              onClick={() => {
                setVoteMode(null);
                dropVoteReplyPageState();
              }}
              title="Post as an ordinary comment instead"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--muted)',
                textDecoration: 'underline',
                cursor: 'pointer',
                padding: 0,
                font: 'inherit',
              }}
            >
              Cancel
            </button>
          </div>
          <span>This is your team's one reply to this vote. You can edit it later. Follow-ups go in the thread.</span>
          <span>{`${voteMode.used} of ${VOTE_REPLY_LIMIT} vote replies used`}</span>
        </div>
      )}
      {replyTo && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            fontSize: '0.8125rem',
            color: 'var(--muted)',
            border: '1px solid var(--border)',
            borderRadius: '0.375rem',
            padding: '0.375rem 0.625rem',
            alignSelf: 'flex-start',
          }}
        >
          <span>
            Replying to <strong style={{ color: 'var(--fg)' }}>{replyTo.author || 'post'}</strong>
          </span>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            aria-label="Cancel reply"
            title="Cancel reply, post as a new comment instead"
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--muted)',
              cursor: 'pointer',
              padding: 0,
              font: 'inherit',
              lineHeight: 1,
            }}
          >
            &#10005;
          </button>
        </div>
      )}
      {mode === 'topic' && (
        <div>
          <label
            htmlFor="composer-title"
            style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted)' }}
          >
            Title
          </label>
          <input
            id="composer-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Topic title"
            autoComplete="off"
            maxLength={200}
            required
            disabled={submitting}
            style={{
              width: '100%',
              padding: '0.5rem 0.75rem',
              border: '1px solid var(--border)',
              borderRadius: '0.375rem',
              background: 'var(--bg)',
              color: 'var(--fg)',
              fontSize: '1rem',
            }}
          />
        </div>
      )}

      {showPicker && !editingPostId && mandateOptions && (
        <div>
          <label
            htmlFor="composer-act-as"
            style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted)' }}
          >
            Post as
          </label>
          <select
            id="composer-act-as"
            value={actAsValue}
            onChange={(e) => setActAsValue(e.target.value)}
            disabled={submitting}
            style={{
              padding: '0.5rem 0.75rem',
              border: '1px solid var(--border)',
              borderRadius: '0.375rem',
              background: 'var(--bg)',
              color: 'var(--fg)',
              fontSize: '1rem',
            }}
          >
            {mandateOptions.proposers.map((p) => (
              <option key={p.proposerStakeAddr} value={p.proposerStakeAddr}>
                {p.label}
              </option>
            ))}
            {mandateOptions.allowSelf && <option value={SELF_VALUE}>As yourself</option>}
            {mandateOptions.inviteLabel && (
              <option value={INVITE_VALUE}>As yourself, invited by {mandateOptions.inviteLabel}</option>
            )}
          </select>
        </div>
      )}

      <MarkdownEditor
        ref={editorRef}
        value={bodyMd}
        onChange={setBodyMd}
        maxLength={bodyMax}
        label={mode === 'topic' ? 'Body' : 'Reply'}
        idPrefix="composer"
        placeholder="Write your message in Markdown..."
        required
        disabled={submitting}
        preferredMentions={participantSlugs}
      />

      {error && (
        <div className="callout callout--error" role="alert">
          <svg className="callout__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <div className="callout__body">
            {error}
            {existingReplyId && topicSlug && (
              <>
                {' '}
                <a href={threadPageUrl({ slug: topicSlug, governance: true, hash: `#post-${existingReplyId}` })}>View reply</a>
              </>
            )}
          </div>
        </div>
      )}

      <div>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Submitting...' : editingPostId ? 'Save edit' : mode === 'topic' ? 'Post topic' : 'Post reply'}
        </button>
      </div>
    </form>
  );
}
