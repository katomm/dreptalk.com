import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import {
  buildAddendumDocument,
  canonicalizeCip100Body,
  CIP185_COMMON_CONTEXT,
  cipDocumentLoader,
  detectUnmappedBodyFields,
} from './canonical.js';

const DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE_JSON = readFileSync(join(DIR, '__fixtures__/update.jsonld'), 'utf8');
const FIXTURE_NQ = readFileSync(join(DIR, '__fixtures__/update.body.nq'), 'utf8');

describe('CIP-0185 canonicalization and official vector', () => {
  it('matches official CIP-0185 update.jsonld dataHash, update.body.nq, and bodyHash verbatim', async () => {
    const rawHash = bytesToHex(blake2b256(new TextEncoder().encode(FIXTURE_JSON)));
    expect(rawHash).toBe('d48431b0d0d50febbd099b19e125bcb74fa11bbb058a01a0eeb0532766d8cbe9');

    const doc = JSON.parse(FIXTURE_JSON) as Record<string, unknown>;
    const { canonicalNQuads, bodyHashHex } = await canonicalizeCip100Body(doc);
    expect(canonicalNQuads).toBe(FIXTURE_NQ);
    expect(bodyHashHex).toBe('632bc7dce83652ea9f21bbfe8e819405e31de1af6bde583ba2e3c7e197298c49');
  });

  it('flags array @context and unmapped CIP-0185 body fields (Negative Case #9) without throwing', async () => {
    const badDoc: Record<string, unknown> = {
      '@context': [
        'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0185/cip-0185.common.jsonld',
        'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/cip-0100.common.jsonld',
      ],
      '@type': 'GovernanceActionUpdate',
      body: {
        governanceActionId: 'gov_action1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpzklpgn',
        updateType: 'Clarification',
        sequenceNumber: 1,
        updateContext: 'Dropped field under last-wins CIP-0100 body.',
        comment: 'Only comment survives',
      },
    };

    const canon = await canonicalizeCip100Body(badDoc, { safe: false });
    expect(canon.bodyHashHex).toMatch(/^[0-9a-f]{64}$/);

    const diag = await detectUnmappedBodyFields(badDoc);
    expect(diag.contextIsArray).toBe(true);
    expect(diag.unmappedFields).toEqual(
      expect.arrayContaining([
        'governanceActionId',
        'sequenceNumber',
        'updateContext',
        'updateType',
      ]),
    );
  });

  it('refuses unbundled remote contexts in cipDocumentLoader', async () => {
    await expect(cipDocumentLoader('https://evil.example/context.jsonld')).rejects.toThrow(
      /refusing to fetch unbundled/i,
    );
    const ok = await cipDocumentLoader(
      'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0185/cip-0185.common.jsonld',
    );
    expect(ok.document).toBeTruthy();
  });

  it('builds deterministic CIP-0185 documents that pass strict safe-mode canonicalization', async () => {
    const built = buildAddendumDocument({
      body: {
        governanceActionId: 'gov_action1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpzklpgn',
        updateType: 'Narrowing',
        sequenceNumber: 2,
        supersedes: 1,
        updateContext: 'Narrowing treasury budget to phase 1 only.',
        bindingStatements: [
          {
            field: 'budget',
            originalText: '100,000 ada',
            revisedText: '50,000 ada',
            rationale: 'Milestone phasing',
          },
        ],
        references: [
          { '@type': 'Other', label: 'Budget sheet', uri: 'https://example.org/budget' },
        ],
        comment: 'Narrowed allocation.',
      },
      authors: [
        {
          name: 'Author 1',
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: 'aa'.repeat(32),
            signature: 'bb'.repeat(64),
          },
        },
      ],
    });

    expect(bytesToHex(blake2b256(new TextEncoder().encode(built.docJson)))).toBe(built.dataHash);
    const parsed = JSON.parse(built.docJson) as Record<string, unknown>;
    const strictCanon = await canonicalizeCip100Body(parsed, { safe: true });
    expect(strictCanon.bodyHashHex).toMatch(/^[0-9a-f]{64}$/);
    const diag = await detectUnmappedBodyFields({
      '@context': CIP185_COMMON_CONTEXT,
      body: parsed.body,
    });
    expect(diag).toEqual({ contextIsArray: false, unmappedFields: [] });
  });
});
