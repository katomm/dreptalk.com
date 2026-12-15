import { describe, expect, it } from 'vitest';
import { CIP185_ANCHOR_TYPE } from './constants.js';
import { chunkUriForMetadata, parseUpdateAnchorMetadata } from './anchor.js';

const TX_HASH = '12'.repeat(32);
const DATA_HASH = '34'.repeat(32);
const ENCODER = new TextEncoder();

describe('chunkUriForMetadata', () => {
  it('keeps short URIs in one chunk and splits long URIs into <=64-byte chunks', () => {
    expect(chunkUriForMetadata('ipfs://bafybeigdyrzt5')).toEqual(['ipfs://bafybeigdyrzt5']);

    const longUri = `https://example.org/${'a'.repeat(150)}`;
    const chunks = chunkUriForMetadata(longUri);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join('')).toBe(longUri);
    for (const c of chunks) {
      expect(ENCODER.encode(c).length).toBeLessThanOrEqual(64);
    }
  });

  it('never splits multi-byte UTF-8 characters across chunk boundaries', () => {
    // Each emoji/CJK char is 3-4 UTF-8 bytes; construct a URI right across 64 bytes.
    const multiByte = `https://example.org/${'🚀'.repeat(25)}`;
    const chunks = chunkUriForMetadata(multiByte);
    expect(chunks.join('')).toBe(multiByte);
    for (const c of chunks) {
      expect(ENCODER.encode(c).length).toBeLessThanOrEqual(64);
      expect(c).not.toContain('\ufffd');
    }
  });

  it('throws on empty URIs', () => {
    expect(() => chunkUriForMetadata('')).toThrow();
  });
});

describe('parseUpdateAnchorMetadata', () => {
  it('parses valid multi-chunk GovernanceActionUpdateAnchor metadata and normalizes hex', () => {
    const parsed = parseUpdateAnchorMetadata({
      '@type': CIP185_ANCHOR_TYPE,
      txHash: TX_HASH.toUpperCase(),
      index: 2,
      dataHash: DATA_HASH.toUpperCase(),
      uri: ['https://example.org/', 'updates/action.jsonld'],
    });
    expect(parsed).toEqual({
      txHash: TX_HASH,
      index: 2,
      gaId: `${TX_HASH}#2`,
      dataHash: DATA_HASH,
      uri: 'https://example.org/updates/action.jsonld',
    });
  });

  it('rejects non-CIP185 1694 objects and malformed anchor fields', () => {
    expect(parseUpdateAnchorMetadata(null)).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': 'SomethingElse',
        txHash: TX_HASH,
        index: 0,
        dataHash: DATA_HASH,
        uri: ['a'],
      }),
    ).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': CIP185_ANCHOR_TYPE,
        txHash: 'short',
        index: 0,
        dataHash: DATA_HASH,
        uri: ['https://a'],
      }),
    ).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': CIP185_ANCHOR_TYPE,
        txHash: TX_HASH,
        index: -1,
        dataHash: DATA_HASH,
        uri: ['https://a'],
      }),
    ).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': CIP185_ANCHOR_TYPE,
        txHash: TX_HASH,
        index: 0,
        dataHash: 'bad',
        uri: ['https://a'],
      }),
    ).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': CIP185_ANCHOR_TYPE,
        txHash: TX_HASH,
        index: 0,
        dataHash: DATA_HASH,
        uri: [],
      }),
    ).toBeNull();
    expect(
      parseUpdateAnchorMetadata({
        '@type': CIP185_ANCHOR_TYPE,
        txHash: TX_HASH,
        index: 0,
        dataHash: DATA_HASH,
        uri: [123],
      }),
    ).toBeNull();
  });
});
