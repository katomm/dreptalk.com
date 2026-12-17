import { forwardRef, useImperativeHandle, useState, useEffect, useLayoutEffect, useRef, useCallback, type CSSProperties } from 'react';
import { applyMarkdown, shortcutAction, type MarkdownAction, type SelectionState } from '@/lib/forum/markdownToolbar.js';
import { TOOLBAR_ICON } from '@/lib/forum/markdownToolbarIcons.js';
import { continueList } from '@/lib/forum/markdownEnter.js';
import { linkFromPaste } from '@/lib/forum/markdownPaste.js';
import { detectMentionQuery, filterCandidates, insertMention, insertMentionTrigger, type ActiveMention } from '@/lib/forum/mentionAutocomplete.js';
import type { MentionCandidate } from '@/lib/db/mentionCandidates.js';

// Fetched once per page; the candidate set is small and edge-cached.
let candidatesPromise: Promise<MentionCandidate[]> | null = null;
function loadCandidates(): Promise<MentionCandidate[]> {
  candidatesPromise ??= fetch('/api/mention-candidates')
    .then((res) => {
      // An HTTP error (e.g. a 503 while the DB is briefly unavailable) throws
      // into the catch below, so it is retried like a network failure instead
      // of pinning an empty candidate list for the rest of the page session.
      if (!res.ok) throw new Error(`mention candidates ${res.status}`);
      return res.json() as Promise<{ candidates: MentionCandidate[] }>;
    })
    .then((data) => data.candidates)
    .catch(() => {
      // Allow a retry on the next '@' instead of caching a transient failure.
      candidatesPromise = null;
      return [];
    });
  return candidatesPromise;
}

// Toolbar buttons: the icon comes from TOOLBAR_ICON[action], title is the
// tooltip and accessible name.
const TOOLBAR: { action: MarkdownAction; title: string }[] = [
  { action: 'bold', title: 'Bold (Cmd/Ctrl+B)' },
  { action: 'italic', title: 'Italic (Cmd/Ctrl+I)' },
  { action: 'strike', title: 'Strikethrough' },
  { action: 'heading', title: 'Heading' },
  { action: 'link', title: 'Link (Cmd/Ctrl+K)' },
  { action: 'quote', title: 'Quote' },
  { action: 'list', title: 'Bullet list' },
  { action: 'orderedList', title: 'Numbered list' },
  { action: 'code', title: 'Code' },
];

// Shared square style for every toolbar button, split by disabled state so the
// two variants are static module constants (no per-render object allocation on
// the keystroke path).
const TOOLBAR_BTN: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '2rem',
  height: '2rem',
  border: '1px solid var(--border)',
  borderRadius: '0.375rem',
  background: 'var(--bg)',
  color: 'var(--fg)',
  lineHeight: 1,
};
const TOOLBAR_BTN_ENABLED: CSSProperties = { ...TOOLBAR_BTN, cursor: 'pointer' };
const TOOLBAR_BTN_DISABLED: CSSProperties = { ...TOOLBAR_BTN, cursor: 'not-allowed' };

