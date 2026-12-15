// Pure helpers for forum view rendering: pagination, cache headers, relative time, JSON-LD.
// No I/O, no side effects; all functions are deterministic and testable.

import { formatAda as adaFull, formatAdaCompact as adaCompact } from '../format/ada.js';
import { escapeHtml } from '../html/escape.js';

/** Canonical origin for the site, used as fallback when Astro.site is not configured. */
export const SITE_ORIGIN = 'https://dreptalk.com';

/**
 * Parse a page number from a URL query param string.
 * Returns a 1-based page number, min 1, default 1.
 * Ignores garbage input (non-numeric strings, negative numbers, etc.).
 */
export function parsePage(param: string | null): number {
  if (param === null || param === '') return 1;
  const n = parseInt(param, 10);
  if (!Number.isFinite(n) || n < 1) return 1;
  return n;
}

/**
 * Convert a 1-based page number to a zero-based offset for use in SQL OFFSET.
 */
export function pageToOffset(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

/**
 * Returns appropriate Cache-Control header value based on authentication state.
 * Authenticated users get private/no-store to prevent shared-cache poisoning.
 * Anonymous users get a short public cache for edge performance: a copy counts
 * as fresh for a minute, and for ten minutes after that it is still served at
 * once while a re-render runs behind it (see lib/http/pageCache). So a page is
 * rendered at most once a minute per colo however often it is requested, and no
 * visitor waits on a render.
 */
export function cacheControlFor(user: unknown | null): string {
  return user ? 'private, no-store' : 'public, s-maxage=60, stale-while-revalidate=600';
}

/**
 * Serialize a value to a JSON string safe for embedding inside a
 * <script type="application/ld+json"> block.
 *
 * The only required escape is `</` -> `<\/`: the JSON spec allows both
 * forms and parsers handle them identically, but the unescaped form ends
 * the enclosing <script> element when a string value contains `</script>`.
 *
 * @param data - Any JSON-serializable value.
 * @returns JSON string with `</` escaped to `<\/`.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/<\//g, '<\\/');
}

/**
 * Truncates a long id (e.g. a stake address) to at most `len` characters,
 * appending "..." when truncation occurs. Default len is 16.
 */
export function truncateId(id: string, len = 16): string {
  return id.length > len ? `${id.slice(0, len)}...` : id;
}

/**
 * Middle truncation for a long id: keeps the bech32 prefix and the distinctive
 * tail (e.g. "drep1yf3y...0hks02d7"). Ids short enough to show whole pass
 * through unchanged.
 */
export function truncateIdMiddle(id: string, head = 9, tail = 8): string {
  return id.length > head + tail + 3 ? `${id.slice(0, head)}...${id.slice(-tail)}` : id;
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function codePoint(n: number): string {
  if (!Number.isFinite(n) || n < 1 || n > 0x10ffff) return '';
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
}

/**
 * Decodes the HTML entities that survive tag-stripping (numeric, hex, and the
 * common named ones) into real characters, so a plain-text excerpt reads as text
 * ("It's", not "It&#39;s"). A single /g pass never re-scans its own output, so
 * "&amp;lt;" decodes to "&lt;" rather than "<".
 */
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => codePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(Number.parseInt(d, 10)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name) => NAMED_ENTITIES[name]);
}

/**
 * Strips HTML tags, decodes entities to plain text, and collapses whitespace.
 * Full text, no truncation. The plain-text form of sanitized HTML, used for the
 * rationale full-text index and (via excerptFromHtml) for meta descriptions.
 */
