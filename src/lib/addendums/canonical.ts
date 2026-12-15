import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import {
  canonicalizeCip100Body as sharedCanonicalizeCip100Body,
  cipContextUrls,
  createCipDocumentLoader,
  detectUnmappedBodyFields as sharedDetectUnmappedBodyFields,
} from '../governance/cip108Canonical.js';
import { CIP185_DOC_TYPE } from './constants.js';
import type { AddendumBindingStatement, AddendumReference } from './types.js';

const TEXT_ENCODER = new TextEncoder();

/**
 * Verbatim `@context` from `CIP-0185/cip-0185.common.jsonld`.
 * Complete for GovernanceActionUpdate: already maps every CIP-0100 term this
 * document type uses (`hashAlgorithm`, `authors`, `comment`, `externalUpdates`).
 */
export const CIP185_COMMON_CONTEXT = {
  CIP100: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#',
  CIP108: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0108/README.md#',
  CIP185: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0185/README.md#',
  GovernanceActionUpdate: 'CIP185:GovernanceActionUpdate',
  hashAlgorithm: 'CIP100:hashAlgorithm',
  body: {
    '@id': 'CIP185:body',
    '@context': {
      governanceActionId: {
        '@id': 'CIP185:governanceActionId',
        '@language': null,
      },
      updateType: {
        '@id': 'CIP185:updateType',
        '@language': null,
      },
      sequenceNumber: 'CIP185:sequenceNumber',
      supersedes: 'CIP185:supersedes',
      updateContext: 'CIP185:updateContext',
      bindingStatements: {
        '@id': 'CIP185:bindingStatements',
        '@container': '@set',
        '@context': {
          field: 'CIP185:bindingStatement-field',
          originalText: 'CIP185:bindingStatement-originalText',
          revisedText: 'CIP185:bindingStatement-revisedText',
          rationale: 'CIP185:bindingStatement-rationale',
        },
      },
      references: {
        '@id': 'CIP185:references',
        '@container': '@set',
        '@context': {
          GovernanceMetadata: 'CIP100:GovernanceMetadataReference',
          Other: 'CIP100:OtherReference',
          label: 'CIP100:reference-label',
          uri: 'CIP100:reference-uri',
          referenceHash: {
            '@id': 'CIP108:referenceHash',
            '@context': {
              hashDigest: 'CIP108:hashDigest',
              hashAlgorithm: 'CIP100:hashAlgorithm',
            },
          },
        },
      },
      comment: 'CIP100:comment',
      externalUpdates: {
        '@id': 'CIP100:externalUpdates',
        '@context': {
          title: 'CIP100:update-title',
          uri: 'CIP100:update-uri',
        },
      },
    },
  },
  authors: {
    '@id': 'CIP100:authors',
    '@container': '@set',
    '@context': {
      did: '@id',
      name: 'http://xmlns.com/foaf/0.1/name',
      witness: {
        '@id': 'CIP100:witness',
        '@context': {
          witnessAlgorithm: 'CIP100:witnessAlgorithm',
          publicKey: 'CIP100:publicKey',
          signature: 'CIP100:signature',
        },
      },
    },
  },
} as const;

/** Document `@context` including `@language: "en-us"`, matching `CIP-0185/examples/update.jsonld`. */
export const CIP185_DOCUMENT_CONTEXT = {
  '@language': 'en-us',
  ...CIP185_COMMON_CONTEXT,
} as const;

export const CIP185_EXTRA_CONTEXTS = new Map<string, Record<string, unknown>>(
  cipContextUrls('CIP-0185', 'cip-0185.common.jsonld').map(u => [
    u,
    { '@context': CIP185_COMMON_CONTEXT } as unknown as Record<string, unknown>,
  ]),
);

/** Offline JSON-LD document loader supporting CIP-0100/0108/0169 + CIP-0185 static contexts. */
export const cipDocumentLoader = createCipDocumentLoader(CIP185_EXTRA_CONTEXTS);

/** Delegates URDNA2015 body canonicalization through the shared `cip108Canonical` pipeline. */
export async function canonicalizeCip100Body(
  doc: Record<string, unknown>,
  opts: { safe?: boolean } = {},
): Promise<{ canonicalNQuads: string; bodyHashHex: string }> {
  return sharedCanonicalizeCip100Body(doc, {
    safe: opts.safe,
    extraContexts: CIP185_EXTRA_CONTEXTS,
  });
}

/** Checks for `[cip-0185, cip-0100]` array contexts and unmapped body properties. */
export async function detectUnmappedBodyFields(
  doc: Record<string, unknown>,
): Promise<{ contextIsArray: boolean; unmappedFields: string[] }> {
  return sharedDetectUnmappedBodyFields(doc, { extraContexts: CIP185_EXTRA_CONTEXTS });
}

export interface Cip185BodyInput {
  governanceActionId: string;
  updateType: string;
  sequenceNumber: number;
  supersedes?: number;
  updateContext: string;
  bindingStatements?: AddendumBindingStatement[];
  references?: AddendumReference[];
  comment?: string;
}

export interface Cip185AuthorEntry {
  name?: string;
  witness: {
    witnessAlgorithm: 'CIP-0008' | 'ed25519';
    publicKey: string;
    signature: string;
  };
}

/**
 * Builds deterministic CIP-0185 JSON-LD bytes with fixed key order and computes
 * its blake2b-256 `dataHash`.
 */
export function buildAddendumDocument(input: {
  body: Cip185BodyInput;
  authors: Cip185AuthorEntry[];
}): { docJson: string; dataHash: string } {
  const bodyObj: Record<string, unknown> = {
    governanceActionId: input.body.governanceActionId,
    updateType: input.body.updateType,
    sequenceNumber: input.body.sequenceNumber,
  };
  if (input.body.supersedes !== undefined) {
    bodyObj.supersedes = input.body.supersedes;
  }
  bodyObj.updateContext = input.body.updateContext;
  if (input.body.bindingStatements && input.body.bindingStatements.length > 0) {
    bodyObj.bindingStatements = input.body.bindingStatements.map(bs => {
      const entry: Record<string, string> = { field: bs.field };
      if (bs.originalText !== undefined && bs.originalText !== '')
        entry.originalText = bs.originalText;
      entry.revisedText = bs.revisedText;
      if (bs.rationale !== undefined && bs.rationale !== '') entry.rationale = bs.rationale;
      return entry;
    });
  }
  if (input.body.references && input.body.references.length > 0) {
    bodyObj.references = input.body.references.map(r => ({
      '@type': r['@type'] ?? 'Other',
      label: r.label,
      uri: r.uri,
      ...(r.referenceHash
        ? {
            referenceHash: {
              hashDigest: r.referenceHash.hashDigest,
              hashAlgorithm: r.referenceHash.hashAlgorithm,
            },
          }
        : {}),
    }));
  }
  if (input.body.comment !== undefined && input.body.comment !== '') {
    bodyObj.comment = input.body.comment;
  }

  const doc = {
    '@context': CIP185_DOCUMENT_CONTEXT,
    '@type': CIP185_DOC_TYPE,
    hashAlgorithm: 'blake2b-256',
    body: bodyObj,
    authors: input.authors.map(a => ({
      ...(a.name ? { name: a.name } : {}),
      witness: {
        witnessAlgorithm: a.witness.witnessAlgorithm,
        publicKey: a.witness.publicKey,
        signature: a.witness.signature,
      },
    })),
  };

  const docJson = JSON.stringify(doc, null, 2);
  const dataHash = bytesToHex(blake2b256(TEXT_ENCODER.encode(docJson)));
  return { docJson, dataHash };
}
