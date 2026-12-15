// URDNA2015 canonicalization of a CIP-108 `body`, per the official CIP-108 method:
// canonicalize a document containing ONLY { '@context', body } and hash all n-quads.
// The witness signs blake2b-256 of these canonical bytes (NOT the anchor hash).
import jsonld from 'jsonld';
import type { JsonLdDocument, Options } from 'jsonld';
import type { RemoteDocument } from 'jsonld/jsonld-spec';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { isRecord } from '../util/isRecord.js';
import type { Cip108ReferenceLink } from './infoActionLimits.js';

type CanonizeOptions = Options.Normalize & { safe?: boolean };
type ExpandOptions = Options.Expand & { safe?: boolean };

// The @types/jsonld community typings model `canonize` as an overloaded
// callback-or-promise function, and TypeScript resolves the mixed overload
// set ambiguously when called with a plain options object, inferring a
// nonsensical `void & Promise<string>` return type. Pinning the exact
// Promise-returning overload here (the only one this module calls) resolves
// the call cleanly instead of casting at every call site.
const canonize = jsonld.canonize as (
  input: JsonLdDocument,
  options: CanonizeOptions,
) => Promise<string>;

const expand = jsonld.expand as (
  input: JsonLdDocument,
  options: ExpandOptions,
) => Promise<unknown[]>;

// A GovTool-style reference link. `referenceHash` (an optional
// {hashAlgorithm, hashDigest} proving the linked document's content) is part
// of the CIP-108 spec but we do not collect it, so it is omitted here.
export interface Cip108Reference extends Cip108ReferenceLink {
  '@type': 'Other';
}

/**
 * The CIP-179 survey link a Conway Info Action carries to point at a survey.
 * Lives at `body.cip179`, so it is inside what the author witness signs.
 */
export interface Cip179SurveyLink {
  specVersion: number;
  kind: 'survey-link';
  surveyTxId: string;
  surveyIndex: number;
}

export interface Cip108Body {
  title: string;
  abstract: string;
  motivation: string;
  rationale: string;
  references?: Cip108Reference[];
  cip179?: Cip179SurveyLink;
}

