// Each protocol parameter links only at its first mention on a page, the way
// glossary terms do. The server pass (linkifyParameters) links every mention
// in every fragment it sees, so no-JS readers and crawlers still get the links.
// This client pass then unwraps every repeat after the first, in document
// order, which includes collapsed rationales and other hidden content.

/** Replaces every parameter link after the first one per slug with its text. */
export function unlinkRepeatParameters(root: ParentNode): void {
  const seen = new Set<string>();
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a[data-param]')) {
    const slug = link.dataset.param ?? '';
    if (!seen.has(slug)) {
      seen.add(slug);
      continue;
    }
    link.replaceWith(...link.childNodes);
  }
}
