// Guides can embed a live example of a real component with a marker line in
// their markdown: <div data-demo="badge-tiers"></div>. The guide route splits
// the rendered HTML at these markers and renders the matching demo component
// in between, so the example follows the real UI instead of a screenshot.
// This module stays free of .astro imports so plain unit tests can load it.

/** Every demo a guide may reference. Each id has a component in src/components/help-demos/. */
export const DEMO_IDS = ['status-lifecycle', 'badge-tiers', 'report-card', 'id-chip', 'param-chip', 'multisig-steps'] as const;
export type DemoId = (typeof DEMO_IDS)[number];

export type GuideSegment = { kind: 'html'; html: string } | { kind: 'demo'; id: string };

// The exact form the markdown renderer passes through for a raw HTML block.
const MARKER = /<div data-demo="([a-z0-9-]+)"><\/div>/g;

export function isDemoId(id: string): id is DemoId {
  return (DEMO_IDS as readonly string[]).includes(id);
}

/** Splits rendered guide HTML into prose segments and demo slots, in order. */
export function splitAtDemos(html: string): GuideSegment[] {
  const out: GuideSegment[] = [];
  let last = 0;
  for (const m of html.matchAll(MARKER)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: 'html', html: html.slice(last, at) });
    out.push({ kind: 'demo', id: m[1] });
    last = at + m[0].length;
  }
  if (last < html.length) out.push({ kind: 'html', html: html.slice(last) });
  return out;
}

/** Demo ids referenced by a guide's markdown source. */
export function demoIdsInMarkdown(md: string): string[] {
  return [...md.matchAll(MARKER)].map((m) => m[1]);
}