// Verbatim @context from the official CIP-108 example
// (src/lib/governance/__fixtures__/cip108-no-confidence.jsonld). Do not hand-edit;
// the interop test asserts this equals the fixture's @context byte-for-byte.
export const CIP108_CONTEXT = {
  '@language': 'en-us',
  CIP100: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#',
  CIP108: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0108/README.md#',
  hashAlgorithm: 'CIP100:hashAlgorithm',
  body: {
    '@id': 'CIP108:body',
    '@context': {
      references: {
        '@id': 'CIP108:references',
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
      title: 'CIP108:title',
      abstract: 'CIP108:abstract',
      motivation: 'CIP108:motivation',
      rationale: 'CIP108:rationale',
    },
  },
  authors: {
    '@id': 'CIP100:authors',
    '@container': '@set',
    '@context': {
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

// CIP-179 linkage Change 3: a `body.cip179` link MUST be mapped by the
// document's own @context. The CIP-108 context sets no @vocab, so an unmapped
// field is not merely cosmetic, it is dropped from the canonical form (jsonld
// safe mode raises it outright) and would sit outside the author witness, which
// the spec forbids. `anchorContextMapsCip179Terms` from the cip-179 package
// checks the shape but neither the `@id` nor whether the IRIs are usable, so it
// is necessary and not sufficient: cip179Link.test.ts proves each of the four
// sub-fields actually moves the canonical hash.
const CIP179_NS = 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0179/README.md#';

export const CIP108_CONTEXT_WITH_CIP179 = {
  ...CIP108_CONTEXT,
  CIP179: CIP179_NS,
  body: {
    ...CIP108_CONTEXT.body,
    '@context': {
      ...CIP108_CONTEXT.body['@context'],
      cip179: {
        '@id': 'CIP179:link',
        '@context': {
          specVersion: 'CIP179:specVersion',
          kind: 'CIP179:kind',
          surveyTxId: 'CIP179:surveyTxId',
          surveyIndex: 'CIP179:surveyIndex',
        },
      },
    },
  },
} as const;

/**
 * The context a body must be canonicalized and served with. One predicate, so
 * the witness, the canonical hash and the pinned bytes can never disagree about
 * which context a document uses.
 */
export function contextForBody(body: Cip108Body): typeof CIP108_CONTEXT | typeof CIP108_CONTEXT_WITH_CIP179 {
  return body.cip179 ? CIP108_CONTEXT_WITH_CIP179 : CIP108_CONTEXT;
}

const TEXT_ENCODER = new TextEncoder();

// Bundled static contexts for remote CIP JSON-LD `@context` URLs so URDNA2015
// canonicalization runs completely offline (workerd-safe, no arbitrary network fetches).
export function cipContextUrls(cipDir: string, fileName: string): string[] {
  return [
    `https://github.com/cardano-foundation/CIPs/blob/master/${cipDir}/${fileName}`,
    `https://github.com/cardano-foundation/CIPs/blob/master/${cipDir}/${fileName}?raw=true`,
    `https://github.com/cardano-foundation/CIPs/raw/master/${cipDir}/${fileName}`,
    `https://raw.githubusercontent.com/cardano-foundation/CIPs/master/${cipDir}/${fileName}`,
    `https://raw.githubusercontent.com/cardano-foundation/CIPs/refs/heads/master/${cipDir}/${fileName}`,
  ];
}

const CIP100_COMMON_CONTEXT = {
  hashAlgorithm: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#hashAlgorithm',
  body: {
    '@id': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#body',
    '@context': {
      references: {
        '@id': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#references',
        '@container': '@set',
        '@context': {
          governanceMetadata:
            'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#GovernanceMetadataReference',
          other: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#OtherReference',
          label: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#reference-label',
          uri: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#reference-uri',
        },
      },
      comment: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#comment',
      externalUpdates: {
        '@id': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#externalUpdates',
        '@context': {
          title: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#update-title',
          uri: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#update-uri',
        },
      },
    },
  },
  authors: {
    '@id': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#authors',
    '@container': '@set',
    '@context': {
      did: '@id',
      name: 'http://xmlns.com/foaf/0.1/name',
      witness: {
        '@id': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#witness',
        '@context': {
          witnessAlgorithm: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#witnessAlgorithm',
          publicKey: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#publicKey',
          signature: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#signature',
        },
      },
    },
  },
} as const;

const CIP108_COMMON_CONTEXT = {
  CIP100: CIP108_CONTEXT.CIP100,
  CIP108: CIP108_CONTEXT.CIP108,
  hashAlgorithm: CIP108_CONTEXT.hashAlgorithm,
  body: CIP108_CONTEXT.body,
  authors: {
    ...CIP108_CONTEXT.authors,
    '@context': {
      did: '@id',
      ...CIP108_CONTEXT.authors['@context'],
    },
  },
} as const;

const CIP169_COMMON_CONTEXT = {
  '@language': 'en',
  CIP100: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#',
  CIP116: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0116/README.md#',
  CIP169: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0169/README.md#',
  hashAlgorithm: 'CIP100:hashAlgorithm',
  body: {
    '@id': 'CIP100:body',
    '@context': {
      references: {
        '@id': 'CIP100:references',
        '@container': '@set',
        '@context': {
          GovernanceMetadata: 'CIP100:GovernanceMetadataReference',
          Other: 'CIP100:OtherReference',
          label: 'CIP100:reference-label',
          uri: 'CIP100:reference-uri',
        },
      },
      comment: 'CIP100:comment',
      externalUpdates: {
        '@id': 'CIP100:externalUpdates',
        '@context': { title: 'CIP100:update-title', uri: 'CIP100:update-uri' },
      },
      onChain: {
        '@id': 'CIP169:onChain',
        '@context': {
          '@vocab': 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0116/README.md#',
          deposit: 'CIP116:deposit',
          reward_account: 'CIP116:reward_account',
          coin: 'CIP116:coin',
          tag: 'CIP116:tag',
          policy_hash: 'CIP116:policy_hash',
          drep_credential: {
            '@id': 'CIP116:drep_credential',
            '@context': { tag: 'CIP116:tag', value: 'CIP116:credential_value' },
          },
          committee_cold_credential: {
            '@id': 'CIP116:committee_cold_credential',
            '@context': { tag: 'CIP116:tag', value: 'CIP116:credential_value' },
          },
          gov_action: {
            '@id': 'CIP116:gov_action',
            '@context': {
              tag: 'CIP116:tag',
              gov_action_id: {
                '@id': 'CIP116:gov_action_id',
                '@context': { transaction_id: 'CIP116:transaction_id', gov_action_index: 'CIP116:gov_action_index' },
              },
              protocol_version: {
                '@id': 'CIP116:protocol_version',
                '@context': { major: 'CIP116:major', minor: 'CIP116:minor' },
              },
              rewards: {
                '@id': 'CIP116:rewards',
                '@container': '@set',
                '@context': { key: 'CIP116:reward_account', value: 'CIP116:coin' },
              },
              members_to_remove: {
                '@id': 'CIP116:members_to_remove',
                '@container': '@set',
                '@context': { tag: 'CIP116:tag', value: 'CIP116:credential_value' },
              },
              committee: {
                '@id': 'CIP116:committee',
                '@container': '@set',
                '@context': {
                  key: {
                    '@id': 'CIP116:committee_cold_credential',
                    '@context': { tag: 'CIP116:tag', value: 'CIP116:credential_value' },
                  },
                  value: 'CIP116:epoch',
                },
              },
              signature_threshold: {
                '@id': 'CIP116:signature_threshold',
                '@context': { numerator: 'CIP116:numerator', denominator: 'CIP116:denominator' },
              },
              constitution: {
                '@id': 'CIP116:constitution',
                '@context': {
                  anchor: { '@id': 'CIP116:anchor', '@context': { url: 'CIP116:url', data_hash: 'CIP116:data_hash' } },
                  script_hash: 'CIP116:script_hash',
                },
              },
            },
          },
          key: {
            '@id': 'CIP116:voter',
            '@context': {
              tag: 'CIP116:tag',
              credential: {
                '@id': 'CIP116:credential',
                '@context': { tag: 'CIP116:tag', value: 'CIP116:credential_value' },
              },
              pubkey_hash: 'CIP116:pubkey_hash',
            },
          },
          value: {
            '@id': 'CIP116:voting_procedures_value',
            '@container': '@set',
            '@context': {
              key: {
                '@id': 'CIP116:gov_action_id',
                '@context': { transaction_id: 'CIP116:transaction_id', gov_action_index: 'CIP116:gov_action_index' },
              },
              value: { '@id': 'CIP116:voting_procedure', '@context': { vote: 'CIP116:vote' } },
            },
          },
        },
      },
    },
  },
  authors: CIP108_COMMON_CONTEXT.authors,
} as const;

const STATIC_CIP_CONTEXTS = new Map<string, Record<string, unknown>>();
for (const u of cipContextUrls('CIP-0100', 'cip-0100.common.jsonld')) {
  STATIC_CIP_CONTEXTS.set(u, CIP100_COMMON_CONTEXT as unknown as Record<string, unknown>);
}
for (const u of cipContextUrls('CIP-0108', 'cip-0108.common.jsonld')) {
  STATIC_CIP_CONTEXTS.set(u, CIP108_COMMON_CONTEXT as unknown as Record<string, unknown>);
}
for (const u of cipContextUrls('CIP-0169', 'cip-0169.common.jsonld')) {
  STATIC_CIP_CONTEXTS.set(u, CIP169_COMMON_CONTEXT as unknown as Record<string, unknown>);
}

/**
 * Offline JSON-LD document loader for CIP governance metadata contexts.
 * Resolves bundled static CIP contexts (plus optional caller-provided CIP
 * extensions such as CIP-0185 or CIP-0211) and refuses arbitrary network fetches.
 */
export function createCipDocumentLoader(
  extraContexts?: ReadonlyMap<string, Record<string, unknown>>,
): (url: string) => Promise<RemoteDocument> {
  return async (url: string): Promise<RemoteDocument> => {
    const normalized = url.trim();
    const doc = extraContexts?.get(normalized) ?? STATIC_CIP_CONTEXTS.get(normalized);
    if (!doc) {
      throw new Error(`cipDocumentLoader: refusing to fetch unbundled remote context "${url}"`);
    }
    const wrapped = '@context' in doc ? doc : { '@context': doc };
    return {
      contextUrl: undefined,
      documentUrl: normalized,
      document: wrapped as unknown as RemoteDocument['document'],
    };
  };
}

/**
 * URDNA2015 canonicalization of `{ "@context": doc["@context"], body: doc.body }`
 * across CIP-0100-derived metadata standards. Pass `safe: true` when preparing
 * new documents and `safe: false` when verifying third-party documents whose
 * context may omit properties.
 */
export async function canonicalizeCip100Body(
  doc: { '@context'?: unknown; body?: unknown },
  opts: { safe?: boolean; extraContexts?: ReadonlyMap<string, Record<string, unknown>> } = {},
): Promise<{ canonicalNQuads: string; bodyHashHex: string }> {
  const input = { '@context': doc['@context'], body: doc.body } as unknown as JsonLdDocument;
  const canonicalNQuads = await canonize(input, {
    algorithm: 'URDNA2015',
    format: 'application/n-quads',
    documentLoader: createCipDocumentLoader(opts.extraContexts),
    safe: opts.safe ?? false,
  });
  return {
    canonicalNQuads,
    bodyHashHex: bytesToHex(blake2b256(TEXT_ENCODER.encode(canonicalNQuads))),
  };
}

/**
 * Checks whether `doc["@context"]` is an array and detects any top-level body
 * properties that do not expand safely under `@context`.
 */
export async function detectUnmappedBodyFields(
  doc: Record<string, unknown>,
  opts: { extraContexts?: ReadonlyMap<string, Record<string, unknown>> } = {},
): Promise<{ contextIsArray: boolean; unmappedFields: string[] }> {
  const ctx = doc['@context'];
  const contextIsArray = Array.isArray(ctx);
  if (!isRecord(doc.body)) {
    return { contextIsArray, unmappedFields: [] };
  }

  const documentLoader = createCipDocumentLoader(opts.extraContexts);
  const fullDoc = { '@context': ctx, body: doc.body } as unknown as JsonLdDocument;
  try {
    await expand(fullDoc, { documentLoader, safe: true });
    return { contextIsArray, unmappedFields: [] };
  } catch {
    const unmapped = new Set<string>();
    for (const [key, val] of Object.entries(doc.body)) {
      if (key.startsWith('@') || val === undefined) continue;
      const single = { '@context': ctx, body: { [key]: val } } as unknown as JsonLdDocument;
      try {
        await expand(single, { documentLoader, safe: true });
      } catch {
        unmapped.add(key);
      }
    }
    return { contextIsArray, unmappedFields: [...unmapped].sort() };
  }
}

/** blake2b-256 hex of the URDNA2015-canonicalized { '@context', body }. */
export async function canonicalBodyHashFor(body: Cip108Body): Promise<string> {
  // Our own documents are hashed in safe mode, so an unmapped field fails
  // closed instead of silently dropping out of the signed hash.
  const { bodyHashHex } = await canonicalizeCip100Body({ '@context': contextForBody(body), body }, { safe: true });
  return bodyHashHex;
}
