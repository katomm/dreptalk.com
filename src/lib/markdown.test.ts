/**
 * Tests for renderMarkdown and the stored-HTML helpers.
 *
 * Negative cases assert that no dangerous artifact survives sanitization.
 * Positive cases assert that safe Markdown is rendered correctly.
 */

import { richDiff } from './forum/htmlDiff';
import { describe, it, expect } from 'vitest';
import { enhanceStoredHtml, ensureLinkTarget, linkifyChainIds, renderMarkdown, repairLooseBold, shiftContentHeadings } from './markdown';

// Helpers for negative assertions.
function assertInert(html: string, label: string): void {
  expect(html, `${label}: no <script`).not.toMatch(/<script/i);
  expect(html, `${label}: no onerror`).not.toMatch(/onerror\s*=/i);
  expect(html, `${label}: no onload`).not.toMatch(/onload\s*=/i);
  expect(html, `${label}: no onclick`).not.toMatch(/onclick\s*=/i);
  expect(html, `${label}: no on* events`).not.toMatch(/\bon\w+\s*=/i);
  expect(html, `${label}: no javascript:`).not.toMatch(/javascript:/i);
  expect(html, `${label}: no data: in href`).not.toMatch(/href\s*=\s*["']?\s*data:/i);
  expect(html, `${label}: no vbscript:`).not.toMatch(/vbscript:/i);
  expect(html, `${label}: no <iframe`).not.toMatch(/<iframe/i);
  expect(html, `${label}: no <img`).not.toMatch(/<img/i);
  expect(html, `${label}: no <style`).not.toMatch(/<style/i);
  expect(html, `${label}: no <svg`).not.toMatch(/<svg/i);
  expect(html, `${label}: no <object`).not.toMatch(/<object/i);
  expect(html, `${label}: no <embed`).not.toMatch(/<embed/i);
}

// Text parked inside a quoted attribute value is inert: it is a string, not
// markup. Blanking those values keeps the negative assertions focused on the
// markup structure, where a surviving handler would actually be live.
function stripAttrValues(html: string): string {
  return html.replace(/"[^"]*"/g, '""');
}

// A tag boundary is only trustworthy when every attribute quote is closed: an
// odd count means some '>' is being read as the end of the tag by one reader
// and as attribute text by another.
function expectBalancedQuotes(html: string, label: string): void {
  const quotes = (html.match(/"/g) ?? []).length;
  expect(quotes % 2, `${label}: unbalanced attribute quotes`).toBe(0);
}

describe('renderMarkdown - security (negative cases)', () => {
  it('strips raw <script> tags and their body text', () => {
    const out = renderMarkdown('<script>alert(1)</script>');
    assertInert(out, 'script tag');
    // Body text must also not appear (stripIgnoreTagBody removes it).
    expect(out).not.toContain('alert(1)');
  });

  it('strips markdown link with javascript: protocol', () => {
    const out = renderMarkdown('[x](javascript:alert(1))');
    assertInert(out, 'js: link md');
  });

  it('strips markdown link with JavaScript: (uppercase variant)', () => {
    const out = renderMarkdown('[x](JavaScript:alert(1))');
    assertInert(out, 'JS: uppercase link');
  });

  it('strips markdown link with java\\tscript: (tab-obfuscated)', () => {
    // Some renderers normalize whitespace; xss safeAttrValue strips it too.
    const out = renderMarkdown('[x](java\tscript:alert(1))');
    assertInert(out, 'java-tab-script link');
  });

  it('strips <img> with onerror handler', () => {
    const out = renderMarkdown('<img src=x onerror=alert(1)>');
    assertInert(out, 'img onerror');
  });

  it('strips markdown link with data: protocol', () => {
    const out = renderMarkdown('[x](data:text/html,<script>alert(1)</script>)');
    assertInert(out, 'data: link md');
  });

  it('strips raw <a href="data:..."> tag', () => {
    const out = renderMarkdown('<a href="data:text/html,<script>alert(1)</script>">click</a>');
    assertInert(out, 'raw data: link');
  });

  it('strips raw <iframe>', () => {
    const out = renderMarkdown('<iframe src="https://evil.example.com"></iframe>');
    assertInert(out, 'iframe');
    expect(out).not.toContain('<iframe');
  });

  it('strips raw <style> and its content', () => {
    const out = renderMarkdown('<style>body { background: red; }</style>');
    assertInert(out, 'style tag');
    expect(out).not.toContain('body {');
  });

  it('strips <svg onload=...> and body content', () => {
    const out = renderMarkdown('<svg onload=alert(1)><script>alert(2)</script></svg>');
    assertInert(out, 'svg onload');
  });

  it('strips <object data=...>', () => {
    const out = renderMarkdown('<object data="https://evil.example.com/flash.swf"></object>');
    assertInert(out, 'object');
  });

  it('strips <embed>', () => {
    const out = renderMarkdown('<embed src="https://evil.example.com/x.swf">');
    assertInert(out, 'embed');
  });

  it('strips <a href="vbscript:..."> ', () => {
    const out = renderMarkdown('<a href="vbscript:msgbox(1)">x</a>');
    assertInert(out, 'vbscript link');
  });

  it('strips onclick attribute from <div>', () => {
    const out = renderMarkdown('<div onclick="alert(1)">x</div>');
    assertInert(out, 'div onclick');
    // div is not whitelisted, so it gets stripped; text survives
    expect(out).toContain('x');
  });

  it('handles link text/url trying to smuggle script tags', () => {
    const out = renderMarkdown('["><script>alert(1)</script>](https://safe.example.com)');
    assertInert(out, 'smuggled script in link text');
  });

  // data:image/ bypass: safeAttrValue used to pass data:image/* through for img src,
  // but the same logic also applied to <a href>, creating a stored-XSS vector.
  it('neutralizes data:image/svg+xml link href (XSS bypass)', () => {
    const svg64 =
      'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxzY3JpcHQ+YWxlcnQoMSk8L3NjcmlwdD48L3N2Zz4=';
    const out = renderMarkdown(`[x](data:image/svg+xml;base64,${svg64})`);
    // The dangerous data: URI must not survive as a navigable href.
    expect(out, 'no data:image/svg in href').not.toMatch(/href\s*=\s*["']?\s*data:image\/svg/i);
    expect(out, 'no raw data:image/svg').not.toContain('data:image/svg');
    // The link text may still appear (element preserved but href neutralized).
    assertInert(out, 'data:image/svg+xml link');
  });

  it('neutralizes data:image/png link href', () => {
    const out = renderMarkdown('[x](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==)');
    expect(out, 'no data:image/png in href').not.toMatch(/href\s*=\s*["']?\s*data:image\/png/i);
    expect(out, 'no raw data:image/png').not.toContain('data:image/png');
    assertInert(out, 'data:image/png link');
  });

  it('neutralizes protocol-relative // link href', () => {
    const out = renderMarkdown('[x](//evil.example.com)');
    expect(out, 'no protocol-relative href').not.toMatch(/href\s*=\s*["']?\/\//i);
    assertInert(out, 'protocol-relative link');
  });

  it('allows a single-leading-slash internal relative path link href', () => {
    const out = renderMarkdown('[x](/relative/path)');
    // Single-leading-slash paths are internal navigation and are now allowed;
    // protocol-relative (//) paths are still blocked, see below.
    expect(out).toContain('href="/relative/path"');
    assertInert(out, 'relative path link');
  });
});

describe('renderMarkdown - href scheme normalization (control chars)', () => {
  it('accepts https link with leading spaces before the URL', () => {
    const out = renderMarkdown('[x](  https://example.com)');
    expect(out).toContain('href="https://example.com"');
  });

  it('accepts https link with leading tab before the URL', () => {
    const out = renderMarkdown('[x](\thttps://example.com)');
    expect(out).toContain('href="https://example.com"');
  });
});

describe('renderMarkdown - correctness (positive cases)', () => {
  // Every allowed tag and both allowed link schemes survive the sanitizer with
  // their content.
  it.each([
    ['**bold**', ['<strong>bold</strong>']],
    ['*italic*', ['<em>italic</em>']],
    ['~~strike~~', ['<del>strike</del>']],
    ['`code`', ['<code>code</code>']],
    ['```\nconst x = 1;\n```', ['<pre>', '<code>', 'const x = 1;']],
    ['# Heading One', ['<h1>', 'Heading One']],
    ['## Heading Two', ['<h2>', 'Heading Two']],
    ['> quoted text', ['<blockquote>', 'quoted text']],
    ['- alpha\n- beta', ['<ul>', '<li>', 'alpha', 'beta']],
    ['1. first\n2. second', ['<ol>', '<li>', 'first', 'second']],
    ['[visit](https://example.com)', ['href="https://example.com"', 'visit']],
    ['[visit](http://example.com)', ['href="http://example.com"', 'visit']],
  ])('renders %j', (input, parts) => {
    const out = renderMarkdown(input);
    for (const part of parts) expect(out).toContain(part);
  });

  it('forces rel="noopener noreferrer nofollow ugc" on safe https links', () => {
    const out = renderMarkdown('[text](https://example.com)');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
  });

  it('does NOT bake target= into stored HTML (new tab is a display concern)', () => {
    const out = renderMarkdown('[text](https://example.com)');
    expect(out).not.toMatch(/\btarget\s*=/i);
  });

  it('overrides any existing rel on raw <a> tags', () => {
    const out = renderMarkdown('<a href="https://safe.example.com" rel="evil-value">link</a>');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).not.toContain('evil-value');
  });

  it('preserves plain text without modification', () => {
    const out = renderMarkdown('Hello world');
    expect(out).toContain('Hello world');
  });

  it('renders GFM table with table/tr/td/th elements surviving sanitization', () => {
    const md = '| Col A | Col B |\n| ----- | ----- |\n| val 1 | val 2 |';
    const out = renderMarkdown(md);
    expect(out).toContain('<table>');
    expect(out).toContain('<tr>');
    expect(out).toContain('<td>');
    expect(out).toContain('val 1');
    expect(out).toContain('val 2');
  });

  it('keeps script tags stripped even when table markdown is present', () => {
    const md = '| A |\n| - |\n| <script>alert(1)</script> |';
    const out = renderMarkdown(md);
    expect(out).toContain('<table>');
    assertInert(out, 'table with embedded script');
    expect(out).not.toContain('alert(1)');
  });
});

describe('ensureLinkTarget', () => {
  it('adds target="_blank" to a link that lacks it', () => {
    const out = ensureLinkTarget('<a href="https://example.com" rel="noopener">x</a>');
    expect(out).toBe('<a href="https://example.com" rel="noopener" target="_blank">x</a>');
  });

  it('is idempotent and leaves an existing target untouched', () => {
    const html = '<a href="https://example.com" target="_blank">x</a>';
    expect(ensureLinkTarget(html)).toBe(html);
  });

  it('preserves rel and text on stored markdown output', () => {
    const out = ensureLinkTarget(renderMarkdown('[text](https://example.com)'));
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('text');
  });

  it('does not touch content without links', () => {
    expect(ensureLinkTarget('<p>Hello world</p>')).toBe('<p>Hello world</p>');
  });
});

// A '>' inside an <a> attribute value used to desync the tag-boundary regexes:
// the rel/target passes matched up to the first '>' instead of the end of the
// tag, so text that the sanitizer had safely parked inside an attribute value
// was promoted back into live markup. Verified in a browser: the promoted
// <img> became a real element and its onerror handler ran.
describe('">" inside an <a> attribute value (tag boundary)', () => {
  it('escapes < and > in a passed-through href so the tag cannot be split', () => {
    const out = renderMarkdown('<a href="/x<img src=1 onerror=alert(2)>">click</a>');
    assertInert(stripAttrValues(out), 'gt inside href');
    expectBalancedQuotes(out, 'gt inside href');
    // The <img> text stays parked in the href value, escaped, never markup.
    expect(out).toContain('&lt;img');
    expect(out).not.toContain('<img');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
  });

  it('does not promote attribute text into a live element when the > comes first', () => {
    const out = renderMarkdown('<a href="/x><img src=1 onerror=alert(3)>">click</a>');
    assertInert(stripAttrValues(out), 'gt before injected tag');
    expectBalancedQuotes(out, 'gt before injected tag');
    expect(out).not.toContain('<img');
    // The injected rel must sit inside the tag, not inside the href value.
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).not.toMatch(/href="[^"]* rel="/);
  });

  it('normalizes a single-quoted href the same way', () => {
    const out = renderMarkdown("<a href='/x><img src=1 onerror=alert(6)>'>c</a>");
    assertInert(stripAttrValues(out), 'single quoted href');
    expectBalancedQuotes(out, 'single quoted href');
    expect(out).not.toContain('<img');
  });

  it('does not double-encode an ampersand in an ordinary query string', () => {
    const out = renderMarkdown('[text](https://example.com/a?x=1&y=2)');
    // marked encodes the ampersand as an entity from 18.1 on, which is the same
    // href to a browser. What must never happen is encoding it twice.
    expect(out).toMatch(/href="https:\/\/example\.com\/a\?x=1(&|&amp;)y=2"/);
    expect(out).not.toContain('&amp;amp;');
  });

  it('keeps rel on an external link whose href contains a >', () => {
    const out = renderMarkdown('<a href="https://example.com/x>y">c</a>');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
    expect(out).toContain('&gt;y');
  });

  it('leaves a > that is already parked inside a stored href alone at display time', () => {
    // Shape the sanitizer stores when the source link already carried a rel:
    // quote balanced and inert, so ensureLinkTarget must not split it open.
    const stored = '<a rel="noopener noreferrer nofollow ugc" href="/y><img src=1 onerror=alert(5)>">c</a>';
    const out = ensureLinkTarget(stored);
    expect(out).toContain('href="/y><img src=1 onerror=alert(5)>"');
    expect(out).not.toMatch(/href="\/y" *target/);
  });

  it('adds target after the full attribute list when an href contains a >', () => {
    const out = ensureLinkTarget('<a href="/a>b">click</a>');
    expect(out).toBe('<a href="/a>b" target="_blank">click</a>');
  });
});

describe('mentions', () => {
  const hrefs = new Map([['alice-drep', { href: '/dreps/alice-drep/', label: 'Alice' }]]);

  it('renders a resolved mention as an internal profile link with the display name', () => {
    const html = renderMarkdown('hi @alice-drep!', { mentions: hrefs });
    expect(html).toContain('<a href="/dreps/alice-drep/"');
    expect(html).toContain('>@Alice</a>');
    expect(html).not.toContain('@alice-drep</a>');
  });

  it('HTML-escapes the display name (on-chain names are untrusted)', () => {
    const evil = new Map([['alice-drep', { href: '/dreps/alice-drep/', label: 'A<b>&"x"</b>' }]]);
    const html = renderMarkdown('hi @alice-drep', { mentions: evil });
    expect(html).toContain('>@A&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;</a>');
    expect(html).not.toContain('<b>');
  });

  it('leaves unresolved mentions, emails and code untouched', () => {
    expect(renderMarkdown('hi @nobody', { mentions: hrefs })).not.toContain('<a');
    // 'foo@alice-drep.com' is not a mention (the '@' is not at a segment start,
    // per the shared syntax contract), so it never resolves to a profile link.
    // GFM's own bare-email autolinking is a separate, pre-existing marked
    // feature: it still wraps this in an <a>, but the mailto: href is
    // neutralized to "" by the unrelated scheme allowlist below, so the point
    // under test here (no mention link) holds regardless.
    expect(renderMarkdown('foo@alice-drep.com', { mentions: hrefs })).not.toContain('href="/dreps/alice-drep/"');
    expect(renderMarkdown('`@alice-drep`', { mentions: hrefs })).not.toContain('<a');
  });

  it('does not linkify mentions without the opt-in map', () => {
    expect(renderMarkdown('hi @alice-drep')).not.toContain('<a');
  });

  it('linkifies a mention right after a bold span, matching extractMentionSlugs segment boundary', () => {
    // Consistency with extractMentionSlugs (src/lib/forum/mentions.ts): marked
    // splits inline content into a new text token after **foo**, so '@alice-drep'
    // starts its own segment there and matches the same as at document start.
    const html = renderMarkdown('**foo**@alice-drep', { mentions: hrefs });
    expect(html).toContain('<a href="/dreps/alice-drep/"');
    expect(html).toContain('>@Alice</a>');
  });

  it('does not linkify a mid-word "@" (GFM email autolink boundary bypass)', () => {
    // GFM's inline text tokenizer halts before '@' to attempt an email
    // autolink, so marked can invoke the mention tokenizer at a mid-word
    // position even though extractMentionSlugs never matches there (the '@'
    // is not preceded by start / whitespace / '(' / '>').
    expect(renderMarkdown('foo@alice-drep', { mentions: hrefs })).not.toContain('<a');
  });

  it('does not linkify a mention preceded by punctuation other than "(" or ">"', () => {
    expect(renderMarkdown('.@alice-drep', { mentions: hrefs })).not.toContain('<a');
  });
});

describe('linkifyChainIds', () => {
  const ID = 'gov_action1fdatlfcdnzzcw5x9pnt9r42v992nqw65zze57s8tyk0jll78eyusqccn9gc';
  const TXHASH = 'defbf15b06092718adf4befeab982e03d2966b9caeef93c19e470549ef75ea49';
  const DREP = 'drep1y2200we9c904un36tzaearntzzl63snffuul9qsk0te4utqfkke0w';
  const MAINNET_ADDR =
    'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x';
  const TESTNET_ADDR =
    'addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgs68faae';

  it('turns a bare gov action id into a linked chip with no copy button', () => {
    const out = linkifyChainIds(`<td>${ID}</td>`);
    expect(out).toContain('class="chainid"');
    expect(out).toContain(`href="/ga/${ID}/"`);
    // Middle-truncated display text, full value only in href/title.
    expect(out).toContain('>gov_action1fda...ccn9gc</a>');
    expect(out).not.toContain('copy-btn');
    expect(out).not.toContain('data-copy');
  });

  it('links the <64hex>#<index> gov form to /ga/ via its CIP-129 hex form', () => {
    const out = linkifyChainIds(`<p>see ${TXHASH}#0 for details</p>`);
    expect(out).toContain('class="chainid"');
    expect(out).toContain(`href="/ga/${TXHASH}00/"`);
    // Display keeps the readable #index form, only the href is hex.
    expect(out).toContain(`title="${TXHASH}#0"`);
    expect(out).not.toContain('copy-btn');
  });

  it('encodes a non-zero gov index as a CIP-129 hex byte (22 -> 16)', () => {
    const out = linkifyChainIds(`<p>${TXHASH}#22 here</p>`);
    expect(out).toContain(`href="/ga/${TXHASH}16/"`);
    expect(out).toContain(`title="${TXHASH}#22"`);
  });

  it('links a CIP-129 hex gov id (66 chars, one index byte) to /ga/', () => {
    const cip = `${TXHASH}00`; // 66 hex, index byte 00
    const out = linkifyChainIds(`<p>action ${cip} here</p>`);
    expect(out).toContain(`href="/ga/${cip}/"`);
  });

  it('leaves a bare 64-hex hash as plain text (not a gov id, too ambiguous)', () => {
    const out = linkifyChainIds(`<p>tx ${TXHASH} was submitted</p>`);
    expect(out).not.toContain('class="chainid"');
  });

  it('does not mistake a longer hex blob (128 chars) for a CIP-129 id', () => {
    const long = `${TXHASH}${TXHASH}`; // 128 hex
    const out = linkifyChainIds(`<p>${long}</p>`);
    expect(out).not.toContain('class="chainid"');
  });

  it('links a mainnet addr1 to the explorer.cardano.org switcher', () => {
    const out = linkifyChainIds(`<p>funds to ${MAINNET_ADDR} soon</p>`);
    expect(out).toContain(`href="https://explorer.cardano.org/address/${MAINNET_ADDR}"`);
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain('class="chainid"');
  });

  it('scopes a testnet addr_test1 to the preprod switcher path', () => {
    const out = linkifyChainIds(`<p>to ${TESTNET_ADDR} on testnet</p>`);
    expect(out).toContain(`href="https://explorer.cardano.org/preprod/address/${TESTNET_ADDR}"`);
  });

  it('links a drep id to its DRepTalk profile', () => {
    const out = linkifyChainIds(`<p>delegate to ${DREP} today</p>`);
    expect(out).toContain(`href="/dreps/${DREP}/"`);
    expect(out).toContain('rel="noopener"');
    expect(out).not.toContain('copy-btn');
  });

  it('leaves a stake1 address as plain text (no switcher deeplink type)', () => {
    const stake = 'stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw';
    const out = linkifyChainIds(`<p>rewards to ${stake}</p>`);
    expect(out).not.toContain('class="chainid"');
  });

  it('leaves an id inside a link href untouched (no corruption, no chip)', () => {
    const out = linkifyChainIds(`<a href="https://gov.tools/x/${ID}">see</a>`);
    expect(out).toBe(`<a href="https://gov.tools/x/${ID}">see</a>`);
    expect(out).not.toContain('class="chainid"');
  });

  it('leaves an id that is a link text untouched (never nests a link)', () => {
    const out = linkifyChainIds(`<a href="/t/x/">${ID}</a>`);
    expect(out).not.toContain('class="chainid"');
  });

  it('leaves ids inside <code> and <pre> untouched', () => {
    expect(linkifyChainIds(`<code>${ID}</code>`)).not.toContain('class="chainid"');
    expect(linkifyChainIds(`<pre>${ID}</pre>`)).not.toContain('class="chainid"');
  });

  it('does not treat <article> as an <a> boundary', () => {
    const out = linkifyChainIds(`<article>${ID}</article>`);
    expect(out).toContain('class="chainid"');
  });

  it('chips every id in a paragraph with multiple ids', () => {
    const out = linkifyChainIds(`<p>${ID} and ${ID}</p>`);
    expect(out.match(/class="chainid"/g)).toHaveLength(2);
  });

  it('is idempotent: a second pass does not double-linkify', () => {
    const once = linkifyChainIds(`<p>${ID} and ${MAINNET_ADDR}</p>`);
    const twice = linkifyChainIds(once);
    expect(twice).toEqual(once);
    expect(twice.match(/class="chainid"/g)).toHaveLength(2);
  });

  it('leaves content without an id unchanged', () => {
    expect(linkifyChainIds('<p>no ids here</p>')).toBe('<p>no ids here</p>');
  });
});

describe('enhanceStoredHtml', () => {
  const ID = 'gov_action1fdatlfcdnzzcw5x9pnt9r42v992nqw65zze57s8tyk0jll78eyusqccn9gc';

  it('chips gov action ids and opens links in a new tab', () => {
    const out = enhanceStoredHtml(`<td>${ID}</td>`);
    expect(out).toContain('class="chainid"');
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain('copy-btn');
  });

  it('links parameter names from rendered markdown and inline code, but not in code blocks or headings', () => {
    const out = enhanceStoredHtml(
      renderMarkdown('# minPoolCost\n\nLower minPoolCost, keep `minPoolCost` and costModelsV2.\n\n```\nminPoolCost\n```'),
    );
    expect(out.match(/href="\/protocol-parameters\/min-pool-cost\/"/g)).toHaveLength(2);
    expect(out).toContain('title="Minimum fixed cost of a stake pool" target="_blank">minPoolCost</a>');
    expect(out).toContain('target="_blank"><code>minPoolCost</code></a>');
    expect(out).toMatch(/<pre><code>minPoolCost\n<\/code><\/pre>/);
    expect(out).toContain('<h2>minPoolCost</h2>');
    expect(out).not.toContain('cost-models');
  });

  it('still adds target to ordinary markdown links', () => {
    const out = enhanceStoredHtml(renderMarkdown('[t](https://example.com)'));
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer nofollow ugc"');
  });
});

describe('internal hrefs', () => {
  it('keeps single-slash internal links and still strips protocol-relative ones', () => {
    expect(renderMarkdown('[t](/t/some-topic/)')).toContain('href="/t/some-topic/"');
    expect(renderMarkdown('[x](//evil.example)')).toContain('href=""');
    expect(renderMarkdown('[x](javascript:alert(1))')).toContain('href=""');
  });

  it('neutralizes a leading-backslash internal path (WHATWG URL treats /\\ as protocol-relative)', () => {
    // Browsers normalize backslash to slash when resolving a URL against an
    // http(s) page, so a raw <a href="/\evil.example"> (only reachable via
    // raw HTML input, markdown link syntax percent-encodes the backslash)
    // resolves to https://evil.example/, not a same-origin path. Any two
    // leading slash-or-backslash characters must be rejected, not just "//".
    const out = renderMarkdown('<a href="/\\evil.example">x</a>');
    expect(out).toContain('href=""');
  });
});

describe('shiftContentHeadings', () => {
  it('demotes every heading level by one and caps at h6', () => {
    const html = '<h1>a</h1><h2>b</h2><h3>c</h3><h4>d</h4><h5>e</h5><h6>f</h6>';
    expect(shiftContentHeadings(html)).toBe('<h2>a</h2><h3>b</h3><h4>c</h4><h5>d</h5><h6>e</h6><h6>f</h6>');
  });

  it('handles heading tags with attributes, as in rich diff output', () => {
    const html = '<h1 class="diff-block-add">a</h1><h4 class="diff-block-del">b</h4>';
    expect(shiftContentHeadings(html)).toBe('<h2 class="diff-block-add">a</h2><h5 class="diff-block-del">b</h5>');
    const diff = richDiff('<h1>Old</h1><p>x</p>', '<h1>New</h1><p>x</p>');
    expect(shiftContentHeadings(diff.html)).not.toMatch(/<h1[\s>]/);
    expect(shiftContentHeadings(diff.html)).toMatch(/<h2[\s>]/);
  });

  it('does not touch heading-like text inside quoted attribute values', () => {
    const a = '<a href="/x<h1 >">t</a>';
    const b = "<a href='/x<h1 >' title=\"<h2>\">t</a>";
    expect(shiftContentHeadings(a)).toBe(a);
    expect(shiftContentHeadings(b)).toBe(b);
  });

  it('shifts uppercase tags', () => {
    expect(shiftContentHeadings('<H1>a</H1>')).toBe('<H2>a</H2>');
  });

  it('leaves fenced code containing heading text unchanged', () => {
    const out = enhanceStoredHtml(renderMarkdown('```\n# not a heading\n<h1>x</h1>\n```'));
    expect(out).toContain('# not a heading');
    expect(out).toContain('&lt;h1&gt;x&lt;/h1&gt;');
    expect(out).not.toMatch(/<h[1-6][\s>]/);
  });

  it('leaves escaped literal heading text and other tags alone', () => {
    expect(shiftContentHeadings('<p>&lt;h1&gt; <hr></p>')).toBe('<p>&lt;h1&gt; <hr></p>');
  });

  it('enhanceStoredHtml turns a markdown "# Title" into an h2 and emits no h1', () => {
    const out = enhanceStoredHtml(renderMarkdown('# Title\n\n## Sub\n\n#### Deep'));
    expect(out).toContain('<h2>Title</h2>');
    expect(out).toContain('<h3>Sub</h3>');
    expect(out).toContain('<h5>Deep</h5>');
    expect(out).not.toMatch(/<h1[\s>]/);
  });
});

describe('repairLooseBold', () => {
  const fix = (md: string) => repairLooseBold(renderMarkdown(md));

  it('bolds a pair with a space just after the opening marker', () => {
    const out = fix('it glosses over a far more** critical issue: stewardship.**');
    expect(out).toContain('far more <strong>critical issue: stewardship.</strong>');
    expect(out).not.toContain('**');
  });

  it('bolds a pair with a space just before the closing marker', () => {
    const out = fix('**Electing members risks eroding legitimacy. **Technical acumen');
    expect(out).toContain('<strong>Electing members risks eroding legitimacy.</strong> Technical');
  });

  it('bolds a pair with spaces inside both markers', () => {
    const out = fix('I support the** Update Constitutional Committee 2026 **proposal.');
    expect(out).toContain('the <strong>Update Constitutional Committee 2026</strong> proposal.');
  });

  it('repairs several pairs in one paragraph', () => {
    const out = fix('one** two** three and four** five**.');
    expect(out).toContain('one <strong>two</strong> three and four <strong>five</strong>.');
  });

  it('leaves free-standing markers and escaped tight pairs alone', () => {
    expect(fix('2 ** 3 ** 4')).toContain('2 ** 3 ** 4');
    expect(fix(String.raw`\*\*literal\*\*`)).toContain('**literal**');
  });

  it('bolds a tight pair whose edge punctuation broke the flanking rule', () => {
    expect(fix('提案は**「有償オープンソースモデル」**を導入')).toContain('<strong>「有償オープンソースモデル」</strong>を');
    expect(fix('には**反対票（No）**を投じました')).toContain('<strong>反対票（No）</strong>を');
  });

  it('never touches code', () => {
    expect(fix('`a** b**`')).toContain('<code>a** b**</code>');
    expect(fix('```\na** b**\n```')).toContain('a** b**');
  });

  it('keeps well-formed bold as it was', () => {
    const html = renderMarkdown('plain **bold** text');
    expect(repairLooseBold(html)).toBe(html);
  });

  it('runs at write time too, so previews and new rows are already repaired', () => {
    expect(renderMarkdown('a** b**')).toContain('a <strong>b</strong>');
  });

  it('runs as part of enhanceStoredHtml', () => {
    expect(enhanceStoredHtml(renderMarkdown('a** b**'))).toContain('a <strong>b</strong>');
  });
});