// One <path> Lucide glyph (24x24 stroke grid) at button size, inheriting the
// button's currentColor so it themes with --fg.
function ToolbarIcon({ path }: { path: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

// A single toolbar button (icon + tooltip). Shared by the formatting actions and
// the mention trigger so the button chrome lives in one place. onMouseDown is
// prevented so clicking never blurs the textarea (which would drop the caret and
// close the mention panel).
function ToolbarButton({ title, path, disabled, onClick }: { title: string; path: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={disabled ? TOOLBAR_BTN_DISABLED : TOOLBAR_BTN_ENABLED}
    >
      <ToolbarIcon path={path} />
    </button>
  );
}

export interface MarkdownEditorHandle {
  focus(): void;
  focusAtEnd(): void;
}

export interface MarkdownEditorProps {
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  minRows?: number;
  idPrefix?: string;
  showCounter?: boolean;
  helpText?: boolean;
  /** @mention autocomplete and its toolbar button. Off for text published outside the forum. */
  mentions?: boolean;
  /** Profile slugs the @mention picker lists first (the thread's participants, most recent first). */
  preferredMentions?: readonly string[];
}

// Controlled Markdown editor shared by the forum composer and the vote rationale
// modal. Toolbar + textarea + a Preview toggle backed by /api/preview (server
// sanitized). The imperative focus() handle resets to edit mode and focuses the
// textarea, which the composer uses when a Reply/Edit action targets it.
/** The textarea's id, for a caller that labels the editor from outside. */
export function markdownBodyId(idPrefix: string): string {
  return `${idPrefix}-body`;
}

const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor(
  { value, onChange, maxLength, label, placeholder = 'Write in Markdown...', disabled = false, required = false, minRows = 7, idPrefix = 'md', showCounter = false, helpText = true, mentions = true, preferredMentions },
  ref,
) {
  const [showPreview, setShowPreview] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Aborts the in-flight preview request so a slower older response can never
  // overwrite a newer one (fast typing), and is cancelled on unmount.
  const previewAbortRef = useRef<AbortController | null>(null);
  // True until the first fetch after opening preview, so that toggle renders
  // immediately while later keystrokes still debounce.
  const firstPreviewRef = useRef(true);
  const pendingSelRef = useRef<{ start: number; end: number } | null>(null);
  const bodyId = markdownBodyId(idPrefix);

  // @mention autocomplete: candidates load lazily on the first '@', the panel
  // sits below the textarea (not caret-anchored).
  const [candidates, setCandidates] = useState<MentionCandidate[] | null>(null);
  const [active, setActive] = useState<ActiveMention | null>(null);
  const [highlight, setHighlight] = useState(0);

  useImperativeHandle(ref, () => ({
    focus() {
      setShowPreview(false);
      // Defer to after the edit-mode re-render so the textarea exists.
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
    focusAtEnd() {
      setShowPreview(false);
      // Defer to after any re-render so the textarea exists, then drop the caret
      // at the end of the text.
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
      });
    },
  }), []);

  // Applies a programmatic edit and then selects start..end. The changed span
  // goes through the browser's own insertText so the edit joins the native undo
  // history and Cmd/Ctrl+Z reverts it. Where insertText is unavailable (test
  // DOMs, very old browsers) it falls back to a plain controlled update.
  const commit = useCallback(
    ({ text, start, end }: SelectionState) => {
      const el = textareaRef.current;
      pendingSelRef.current = { start, end };
      if (el && text === el.value) {
        // Nothing changed, so no re-render restores the selection: do it here.
        pendingSelRef.current = null;
        el.focus();
        el.setSelectionRange(start, end);
        return;
      }
      if (el && typeof document.execCommand === 'function') {
        const old = el.value;
        const max = Math.min(old.length, text.length);
        let head = 0;
        while (head < max && old[head] === text[head]) head++;
        let tail = 0;
        while (tail < max - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
        const insert = text.slice(head, text.length - tail);
        el.focus();
        el.setSelectionRange(head, old.length - tail);
        const ok = insert ? document.execCommand('insertText', false, insert) : document.execCommand('delete');
        // The input event already passed the new value to onChange.
        if (ok && el.value === text) return;
      }
      onChange(text);
    },
    [onChange],
  );

  const runAction = useCallback(
    (action: MarkdownAction) => {
      const el = textareaRef.current;
      if (!el) return;
      commit(applyMarkdown({ text: value, start: el.selectionStart, end: el.selectionEnd }, action));
    },
    [value, commit],
  );

  // Toolbar "@" button: insert an '@' trigger and open the mention picker, so
  // the feature is discoverable without knowing to type '@'. Seeds the active
  // mention directly (empty query) and loads candidates on first use.
  const triggerMention = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const next = insertMentionTrigger(value, el.selectionStart, el.selectionEnd);
    pendingSelRef.current = { start: next.caret, end: next.caret };
    setHighlight(0);
    setActive({ start: next.at, query: '' });
    if (candidates === null) void loadCandidates().then(setCandidates);
    onChange(next.text);
  }, [value, onChange, candidates]);

  // Restore focus + selection after a toolbar edit updates the value.
  // biome-ignore lint/correctness/useExhaustiveDependencies: value is the intended re-run trigger (restore caret after the value updates), not read in the effect body
  useLayoutEffect(() => {
    const sel = pendingSelRef.current;
    if (!sel || !textareaRef.current) return;
    pendingSelRef.current = null;
    textareaRef.current.focus();
    textareaRef.current.setSelectionRange(sel.start, sel.end);
  }, [value]);

  // Recomputes the active @mention from the caret position; called after any
  // change to the textarea value or caret so the panel tracks typing and
  // caret movement. Candidates are fetched lazily on the first '@'.
  const syncActive = (el: HTMLTextAreaElement) => {
    if (!mentions) return;
    const next = detectMentionQuery(el.value, el.selectionStart);
    if (next?.start !== active?.start || next?.query !== active?.query) setHighlight(0);
    setActive(next);
    if (next && candidates === null) void loadCandidates().then(setCandidates);
  };

  const suggestions = active && candidates ? filterCandidates(candidates, active.query, preferredMentions) : [];
  const panelOpen = active !== null && suggestions.length > 0;

  // Replaces the active mention with the chosen slug and restores the caret
  // afterward, reusing the same pendingSelRef mechanism the toolbar actions use.
  const acceptSuggestion = (cand: MentionCandidate) => {
    const el = textareaRef.current;
    if (!el || !active) return;
    const next = insertMention(value, active, el.selectionStart, cand.slug);
    pendingSelRef.current = { start: next.caret, end: next.caret };
    setActive(null);
    onChange(next.text);
  };

  const fetchPreview = useCallback(async (md: string) => {
    // Supersede any in-flight preview so an older, slower response cannot land
    // after a newer one and show stale HTML.
    previewAbortRef.current?.abort();
    if (!md.trim()) {
      setPreviewHtml('');
      setPreviewFailed(false);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    previewAbortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Without mentions the text is published outside the forum, so it is
        // rendered the way the governance action page renders it (parts mode:
        // no @mention links), not the way a forum post is.
        body: JSON.stringify(mentions ? { bodyMd: md } : { parts: { body: md } }),
        signal: ctrl.signal,
      });
      if (!ctrl.signal.aborted && res.ok) {
        const data = (await res.json()) as { html: string | { body?: string } };
        const html = typeof data.html === 'string' ? data.html : (data.html.body ?? '');
        if (!ctrl.signal.aborted) {
          setPreviewHtml(html);
          setPreviewFailed(false);
        }
      } else if (!ctrl.signal.aborted) {
        // A refused preview must not read as an empty text: say it failed.
        setPreviewHtml('');
        setPreviewFailed(true);
      }
    } catch {
      // The AbortError on supersede is expected and stays silent. Any other
      // failure is shown, so the box does not claim there is nothing to show.
      if (!ctrl.signal.aborted) {
        setPreviewHtml('');
        setPreviewFailed(true);
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [mentions]);

  // Cancel any in-flight preview when the editor unmounts.
  useEffect(() => () => previewAbortRef.current?.abort(), []);

  // Re-arm the immediate-render flag whenever preview closes, so the next open
  // fetches without waiting on the debounce.
  useEffect(() => {
    if (!showPreview) firstPreviewRef.current = true;
  }, [showPreview]);

  useEffect(() => {
    if (!showPreview) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // First fetch after opening preview is instant; subsequent keystrokes debounce.
    const delay = firstPreviewRef.current ? 0 : 400;
    firstPreviewRef.current = false;
    debounceRef.current = setTimeout(() => {
      void fetchPreview(value);
    }, delay);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [value, showPreview, fetchPreview]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
        {label ? (
          <label htmlFor={bodyId} style={{ fontSize: '0.875rem', color: 'var(--muted)' }}>{label}</label>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => setShowPreview((p) => !p)}
          style={{ fontSize: '0.8125rem', color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
        >
          {showPreview ? 'Edit' : 'Preview'}
        </button>
      </div>

      {showPreview ? (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: previewHtml is server-sanitized markdown (renderMarkdown in src/lib/markdown.ts, via /api/preview)
        <div dangerouslySetInnerHTML={{ __html: previewHtml || `<p style="color:var(--muted)">${loading ? 'Loading preview...' : previewFailed ? 'The preview could not be loaded. Your text is not affected and can still be posted.' : 'Nothing to preview yet.'}</p>` }}
          className="prose"
          style={{ minHeight: '7rem', padding: '0.5rem 0.75rem', border: '1px solid var(--border)', borderRadius: '0.375rem', fontSize: '0.9375rem', lineHeight: '1.6', overflowWrap: 'break-word' }}
        />
      ) : (
        <>
          <div role="toolbar" aria-label="Markdown formatting" style={{ display: 'flex', gap: '0.25rem', marginBottom: '0.375rem', flexWrap: 'wrap' }}>
            {TOOLBAR.map(({ action, title }) => (
              <ToolbarButton key={action} title={title} path={TOOLBAR_ICON[action]} disabled={disabled} onClick={() => runAction(action)} />
            ))}
            {mentions && (
              <ToolbarButton title="Mention someone" path={TOOLBAR_ICON.mention} disabled={disabled} onClick={triggerMention} />
            )}
          </div>
          <textarea
            ref={textareaRef}
            id={bodyId}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              syncActive(e.target);
            }}
            onKeyDown={(e) => {
              // Cmd/Ctrl+B, +I and +K format the selection like the toolbar buttons. The
              // cancelled event tells the site search to leave Cmd/Ctrl+K alone here.
              const shortcut = e.nativeEvent.isComposing ? null : shortcutAction(e);
              if (shortcut) {
                e.preventDefault();
                setActive(null);
                runAction(shortcut);
                return;
              }
              if (panelOpen) {
                // An Enter that confirms an IME composition (e.g. picking a Japanese/Chinese
                // candidate) must not also accept a mention suggestion.
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHighlight((h) => (h + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHighlight((h) => (h - 1 + suggestions.length) % suggestions.length);
                } else if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  acceptSuggestion(suggestions[highlight]);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setActive(null);
                }
                return;
              }
              // Plain Enter continues a Markdown list (Shift/Cmd/Ctrl+Enter and IME
              // confirmations fall through to a normal newline or submit).
              if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) {
                const el = e.currentTarget;
                const next = continueList({ text: value, start: el.selectionStart, end: el.selectionEnd });
                if (next) {
                  e.preventDefault();
                  commit(next);
                }
              }
            }}
            onPaste={(e) => {
              const el = e.currentTarget;
              // Fast path: only a real selection can become a link, so skip
              // reading the clipboard on an ordinary caret paste (linkFromPaste
              // re-checks this).
              if (el.selectionStart === el.selectionEnd) return;
              const next = linkFromPaste(
                { text: value, start: el.selectionStart, end: el.selectionEnd },
                e.clipboardData.getData('text/plain'),
              );
              if (next) {
                e.preventDefault();
                setActive(null);
                commit(next);
              }
            }}
            onKeyUp={(e) => {
              // Escape/Enter/Tab already changed `active` directly in onKeyDown; the value
              // and caret are unchanged, so an unguarded syncActive here would re-detect the
              // same mention and immediately reopen the panel (or undo the just-made accept).
              if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab') return;
              syncActive(e.currentTarget);
            }}
            onClick={(e) => syncActive(e.currentTarget)}
            onBlur={() => setActive(null)}
            placeholder={placeholder}
            maxLength={maxLength}
            required={required}
            disabled={disabled}
            rows={minRows}
            style={{ width: '100%', padding: '0.5rem 0.75rem', border: '1px solid var(--border)', borderRadius: '0.375rem', background: 'var(--bg)', color: 'var(--fg)', fontSize: '0.9375rem', lineHeight: '1.6', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box' }}
          />
          {active !== null && suggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Mention suggestions"
              style={{ margin: '0.25rem 0 0', padding: '0.25rem', border: '1px solid var(--border)', borderRadius: '0.375rem', background: 'var(--bg)', maxHeight: '14rem', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.12)' }}
            >
              {suggestions.map((cand, i) => (
                <button
                  key={cand.slug}
                  type="button"
                  role="option"
                  aria-selected={i === highlight}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => acceptSuggestion(cand)}
                  onMouseEnter={() => setHighlight(i)}
                  style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', width: '100%', padding: '0.35rem 0.5rem', border: 'none', borderRadius: '0.25rem', background: i === highlight ? 'var(--surface)' : 'transparent', color: 'var(--fg)', cursor: 'pointer', textAlign: 'left', fontSize: '0.875rem' }}
                >
                  <span style={{ fontWeight: 600 }}>{cand.name}</span>
                  <span style={{ color: 'var(--muted)', fontSize: '0.8125rem' }}>@{cand.slug}</span>
                  <span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: '0.6875rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{cand.kind === 'drep' ? 'DRep' : 'SPO'}</span>
                </button>
              ))}
            </div>
          )}
          {showCounter && (
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.8125rem', color: value.length > maxLength * 0.9 ? 'var(--accent)' : 'var(--muted)', textAlign: 'right' }}>
              {value.length} / {maxLength}
            </p>
          )}
        </>
      )}

      {helpText && (
        <p style={{ margin: '0.5rem 0 0', fontSize: '0.8125rem', color: 'var(--muted)' }}>
          Use the toolbar or type Markdown directly: headings, bold, italics, strikethrough, links, quotes, lists, and code.{mentions ? ' Type @ to mention someone.' : ''}
        </p>
      )}
    </div>
  );
});

export default MarkdownEditor;