export function htmlToText(html: string): string {
  return decodeEntities(html.replace(INLINE_TAG_RE, '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Inline (phrasing) tags. Removed without a space when text is taken from HTML,
 * so "<a>2032</a>." reads "2032." and not "2032 .". Every other tag separates
 * words and becomes a space.
 */
const INLINE_TAGS = 'a|em|strong|b|i|u|s|del|code|span|mark|sub|sup';
const INLINE_TAG_RE = new RegExp(`</?(?:${INLINE_TAGS})\\b[^>]*>`, 'gi');
const INLINE_TAG_NAME_RE = new RegExp(`^</?(${INLINE_TAGS})\\b`, 'i');

/**
 * Excerpt of sanitized HTML that keeps inline markup (links, emphasis, code) and
 * flattens blocks into one run of text, cut like excerptFromHtml: same text, same
 * word boundary, "..." when cut. Tags still open at the cut are closed, and an
 * inline tag left without text is dropped. Input must be sanitized HTML (the
 * stored rationale and post bodies), the output is safe to set as innerHTML.
 */
export function excerptHtmlFromHtml(html: string, maxLen = 155): string {
  const fullText = htmlToText(html);
  const clipped = clipExcerpt(fullText, maxLen);
  const truncated = clipped !== fullText;
  // Text characters (code points) to keep, the "..." suffix excluded.
  let budget = Array.from(truncated ? clipped.slice(0, -3) : clipped).length;

  let out = '';
  // Open inline tags: [name, opening tag, written yet]. An opening tag is written
  // only once text follows it, so a cut never leaves an empty link behind.
  const open: Array<[string, string, boolean]> = [];
  let pendingSpace = false;
  let started = false;
  for (const token of html.match(/<[^>]*>|[^<]+/g) ?? []) {
    if (budget <= 0) break;
    if (token.startsWith('<')) {
      const inline = INLINE_TAG_NAME_RE.exec(token);
      if (!inline) {
        pendingSpace = started;
        continue;
      }
      const name = inline[1].toLowerCase();
      if (token.startsWith('</')) {
        const at = open.map((t) => t[0]).lastIndexOf(name);
        if (at === -1) continue;
        // Close the matched tag and anything left open inside it.
        for (const [n, , written] of open.splice(at).reverse()) if (written) out += `</${n}>`;
      } else {
        open.push([name, token, false]);
      }
      continue;
    }
    const decoded = decodeEntities(token).replace(/\s+/g, ' ');
    if (decoded.startsWith(' ')) pendingSpace = started;
    const text = decoded.trim();
    if (!text) continue;
    const chars = Array.from((pendingSpace ? ' ' : '') + text);
    const take = chars.slice(0, budget).join('');
    budget -= Math.min(chars.length, budget);
    // Whitespace before any later text, kept from this token's trailing space.
    const trailing = decoded.endsWith(' ');
    if (take.trim()) {
      // A space belongs before the tags that open the next run of text.
      if (take.startsWith(' ')) out += ' ';
      for (const t of open) {
        if (!t[2]) {
          out += t[1];
          t[2] = true;
        }
      }
      out += escapeHtml(take.trimStart());
      started = true;
    }
    pendingSpace = trailing && started;
  }
  for (const [n, , written] of open.reverse()) if (written) out += `</${n}>`;
  return truncated ? `${out.trimEnd()}...` : out;
}

/**
 * Strips HTML tags, decodes entities to plain text, collapses whitespace, and
 * truncates to `maxLen` characters (appending "..." when truncated). For
 * plain-text meta descriptions and JSON-LD text derived from sanitized post HTML.
 */
export function excerptFromHtml(html: string, maxLen = 155): string {
  return clipExcerpt(htmlToText(html), maxLen);
}

/**
 * Truncates plain text to at most `maxLen` characters in total, the "..." suffix
 * included. Cuts on code points (never inside a surrogate pair) and prefers a
 * word boundary.
 */
export function clipExcerpt(text: string, maxLen: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxLen) return text;
  // Back off to the last space within budget (the ellipsis takes 3 characters).
  // A single over-long token with no space still gets a hard cut.
  const slice = chars.slice(0, Math.max(0, maxLen - 3));
  const lastSpace = slice.lastIndexOf(' ');
  const clipped = (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).join('').trimEnd();
  return `${clipped}...`;
}

/**
 * Format a Unix timestamp (ms) as a human-readable relative time string.
 * Designed for short display next to posts and topic rows.
 *
 * Examples: "just now", "5m ago", "2h ago", "3d ago", "6mo ago", "2y ago"
 */
export function formatRelativeTime(unixMs: number, nowMs: number): string {
  const diffMs = nowMs - unixMs;
  const diffSec = Math.floor(diffMs / 1000);

  if (diffSec < 60) return 'just now';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;

  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;

  const diffMo = Math.floor(diffDay / 30);
  if (diffMo < 12) return `${diffMo}mo ago`;

  const diffYr = Math.floor(diffDay / 365);
  return `${diffYr}y ago`;
}

/**
 * Whole ada with the ₳ symbol and thousands separators (rounded; profiles never
 * do exact accounting). Null is treated as 0. Thin wrapper over the canonical
 * {@link adaFull} that keeps the always-a-string, "0 ₳"-on-absent contract these
 * profile/directory views rely on.
 */
export function formatAda(lovelace: string | null): string {
  return adaFull(lovelace) ?? '0 ₳';
}

/**
 * Like {@link formatAda} but abbreviates large amounts (200K, 2.5M, 1.3B) so the
 * voting power fits where horizontal space is tight, e.g. the DRep table on
 * mobile. Null is treated as 0.
 */
export function formatAdaCompact(lovelace: string | null): string {
  return adaCompact(lovelace) ?? '0 ₳';
}

/**
 * Cache-Control for sync-driven anonymous pages (DRep profiles, directory).
 * They change only on the drep-sync cron (~6h), not per request, so they take a
 * longer edge TTL than the 30s forum threads. Logged-in users are never cached.
 */
export function cacheControlForSynced(user: unknown | null): string {
  return user ? 'private, no-store' : 'public, s-maxage=300';
}

export const ACTIVE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const DELEGATOR_MIN = 25;
// Face cap for the full-width RecentlyActiveCard on the landing and discussions
// pages. It wraps freely, so it can show more than the compact home tile.
// Any active gov actors beyond this surface as a "+N more" tail on the card.
export const CARD_FACE_LIMIT = 20;
// Face cap for the compact discussions tile on the signed-in home dashboard.
export const HOME_FACE_LIMIT = 10;

/**
 * Label for the active-participant summary, e.g. "42 DReps, 8 SPOs and 137
 * delegators active in the last 30 days on DRepTalk". A dual-role account counts
 * under both roles. The delegator clause appears only at DELEGATOR_MIN or more.
 * Returns null when no DReps/SPOs are active (the card is hidden, matching the
 * face row which shows DReps/SPOs only).
 */
export function activeLabel(counts: { dreps: number; spos: number; delegators: number }): string | null {
  if (counts.dreps + counts.spos === 0) return null;
  const parts: string[] = [];
  if (counts.dreps > 0) parts.push(`${counts.dreps} ${counts.dreps === 1 ? 'DRep' : 'DReps'}`);
  if (counts.spos > 0) parts.push(`${counts.spos} ${counts.spos === 1 ? 'SPO' : 'SPOs'}`);
  if (counts.delegators >= DELEGATOR_MIN) {
    parts.push(`${counts.delegators} ${counts.delegators === 1 ? 'delegator' : 'delegators'}`);
  }
  const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${joined} active in the last 30 days on DRepTalk`;
}

/** The co-proposer team badge: "Proposer team", plus the team name when the proposer picked one. */
export function teamBadgeLabel(teamLabel: string | null): string {
  return teamLabel ? `Proposer team \u00b7 ${teamLabel}` : 'Proposer team';
}
