import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_IDS, demoIdsInMarkdown, isDemoId, splitAtDemos } from './demos.js';
import { splitAtRelated } from './related.js';

describe('splitAtDemos', () => {
  it('keeps a guide without markers as one segment', () => {
    expect(splitAtDemos('<p>Intro</p>')).toEqual([{ kind: 'html', html: '<p>Intro</p>' }]);
  });

  it('splits around one marker', () => {
    expect(splitAtDemos('<p>A</p>\n<div data-demo="badge-tiers"></div>\n<p>B</p>')).toEqual([
      { kind: 'html', html: '<p>A</p>\n' },
      { kind: 'demo', id: 'badge-tiers' },
      { kind: 'html', html: '\n<p>B</p>' },
    ]);
  });

  it('handles two markers in a row and a marker at the very start', () => {
    expect(splitAtDemos('<div data-demo="a"></div><div data-demo="b"></div>')).toEqual([
      { kind: 'demo', id: 'a' },
      { kind: 'demo', id: 'b' },
    ]);
  });

  it('leaves a marker right before Related in the body', () => {
    const { body, related } = splitAtRelated('<p>A</p><div data-demo="x"></div><h2 id="related">Related</h2><ul></ul>');
    expect(related).toBe('<h2 id="related">Related</h2><ul></ul>');
    expect(splitAtDemos(body).at(-1)).toEqual({ kind: 'demo', id: 'x' });
  });
});

describe('guide demo markers', () => {
  const dir = join(process.cwd(), 'src/content/guides');
  const used = readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .flatMap((f) => demoIdsInMarkdown(readFileSync(join(dir, f), 'utf8')));

  it('only references known demos', () => {
    expect(used.filter((id) => !isDemoId(id))).toEqual([]);
  });

  it('uses every demo somewhere', () => {
    expect(DEMO_IDS.filter((id) => !used.includes(id))).toEqual([]);
  });
});
