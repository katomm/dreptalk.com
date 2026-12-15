// @vitest-environment happy-dom
// DOM tests for select-to-quote: a selection inside a post quotes that post,
// a selection inside the vote reply's rationale panel quotes the vote and is
// capped at VOTE_QUOTE_MAX_CHARS.
import { afterEach, describe, it, expect } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import QuoteSelection from './QuoteSelection.tsx';
import { QUOTE_EVENT, type QuoteEventDetail } from '@/lib/forum/quoteEvent.js';
import { VOTE_QUOTE_MAX_CHARS } from '@/lib/forum/voteReply.js';

const listeners: EventListener[] = [];

afterEach(() => {
  for (const l of listeners.splice(0)) window.removeEventListener(QUOTE_EVENT, l);
  cleanup();
  document.body.innerHTML = '';
  window.getSelection()?.removeAllRanges();
});

function mountPost(text: string): HTMLElement {
  const article = document.createElement('article');
  article.setAttribute('data-post-id', 'p42');
  article.setAttribute('data-post-author', 'Alice');
  article.innerHTML = `<div class="prose"><p>${text}</p></div>`;
  document.body.appendChild(article);
  return article;
}

function mountVotePanel(text: string): HTMLElement {
  const panel = document.createElement('details');
  panel.open = true;
  panel.setAttribute('data-quote-source', 'vote');
  panel.setAttribute('data-quote-author', 'DRep Bob');
  panel.setAttribute('data-quote-href', '/dreps/bob/vote/some-action/');
  panel.innerHTML = `<summary>Show rationale</summary><div class="prose"><p>${text}</p></div>`;
  document.body.appendChild(panel);
  return panel;
}

// Selects the whole paragraph text of the container, then releases the mouse.
function selectAndRelease(container: HTMLElement) {
  const textNode = container.querySelector('p')!.firstChild!;
  const range = document.createRange();
  range.setStart(textNode, 0);
  range.setEnd(textNode, textNode.textContent!.length);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
  act(() => {
    textNode.parentElement!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' }));
  });
}

function captureQuotes(): QuoteEventDetail[] {
  const seen: QuoteEventDetail[] = [];
  const listener: EventListener = (e) => seen.push((e as CustomEvent<QuoteEventDetail>).detail);
  listeners.push(listener);
  window.addEventListener(QUOTE_EVENT, listener);
  return seen;
}

describe('QuoteSelection', () => {
  it('quotes a post with its post permalink', () => {
    const seen = captureQuotes();
    render(<QuoteSelection />);
    selectAndRelease(mountPost('A passage from the post'));
    fireEvent.click(screen.getByText('Quote reply'));
    expect(seen.at(-1)).toMatchObject({ postId: 'p42', author: 'Alice', text: 'A passage from the post' });
    expect(seen.at(-1)!.href.endsWith('#post-p42')).toBe(true);
  });

  it('quotes a passage of the rationale panel up to the cap, linking to the vote page', () => {
    const seen = captureQuotes();
    render(<QuoteSelection />);
    const text = 'a'.repeat(VOTE_QUOTE_MAX_CHARS);
    selectAndRelease(mountVotePanel(text));
    fireEvent.click(screen.getByText('Quote reply'));
    const detail = seen.at(-1)!;
    expect(detail.postId).toBeUndefined();
    expect(detail).toMatchObject({ author: 'DRep Bob', text, href: '/dreps/bob/vote/some-action/' });
  });

  it('refuses a longer passage of the rationale panel and dispatches nothing', () => {
    const seen = captureQuotes();
    render(<QuoteSelection />);
    selectAndRelease(mountVotePanel('a'.repeat(VOTE_QUOTE_MAX_CHARS + 1)));
    expect(screen.queryByText('Quote reply')).toBeNull();
    expect(screen.getByText('Quote a shorter passage')).toBeTruthy();
    expect(seen).toHaveLength(0);
  });

  it('keeps long passages quotable in posts', () => {
    const seen = captureQuotes();
    render(<QuoteSelection />);
    selectAndRelease(mountPost('a'.repeat(VOTE_QUOTE_MAX_CHARS + 1)));
    fireEvent.click(screen.getByText('Quote reply'));
    expect(seen.at(-1)!.text).toHaveLength(VOTE_QUOTE_MAX_CHARS + 1);
  });

  it('ignores a vote panel whose link is not a local path', () => {
    const seen = captureQuotes();
    for (const href of ['https://evil.example/x', '//evil.example/x', '/a) [b](c']) {
      cleanup();
      document.body.innerHTML = '';
      render(<QuoteSelection />);
      const panel = mountVotePanel('A short passage');
      panel.setAttribute('data-quote-href', href);
      selectAndRelease(panel);
      expect(screen.queryByText('Quote reply')).toBeNull();
    }
    expect(seen).toHaveLength(0);
  });
});
