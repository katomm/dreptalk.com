import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { GLOSSARY_PHRASES, remarkGlossaryLinks } from './glossaryLinks.js';

async function render(md: string, path = '/repo/src/content/review/epochs-600-602.md'): Promise<string> {
  const file = await unified().use(remarkParse).use(remarkGfm).use(remarkGlossaryLinks).use(remarkRehype).use(rehypeStringify).process({ value: md, path });
  return String(file);
}

describe('remarkGlossaryLinks', () => {
  it('links the first mention of a term and leaves later ones as text', async () => {
    const html = await render('The info action passed. Later the info action closed.');
    expect(html).toBe('<p>The <a href="/glossary/info-action/" class="glossary-link">info action</a> passed. Later the info action closed.</p>');
  });

  it('treats singular and plural as one term', async () => {
    const html = await render('One info action.\n\nTwo info actions.');
    expect(html.match(/glossary-link/g)).toHaveLength(1);
  });

  it('leaves basic terms unlinked, since DReps read the review', async () => {
    const html = await render('DReps, SPOs, voting power, treasury withdrawals and the constitutional committee.');
    expect(html).not.toContain('glossary-link');
  });

  it('matches phrases in any case and on word boundaries', async () => {
    const html = await render('A Hard Fork, then a New Constitution, but no hardforking.');
    expect(html).toContain('<a href="/glossary/hard-fork-initiation/" class="glossary-link">Hard Fork</a>');
    expect(html).toContain('<a href="/glossary/new-constitution/" class="glossary-link">New Constitution</a>');
    expect(html.match(/glossary-link/g)).toHaveLength(2);
  });

  it('leaves headings, existing links and code alone', async () => {
    const html = await render('## The hard fork\n\n[A hard fork](/x/) and `hard fork` code.\n\nNow a hard fork.');
    expect(html).toContain('<h2>The hard fork</h2>');
    expect(html).toContain('<a href="/x/">A hard fork</a>');
    expect(html).toContain('<code>hard fork</code>');
    expect(html).toContain('Now a <a href="/glossary/hard-fork-initiation/" class="glossary-link">hard fork</a>.');
  });

  it('links inside emphasis and table cells', async () => {
    const html = await render('**The hard fork** passed.\n\n| a |\n|---|\n| info action |');
    expect(html).toContain('<strong>The <a href="/glossary/hard-fork-initiation/" class="glossary-link">hard fork</a></strong>');
    expect(html).toContain('<a href="/glossary/info-action/" class="glossary-link">info action</a>');
  });

  it('leaves the bare delegation option "no confidence" unlinked', async () => {
    const html = await render('Stake in no confidence stayed flat. The always no confidence option grew.');
    expect(html).toContain('Stake in no confidence stayed flat.');
    expect(html).toContain('<a href="/glossary/motion-of-no-confidence/" class="glossary-link">always no confidence</a>');
  });

  it('only touches review editions', async () => {
    const html = await render('A hard fork.', '/repo/src/content/guides/delegate.md');
    expect(html).toBe('<p>A hard fork.</p>');
  });

  it('points every phrase at an existing glossary entry', () => {
    for (const slug of Object.keys(GLOSSARY_PHRASES)) {
      expect(existsSync(`src/content/glossary/${slug}.md`), slug).toBe(true);
    }
  });
});
