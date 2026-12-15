// Interop test: CIP-108 URDNA2015 canonical body hashing against the official vector.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  canonicalBodyHashFor,
  canonicalizeCip100Body,
  CIP108_CONTEXT,
  createCipDocumentLoader,
  detectUnmappedBodyFields,
} from './cip108Canonical.js';

const vector = JSON.parse(
  readFileSync(fileURLToPath(new URL('./__fixtures__/cip108-no-confidence.jsonld', import.meta.url)), 'utf8'),
);

describe('canonicalBodyHashFor', () => {
  it('matches the official CIP-108 no-confidence vector', async () => {
    const hash = await canonicalBodyHashFor(vector.body);
    expect(hash).toBe('4a7ecc544559df67ece3f7f90f76c4e3e7e329a274c79a06dcfbf28351db600e');
  });

  it('uses a context identical to the official example', () => {
    // Guards against drift: our inlined constant must equal the vector's @context.
    expect(CIP108_CONTEXT).toEqual(vector['@context']);
  });

  it('is deterministic and title-sensitive', async () => {
    const body = { title: 'T', abstract: 'A', motivation: 'M', rationale: 'R' };
    expect(await canonicalBodyHashFor(body)).toBe(await canonicalBodyHashFor({ ...body }));
    expect(await canonicalBodyHashFor(body)).not.toBe(await canonicalBodyHashFor({ ...body, title: 'T2' }));
  });

  it('canonicalizes arbitrary CIP-0100 contexts offline and supports extraContexts', async () => {
    const loader = createCipDocumentLoader(
      new Map([['https://example.org/ext.jsonld', { '@context': { CIP100: CIP108_CONTEXT.CIP100, body: 'CIP100:body' } }]]),
    );
    await expect(loader('https://untrusted.example/ctx.jsonld')).rejects.toThrow(/refusing to fetch/i);
    const bundled = await loader('https://github.com/cardano-foundation/CIPs/blob/master/CIP-0108/cip-0108.common.jsonld');
    expect(bundled.document).toBeTruthy();
    const { bodyHashHex } = await canonicalizeCip100Body({ '@context': CIP108_CONTEXT, body: vector.body }, { safe: true });
    expect(bodyHashHex).toBe('4a7ecc544559df67ece3f7f90f76c4e3e7e329a274c79a06dcfbf28351db600e');
    const unmapped = await detectUnmappedBodyFields({ '@context': CIP108_CONTEXT, body: { ...vector.body, extraProp: 'x' } });
    expect(unmapped).toEqual({ contextIsArray: false, unmappedFields: ['extraProp'] });
  });
});
