// CIP-136 vote rationale for a Constitutional Committee vote.
//
// Builds the canonical JSON-LD document (fixed key order, empty fields left
// out) and its blake2b-256 hash, which goes on chain as the vote anchor hash.
// The context follows the CIP's example document. Hosted like DRep vote
// rationales, under /vote-rationale/<hash>.json.
//
// CIP-136: https://github.com/cardano-foundation/CIPs/blob/master/CIP-0136/README.md
import { blake2b256 } from '@/lib/crypto/blake.js';
import { bytesToHex } from '@/lib/crypto/hex.js';
import { sanitizeExternalMultiline, sanitizeExternalText } from '@/lib/validation/input.js';
import { MAX_VOTE_RATIONALE } from './voteRationale.js';

/** The CIP's only length limit. */
export const CC_SUMMARY_MAX = 300;
export const CC_REFERENCES_MAX = 10;
const LABEL_MAX = 200;
const URI_MAX = 2048;
const COUNT_MAX = 1_000_000;

export interface CcRationaleInput {
  summary: string;
  rationaleStatement: string;
  precedentDiscussion?: string;
  counterargumentDiscussion?: string;
  conclusion?: string;
  internalVote?: Partial<Record<'constitutional' | 'unconstitutional' | 'abstain' | 'didNotVote' | 'againstVote', number>>;
  /** The seat's name as the document's author (CIP-100 authors[].name), which names the seat on DRepTalk. */
  authorName?: string;
  /** Constitution articles the vote relies on (CIP-136 RelevantArticles), or other links. */
  references?: Array<{ type: 'RelevantArticles' | 'Other'; label: string; uri: string }>;
}

export type CcRationaleResult =
  | { ok: true; body: string; hash: string }
  | { ok: false; error: string };

const CONTEXT = {
  '@language': 'en-us',
  CIP100: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0100/README.md#',
  CIP136: 'https://github.com/cardano-foundation/CIPs/blob/master/CIP-0136/README.md#',
  hashAlgorithm: 'CIP100:hashAlgorithm',
  body: {
    '@id': 'CIP136:body',
    '@context': {
      references: {
        '@id': 'CIP100:references',
        '@container': '@set',
        '@context': {
          GovernanceMetadata: 'CIP100:GovernanceMetadataReference',
          Other: 'CIP100:OtherReference',
          label: 'CIP100:reference-label',
          uri: 'CIP100:reference-uri',
          RelevantArticles: 'CIP136:RelevantArticles',
        },
      },
      summary: 'CIP136:summary',
      rationaleStatement: 'CIP136:rationaleStatement',
      precedentDiscussion: 'CIP136:precedentDiscussion',
      counterargumentDiscussion: 'CIP136:counterargumentDiscussion',
      conclusion: 'CIP136:conclusion',
      internalVote: {
        '@id': 'CIP136:internalVote',
        '@context': {
          constitutional: 'CIP136:constitutional',
          unconstitutional: 'CIP136:unconstitutional',
          abstain: 'CIP136:abstain',
          didNotVote: 'CIP136:didNotVote',
          againstVote: 'CIP136:againstVote',
        },
      },
    },
  },
  authors: {
    '@id': 'CIP100:authors',
    '@container': '@set',
    '@context': { name: 'http://xmlns.com/foaf/0.1/name' },
  },
} as const;

const INTERNAL_KEYS = ['constitutional', 'unconstitutional', 'abstain', 'didNotVote', 'againstVote'] as const;

/** Validates, sanitizes and serializes. Never throws. */
export function buildCcRationale(input: CcRationaleInput): CcRationaleResult {
  const summary = sanitizeExternalText(input.summary ?? '', CC_SUMMARY_MAX + 1).trim();
  if (!summary) return { ok: false, error: 'A summary is required.' };
  if (summary.length > CC_SUMMARY_MAX) return { ok: false, error: `The summary can have at most ${CC_SUMMARY_MAX} characters.` };
  const statement = sanitizeExternalMultiline(input.rationaleStatement ?? '', MAX_VOTE_RATIONALE + 1).trim();
  if (!statement) return { ok: false, error: 'A rationale statement is required.' };
  if (statement.length > MAX_VOTE_RATIONALE) return { ok: false, error: `The rationale statement can have at most ${MAX_VOTE_RATIONALE} characters.` };

  const body: Record<string, unknown> = { summary, rationaleStatement: statement };
  for (const key of ['precedentDiscussion', 'counterargumentDiscussion', 'conclusion'] as const) {
    const v = sanitizeExternalMultiline(input[key] ?? '', MAX_VOTE_RATIONALE + 1).trim();
    if (v.length > MAX_VOTE_RATIONALE) return { ok: false, error: `Each section can have at most ${MAX_VOTE_RATIONALE} characters.` };
    if (v) body[key] = v;
  }

  if (input.internalVote) {
    const iv: Record<string, number> = {};
    for (const k of INTERNAL_KEYS) {
      const n = input.internalVote[k];
      if (n == null) continue;
      if (!Number.isInteger(n) || n < 0 || n > COUNT_MAX) return { ok: false, error: 'Internal vote counts must be whole numbers.' };
      iv[k] = n;
    }
    if (Object.keys(iv).length) body.internalVote = iv;
  }

  const refs = input.references ?? [];
  if (refs.length > CC_REFERENCES_MAX) return { ok: false, error: `At most ${CC_REFERENCES_MAX} references.` };
  const references: Array<Record<string, string>> = [];
  for (const r of refs) {
    const label = sanitizeExternalText(r.label ?? '', LABEL_MAX).trim();
    const uri = (r.uri ?? '').trim();
    if (!label || !/^https:\/\/[^\s]+$/.test(uri) || uri.length > URI_MAX) return { ok: false, error: 'Every reference needs a label and an https link.' };
    references.push({ '@type': r.type === 'RelevantArticles' ? 'RelevantArticles' : 'Other', label, uri });
  }
  if (references.length) body.references = references;

  const authorName = sanitizeExternalText(input.authorName ?? '', LABEL_MAX).trim();
  const doc = { '@context': CONTEXT, hashAlgorithm: 'blake2b-256', ...(authorName ? { authors: [{ name: authorName }] } : {}), body };
  const json = JSON.stringify(doc);
  return { ok: true, body: json, hash: bytesToHex(blake2b256(new TextEncoder().encode(json))) };
}
