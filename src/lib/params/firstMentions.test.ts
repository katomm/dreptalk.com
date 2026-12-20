import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { linkifyParameters } from './mentions.js';
import { unlinkRepeatParameters } from './firstMentions.js';

function page(html: string): Document {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document as unknown as Document;
}

const links = (doc: Document) => [...doc.querySelectorAll<HTMLAnchorElement>('a[data-param]')].map((a) => a.textContent);

describe('unlinkRepeatParameters', () => {
  it('keeps only the first link per parameter across the whole page', () => {
    const doc = page(
      linkifyParameters('<p>minPoolCost and minPoolCost, then maxTxSize.</p>') +
        '<section>' +
        linkifyParameters('<p>Again minPoolCost and maxTxSize.</p>') +
        '</section>',
    );
    unlinkRepeatParameters(doc);
    expect(links(doc)).toEqual(['minPoolCost', 'maxTxSize']);
    expect(doc.body.textContent).toBe('minPoolCost and minPoolCost, then maxTxSize.Again minPoolCost and maxTxSize.');
    // Unlinked repeats stay inline code.
    expect(doc.querySelectorAll('code')).toHaveLength(5);
  });

  it('treats an old payload name and its ledger key as one parameter', () => {
    const doc = page(linkifyParameters('<p>coinsPerUTxOByte, later utxoCostPerByte.</p>'));
    unlinkRepeatParameters(doc);
    expect(links(doc)).toEqual(['coinsPerUTxOByte']);
  });

  it('counts collapsed and hidden content in document order', () => {
    const doc = page(`<div hidden>${linkifyParameters('<p>minPoolCost</p>')}</div><p>${linkifyParameters('minPoolCost')}</p>`);
    unlinkRepeatParameters(doc);
    const first = doc.querySelector('div[hidden] a[data-param]');
    expect(first?.textContent).toBe('minPoolCost');
    expect(links(doc)).toHaveLength(1);
  });

  it('leaves other links alone', () => {
    const doc = page('<p><a href="/x/">minPoolCost</a> <a href="/y/">minPoolCost</a></p>');
    unlinkRepeatParameters(doc);
    expect(doc.querySelectorAll('a')).toHaveLength(2);
  });
});
