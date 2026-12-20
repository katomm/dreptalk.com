import { describe, expect, it } from 'vitest';
import { ARCHIVE } from './archive.js';
import { linkifyParameters, PARAM_PLAIN_NAMES } from './mentions.js';

const chip = (slug: string, title: string, name: string) =>
  `<a class="chainid" data-param="${slug}" href="/protocol-parameters/${slug}/" rel="noopener" title="${title}"><code>${name}</code></a>`;

describe('linkifyParameters', () => {
  it('links a ledger key in a paragraph to its archive page', () => {
    expect(linkifyParameters('<p>Raise minPoolCost now.</p>')).toBe(
      `<p>Raise ${chip('min-pool-cost', 'Minimum fixed cost of a stake pool', 'minPoolCost')} now.</p>`,
    );
  });

  it('links several names in one paragraph', () => {
    const out = linkifyParameters('<p>txFeePerByte and txFeeFixed, then txFeePerByte again.</p>');
    expect(out.match(/<a /g)).toHaveLength(3);
    expect(out).toContain(chip('tx-fee-fixed', 'Fixed fee of every transaction', 'txFeeFixed'));
  });

  it('resolves an old payload name and keeps the written name as the text', () => {
    expect(linkifyParameters('<p>coinsPerUTxOByte went up</p>')).toBe(
      `<p>${chip('utxo-cost-per-byte', 'Minimum ada per byte of an output', 'coinsPerUTxOByte')} went up</p>`,
    );
    expect(linkifyParameters('<p>minFeeA</p>')).toContain('href="/protocol-parameters/tx-fee-per-byte/"');
  });

  it('matches whole words only, case-sensitive', () => {
    for (const text of ['costModelsV2', 'xcostModels', 'costModels_old', 'CostModels', 'minpoolcost', 'mincostModels2']) {
      expect(linkifyParameters(`<p>${text}</p>`), text).toBe(`<p>${text}</p>`);
    }
    expect(linkifyParameters('<p>(costModels).</p>')).toContain('<code>costModels</code></a>).');
  });

  it('links a bare name and an inline code name to the same markup', () => {
    expect(linkifyParameters('<p>Set <code>minPoolCost</code> to 0.</p>')).toBe(
      `<p>Set ${chip('min-pool-cost', 'Minimum fixed cost of a stake pool', 'minPoolCost')} to 0.</p>`,
    );
    expect(linkifyParameters('<p><code>minFeeA</code></p>')).toContain('href="/protocol-parameters/tx-fee-per-byte/"');
    expect(linkifyParameters('<p>Set minPoolCost to 0.</p>')).toBe(linkifyParameters('<p>Set <code>minPoolCost</code> to 0.</p>'));
  });

  it('leaves names inside code, pre, links and headings untouched', () => {
    for (const html of [
      '<p><code>minPoolCost = 0</code></p>',
      '<p><code>minPoolMargin</code></p>',
      '<pre><code>minPoolCost</code></pre>',
      '<p><a href="https://x.org/"><code>minPoolCost</code></a></p>',
      '<h2><code>minPoolCost</code></h2>',
      '<pre><code>{"minPoolCost": 1}</code></pre>',
      '<p><a href="https://x.org/">the minPoolCost thread</a></p>',
      '<h1>minPoolCost</h1>',
      '<h3>About <em>minPoolCost</em></h3>',
      '<h6>minPoolCost</h6>',
    ]) {
      expect(linkifyParameters(html), html).toBe(html);
    }
    expect(linkifyParameters('<h2>x</h2><p>minPoolCost</p>')).toContain('<code>minPoolCost</code></a>');
  });

  it('never touches attributes', () => {
    const html = '<p><a href="https://x.org/minPoolCost" title="minPoolCost">x</a> <span title="maxTxSize">y</span></p>';
    expect(linkifyParameters(html)).toBe(html);
  });

  it('leaves escaped markup inert and the output safe', () => {
    const html = '<p>&lt;script&gt;minPoolCost&lt;/script&gt; &quot;maxTxSize&quot;</p>';
    const out = linkifyParameters(html);
    expect(out).not.toMatch(/<script/i);
    expect(out).toContain('&lt;script&gt;<a class="chainid" data-param="min-pool-cost"');
    expect(out).toContain('&quot;<a class="chainid" data-param="max-tx-size" href="/protocol-parameters/max-tx-size/"');
  });

  it('is idempotent', () => {
    const once = linkifyParameters('<p>maxTxSize and <code>minPoolCost</code></p>');
    expect(linkifyParameters(once)).toBe(once);
  });

  it('has a plain name for every archive entry', () => {
    expect(Object.keys(PARAM_PLAIN_NAMES).sort()).toEqual(ARCHIVE.map((e) => e.slug).sort());
  });
});
