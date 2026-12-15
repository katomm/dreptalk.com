import { describe, expect, it } from 'vitest';
import { groupDescriptionHtml, groupDescriptionText } from './descriptionMarkdown.js';

describe('group description markdown', () => {
  const md = 'NCL math:\n\n- **Income** net: 276M\n- 5% of 1.44B: 72M\n\nSee [the charter](https://example.org/c)';

  it('renders emphasis, lists and links', () => {
    const html = groupDescriptionHtml(md);
    expect(html).toContain('<strong>Income</strong>');
    expect(html).toContain('<li>');
    expect(html).toMatch(/<a href="https:\/\/example\.org\/c"[^>]*target="_blank"/);
  });

  it('keeps single line breaks', () => {
    expect(groupDescriptionHtml('a\nb')).toContain('<br');
  });

  it('strips scripts', () => {
    expect(groupDescriptionHtml('<script>alert(1)</script>hi')).not.toContain('<script');
  });

  it('gives plain text without markers', () => {
    expect(groupDescriptionText(md)).toBe('NCL math: Income net: 276M 5% of 1.44B: 72M See the charter');
  });
});
