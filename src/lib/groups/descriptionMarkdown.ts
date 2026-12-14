// A group description is Markdown from the group's profile document. The page shows it rendered,
// meta tags, structured data and the share card take its plain text.
import { htmlToText } from '../forum/view.js';
import { enhanceStoredHtml, renderMarkdown } from '../markdown.js';

/** Sanitized HTML for the group page. */
export function groupDescriptionHtml(md: string): string {
  return enhanceStoredHtml(renderMarkdown(md));
}

/** The description as one line of plain text, without Markdown markers. */
export function groupDescriptionText(md: string): string {
  return htmlToText(renderMarkdown(md));
}
