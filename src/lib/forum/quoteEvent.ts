// The contract between a post's floating "Quote reply" button (the QuoteSelection
// island) and the Composer island, one window event, one detail shape, defined
// once so dispatcher and listener cannot drift. Mirrors replyEvent.ts. A quote
// comes from a post or from the rationale panel of a vote reply.

export const QUOTE_EVENT = 'dreptalk:quote';

export interface QuoteEventDetail {
  /** The post the passage was quoted from, absent for a vote rationale. */
  postId?: string;
  /** The post author's or voter's display name, for the attribution link label. */
  author: string;
  /** The plain-text selected passage, already clamped to its post or panel. */
  text: string;
  /** Local link to the source (a post permalink or the vote page), no origin. */
  href: string;
}

/** Dispatches the quote event the Composer island listens for. */
export function dispatchQuote(detail: QuoteEventDetail): void {
  window.dispatchEvent(new CustomEvent<QuoteEventDetail>(QUOTE_EVENT, { detail }));
}
