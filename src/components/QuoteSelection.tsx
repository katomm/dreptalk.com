// Desktop select-to-quote: when the user finishes a mouse text selection inside a
// single post body, show a floating "Quote reply" button. Clicking it dispatches
// the passage (clamped to that one post) to the Composer via a window event. This
// island only detects and dispatches, the Composer decides whether to append and
// shows the confirmation. Mounted once per thread, inside the writer-only gate.
// The rationale panel of a vote reply is a quote source too: there a passage
// links to the vote page and may not exceed VOTE_QUOTE_MAX_CHARS, so the whole
// rationale cannot be pasted in one go.
import { useEffect, useRef, useState } from 'react';
import { dispatchQuote, type QuoteEventDetail } from '@/lib/forum/quoteEvent.js';
import { VOTE_QUOTE_MAX_CHARS } from '@/lib/forum/voteReply.js';

type FloatingButton =
  | { top: number; left: number; detail: QuoteEventDetail; refused?: undefined }
  | { top: number; left: number; detail?: undefined; refused: string };

const QUOTE_SOURCE_SELECTOR = 'article[data-post-id], [data-quote-source="vote"]';

// The vote page or the Votes tab row, as the server renders it. Anything else
// (another origin, spaces or parentheses that would end the Markdown link) is
// refused rather than quoted.
const LOCAL_HREF = /^\/(?!\/)[^\s()<>]*$/;

// anchorNode is usually a Text node, which has no closest(), so climb to an
// element first, then find the enclosing post article or rationale panel.
function closestQuoteSource(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  return el?.closest<HTMLElement>(QUOTE_SOURCE_SELECTOR) ?? null;
}

// Intersects the selection with the source's prose so a drag that spills into
// the next post (or the panel's summary) quotes only the anchor source's portion.
// Returns the clamped range, or null when there is no usable overlap. Works for
// backward selections too, since it compares boundary points rather than
// trusting anchor/focus order.
function clampRangeToSource(range: Range, source: HTMLElement): Range | null {
  const prose = source.querySelector<HTMLElement>('.prose');
  if (!prose) return null;
  const sourceRange = document.createRange();
  sourceRange.selectNodeContents(prose);
  const clamped = range.cloneRange();
  if (clamped.compareBoundaryPoints(Range.START_TO_START, sourceRange) < 0) {
    clamped.setStart(sourceRange.startContainer, sourceRange.startOffset);
  }
  if (clamped.compareBoundaryPoints(Range.END_TO_END, sourceRange) > 0) {
    clamped.setEnd(sourceRange.endContainer, sourceRange.endOffset);
  }
  return clamped.collapsed ? null : clamped;
}

// The composer refuses quotes while editing or submitting, so do not offer one.
function composerBusy(): boolean {
  const state = document.querySelector('form[data-composer-state]')?.getAttribute('data-composer-state');
  return state === 'edit' || state === 'submitting';
}

// Build the permalink from safe parts only: the routing-controlled pathname,
// the post hash, and the whitelisted tab/page params rebuilt through
// URLSearchParams, which percent-encodes values. This drops any other query
// string, so a crafted URL cannot smuggle Markdown-breaking characters (like a
// stray ")") into the attribution link target.
function postHref(postId: string): string {
  const u = new URL(window.location.href);
  const safeParams = new URLSearchParams();
  for (const key of ['tab', 'page']) {
    const value = u.searchParams.get(key);
    if (value) safeParams.set(key, value);
  }
  const query = safeParams.toString();
  return `${u.pathname}${query ? `?${query}` : ''}#post-${postId}`;
}

// The quote a selection in this source would make, a refusal hint, or null
// when the source offers no quote at all.
function quoteFor(source: HTMLElement, text: string): { detail: QuoteEventDetail } | { refused: string } | null {
  if (source.matches('[data-quote-source="vote"]')) {
    const href = source.getAttribute('data-quote-href') ?? '';
    if (!LOCAL_HREF.test(href)) return null;
    if (text.length > VOTE_QUOTE_MAX_CHARS) return { refused: 'Quote a shorter passage' };
    return { detail: { author: source.getAttribute('data-quote-author') ?? '', text, href } };
  }
  const postId = source.getAttribute('data-post-id') ?? '';
  if (!postId) return null;
  const author = source.getAttribute('data-post-author') ?? '';
  return { detail: { postId, author, text, href: postHref(postId) } };
}

export default function QuoteSelection() {
  const [button, setButton] = useState<FloatingButton | null>(null);
  // Payload captured at show time, so the click never re-reads a selection that
  // the click itself may have collapsed.
  const buttonRef = useRef<FloatingButton | null>(null);
  buttonRef.current = button;

  useEffect(() => {
    const clear = () => setButton(null);

    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (e.target instanceof Element && e.target.closest('[data-quote-button]')) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return clear();
      const source = closestQuoteSource(sel.anchorNode);
      if (!source) return clear();
      const range = clampRangeToSource(sel.getRangeAt(0), source);
      if (!range) return clear();
      const text = range.toString().trim();
      if (text.length < 2) return clear();
      if (composerBusy()) return clear();
      const quote = quoteFor(source, text);
      if (!quote) return clear();

      const rect = range.getBoundingClientRect();
      const top = rect.top - 8;
      const left = rect.left + rect.width / 2;
      setButton('refused' in quote ? { top, left, refused: quote.refused } : { top, left, detail: quote.detail });
    };

    // A pointerdown outside the button dismisses it (and precedes a fresh drag).
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-quote-button]')) return;
      clear();
    };
    const onScroll = () => clear();
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') clear(); };
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) clear();
    };

    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, []);

  if (!button) return null;

  if (button.refused !== undefined) {
    return (
      <div
        role="status"
        data-quote-button
        style={{
          position: 'fixed',
          top: button.top,
          left: button.left,
          transform: 'translate(-50%, -100%)',
          zIndex: 60,
          padding: '0.375rem 0.625rem',
          fontSize: '0.8125rem',
          background: 'var(--fg)',
          color: 'var(--bg)',
          borderRadius: '0.375rem',
          boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
        }}
      >
        {button.refused}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-quote-button
      // Keep the selection alive: a plain click would collapse it before onClick.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const b = buttonRef.current;
        if (b?.detail) dispatchQuote(b.detail);
        window.getSelection()?.removeAllRanges();
        setButton(null);
      }}
      style={{
        position: 'fixed',
        top: button.top,
        left: button.left,
        transform: 'translate(-50%, -100%)',
        zIndex: 60,
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.375rem',
        padding: '0.375rem 0.625rem',
        fontSize: '0.8125rem',
        background: 'var(--fg)',
        color: 'var(--bg)',
        border: 'none',
        borderRadius: '0.375rem',
        cursor: 'pointer',
        boxShadow: '0 2px 8px rgba(0,0,0,0.25)',
      }}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
        <path d="M7 7h4v6H7a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm8 0h4v6h-4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
      </svg>
      Quote reply
    </button>
  );
}
