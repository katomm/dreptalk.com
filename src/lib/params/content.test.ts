import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { ARCHIVE } from './archive.js';
import { parameterFrontmatterSchema } from './contentSchema.js';
import { PARAM_PLAIN_NAMES } from './mentions.js';

const CONTENT = path.join(import.meta.dirname, '../../content');
const ids = (dir: string) =>
  new Set(readdirSync(path.join(CONTENT, dir)).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')));

const files = readdirSync(path.join(CONTENT, 'parameters'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => {
    const raw = readFileSync(path.join(CONTENT, 'parameters', f), 'utf8');
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
    if (!m) throw new Error(`${f}: no frontmatter`);
    return { slug: f.replace(/\.md$/, ''), raw, frontmatter: parameterFrontmatterSchema.parse(parseYaml(m[1])), body: m[2] };
  });
const bySlug = new Map(files.map((f) => [f.slug, f]));

describe('parameter explanations', () => {
  it('has one file per archive entry and no file without one', () => {
    expect([...bySlug.keys()].sort()).toEqual(ARCHIVE.map((e) => e.slug).sort());
  });

  it('joins each file to its entry by ledger key', () => {
    for (const e of ARCHIVE) expect(bySlug.get(e.slug)?.frontmatter.ledgerKey, e.slug).toBe(e.ledgerKey);
  });

  it('keeps the plain names of the post mentions in step with the frontmatter', () => {
    for (const f of files) expect(PARAM_PLAIN_NAMES[f.slug], f.slug).toBe(f.frontmatter.plainName);
  });

  it('keeps every meta description at most 160 characters', () => {
    for (const f of files) expect(f.frontmatter.description.length, f.slug).toBeLessThanOrEqual(160);
  });

  it('follows the writing rules', () => {
    for (const f of files) {
      expect(f.raw, f.slug).not.toMatch(/—|–|―|&mdash;|&ndash;|;|\bADA\b/);
      expect(f.raw, f.slug).not.toMatch(/[“”„‘’→←]/);
      expect(f.body.trim().length, f.slug).toBeGreaterThan(0);
    }
  });

  it('explains the parameter and its limits, the page carries the history', () => {
    for (const f of files) {
      const headings = f.body.match(/^## .+$/gm) ?? [];
      expect(headings, f.slug).toEqual(['## What it does', '## The limits in plain words']);
      expect(f.body, f.slug).not.toMatch(/has (not|never) changed|on mainnet/i);
    }
  });

  it('links only glossary terms and guides that exist', () => {
    const glossary = ids('glossary');
    const guides = ids('guides');
    for (const f of files) {
      for (const g of f.frontmatter.related.glossary) expect(glossary.has(g), `${f.slug}: glossary ${g}`).toBe(true);
      for (const g of f.frontmatter.related.guides) expect(guides.has(g), `${f.slug}: guide ${g}`).toBe(true);
    }
  });
});
