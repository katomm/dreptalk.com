import { z } from 'zod';
import { type CardanoNetwork, resolveNetwork } from '../config/network.js';
import { blake2b224 } from '../crypto/blake.js';
import { bytesToHex, hexToBytes } from '../crypto/hex.js';
import { putGovActionMetadata, serveGovActionMetadata } from '../db/govActionMetadata.js';
import { resolveAnchorUrl } from '../governance/anchorUrl.js';
import type { DedicatedGateway } from '../governance/metadata.js';
import { REFERENCE_LABEL_MAX, REFERENCE_URI_MAX } from '../governance/infoActionLimits.js';
import { type FileUploader, pinDocument } from '../governance/pinata.js';
import { sanitizeExternalMultiline, sanitizeExternalText } from '../validation/input.js';
import {
  buildAddendumDocument,
  canonicalizeCip100Body,
  CIP185_DOCUMENT_CONTEXT,
  type Cip185BodyInput,
} from './canonical.js';
import {
  ADDENDUM_AUTHOR_NAME_MAX,
  ADDENDUM_BINDING_FIELD_MAX,
  ADDENDUM_BINDING_RATIONALE_MAX,
  ADDENDUM_BINDING_STATEMENTS_MAX,
  ADDENDUM_BINDING_TEXT_MAX,
  ADDENDUM_COMMENT_MAX,
  ADDENDUM_CONTEXT_MAX,
  ADDENDUM_REFERENCES_MAX,
  CIP185_DOC_TYPE,
  CIP185_UPDATE_TYPES,
} from './constants.js';
import { getAddendumsForAction, getAuthorSetForAction, getGovernanceActionSummary } from './db.js';
import { addendumDocPath, putAddendumDoc } from './docs.js';
import { encodeGovActionId, parseActionKey, rewardKeyHashFromStakeAddress } from './govActionId.js';
import { resolveActionAuthorSet } from './sync.js';
import type {
  AddendumBindingStatement,
  AddendumPublishContext,
  AddendumReference,
} from './types.js';
import { verifyPublishedAddendumWitness } from './witness.js';

const bindingStatementSchema = z.object({
  field: z.string().min(1).max(ADDENDUM_BINDING_FIELD_MAX),
  originalText: z.string().max(ADDENDUM_BINDING_TEXT_MAX).optional(),
  revisedText: z.string().min(1).max(ADDENDUM_BINDING_TEXT_MAX),
  rationale: z.string().max(ADDENDUM_BINDING_RATIONALE_MAX).optional(),
});

const referenceSchema = z.object({
  '@type': z.enum(['GovernanceMetadata', 'Other']).optional(),
  label: z.string().min(1).max(REFERENCE_LABEL_MAX),
  uri: z
    .string()
    .max(REFERENCE_URI_MAX)
    .refine(u => resolveAnchorUrl(u) !== null, {
      message: 'reference uri must use https://, http://, or ipfs://',
    }),
  referenceHash: z
    .object({
      hashAlgorithm: z.literal('blake2b-256'),
      hashDigest: z.string().regex(/^[0-9a-fA-F]{64}$/),
    })
    .optional(),
});

const baseBodySchema = z.object({
  gaId: z.string().min(1).max(120),
  updateType: z.enum(CIP185_UPDATE_TYPES),
  sequenceNumber: z.number().int().min(1).max(1_000_000),
  supersedes: z.number().int().min(1).max(1_000_000).optional(),
  updateContext: z.string().min(1).max(ADDENDUM_CONTEXT_MAX),
  bindingStatements: z
    .array(bindingStatementSchema)
    .max(ADDENDUM_BINDING_STATEMENTS_MAX)
    .optional(),
  references: z.array(referenceSchema).max(ADDENDUM_REFERENCES_MAX).optional(),
  comment: z.string().max(ADDENDUM_COMMENT_MAX).optional(),
});

const finalizeSchema = baseBodySchema.extend({
  hostMode: z.enum(['dreptalk', 'pinata', 'external']),
  author: z.object({
    name: z.string().max(ADDENDUM_AUTHOR_NAME_MAX).optional(),
    keyHex: z
      .string()
      .min(2)
      .max(4096)
      .regex(/^[0-9a-fA-F]+$/),
    signatureHex: z
      .string()
      .min(2)
      .max(16_384)
      .regex(/^[0-9a-fA-F]+$/),
  }),
});

export interface HandlerResult {
  status: number;
  json: unknown;
}

type CleanBodyOutcome =
  | {
      ok: true;
      txHash: string;
      index: number;
      gaId: string;
      govActionId: string;
      body: Cip185BodyInput;
    }
  | { ok: false; status: number; error: string };

function cleanAddendumBody(parsed: z.infer<typeof baseBodySchema>): CleanBodyOutcome {
  const key = parseActionKey(parsed.gaId);
  if (!key) {
    return { ok: false, status: 400, error: 'invalid governance action id' };
  }
  const canonicalGaId = `${key.txHash}#${key.index}`;
  const govActionId = encodeGovActionId(key.txHash, key.index);

  if (parsed.supersedes !== undefined && parsed.supersedes >= parsed.sequenceNumber) {
    return { ok: false, status: 400, error: 'supersedes must be less than sequenceNumber' };
  }

  const updateContext = sanitizeExternalMultiline(parsed.updateContext, ADDENDUM_CONTEXT_MAX);
  if (!updateContext) {
    return { ok: false, status: 400, error: 'updateContext is empty after sanitization' };
  }

  let bindingStatements: AddendumBindingStatement[] | undefined;
  if (parsed.bindingStatements && parsed.bindingStatements.length > 0) {
    const out: AddendumBindingStatement[] = [];
    for (const rawBs of parsed.bindingStatements) {
      const field = sanitizeExternalText(rawBs.field, ADDENDUM_BINDING_FIELD_MAX);
      const revisedText = sanitizeExternalMultiline(rawBs.revisedText, ADDENDUM_BINDING_TEXT_MAX);
      if (!field || !revisedText) {
        return {
          ok: false,
          status: 400,
          error: 'bindingStatement field and revisedText must be non-empty',
        };
      }
      const originalText = rawBs.originalText
        ? sanitizeExternalMultiline(rawBs.originalText, ADDENDUM_BINDING_TEXT_MAX)
        : '';
      const rationale = rawBs.rationale
        ? sanitizeExternalMultiline(rawBs.rationale, ADDENDUM_BINDING_RATIONALE_MAX)
        : '';
      out.push({
        field,
        ...(originalText ? { originalText } : {}),
        revisedText,
        ...(rationale ? { rationale } : {}),
      });
    }
    bindingStatements = out;
  }

  let references: AddendumReference[] | undefined;
  if (parsed.references && parsed.references.length > 0) {
    const out: AddendumReference[] = [];
    for (const rawRef of parsed.references) {
      const label = sanitizeExternalText(rawRef.label, REFERENCE_LABEL_MAX);
      const uri = rawRef.uri.trim();
      if (!label || !uri || resolveAnchorUrl(uri) === null) {
        return { ok: false, status: 400, error: 'reference label and valid uri are required' };
      }
      out.push({
        '@type': rawRef['@type'] ?? 'Other',
        label,
        uri,
        ...(rawRef.referenceHash
          ? {
              referenceHash: {
                hashAlgorithm: 'blake2b-256',
                hashDigest: rawRef.referenceHash.hashDigest.toLowerCase(),
              },
            }
          : {}),
      });
    }
    references = out;
  }

  const comment = parsed.comment
    ? sanitizeExternalMultiline(parsed.comment, ADDENDUM_COMMENT_MAX)
    : '';

  const body: Cip185BodyInput = {
    governanceActionId: govActionId,
    updateType: parsed.updateType,
    sequenceNumber: parsed.sequenceNumber,
    ...(parsed.supersedes !== undefined ? { supersedes: parsed.supersedes } : {}),
    updateContext,
    ...(bindingStatements ? { bindingStatements } : {}),
    ...(references ? { references } : {}),
    ...(comment ? { comment } : {}),
  };

  return {
    ok: true,
    txHash: key.txHash,
    index: key.index,
    gaId: canonicalGaId,
    govActionId,
    body,
  };
}

/**
 * Returns publishing context for a governance action from cached DB state only:
 * never refetches original anchor URLs or increments background retry attempts.
 */
export async function handleAddendumContext(input: {
  db: D1Database;
  gaId: string;
  network: CardanoNetwork;
  nowMs: number;
  hasPinataJwt: boolean;
  gateway?: DedicatedGateway | null;
  fetcher?: typeof fetch;
}): Promise<HandlerResult> {
  const key = parseActionKey(input.gaId);
  if (!key) {
    return { status: 400, json: { error: 'invalid governance action id' } };
  }
  const canonicalGaId = `${key.txHash}#${key.index}`;
  const action = await getGovernanceActionSummary(input.db, canonicalGaId);
  if (!action) {
    return { status: 404, json: { error: 'governance action not found' } };
  }

  const cachedAuthorSet = await getAuthorSetForAction(input.db, canonicalGaId);
  const authorSetStatus: AddendumPublishContext['authorSetStatus'] = cachedAuthorSet
    ? cachedAuthorSet.status
    : !action.anchorUrl || !action.anchorHash
      ? 'no-anchor'
      : 'pending';
  const originalAuthors = cachedAuthorSet?.status === 'verified' ? cachedAuthorSet.authorKeys : [];

  const existing = await getAddendumsForAction(input.db, canonicalGaId);
  const trustedSeqs: Array<{
    sequenceNumber: number;
    updateType: string | null;
    authorComplete: boolean;
  }> = [];
  let maxSeq = 0;
  for (const item of existing) {
    if (item.sequenceNumber == null) continue;
    const isTrusted =
      item.verificationStatus === 'author-complete' ||
      item.verificationStatus === 'author-partial' ||
      item.verificationStatus === 'deposit-account' ||
      item.verificationStatus === 'deposit-account-authors-unknown';
    if (!isTrusted) continue;
    if (item.sequenceNumber > maxSeq) maxSeq = item.sequenceNumber;
    trustedSeqs.push({
      sequenceNumber: item.sequenceNumber,
      updateType: item.updateType,
      authorComplete: item.verificationStatus === 'author-complete',
    });
  }

  const depositReturnKeyHashHex = rewardKeyHashFromStakeAddress(action.returnAddress);
  const fallbackEligible =
    depositReturnKeyHashHex !== null &&
    (authorSetStatus === 'no-anchor' ||
      (cachedAuthorSet !== null &&
        (cachedAuthorSet.status !== 'verified' || cachedAuthorSet.authorKeys.length === 0)));

  const ctx: AddendumPublishContext = {
    gaId: canonicalGaId,
    govActionId: action.govActionId ?? encodeGovActionId(key.txHash, key.index),
    actionTitle: action.title,
    actionType: action.type,
    actionStatus: action.status,
    nextSequenceNumber: maxSeq + 1,
    priorSequences: trustedSeqs,
    authorSetStatus,
    originalAuthors,
    depositReturnAddress: action.returnAddress,
    depositReturnKeyHashHex,
    fallbackEligible,
    // Mirrors the finalize gate: verified authors, the deposit key fallback,
    // or authors not resolved yet (finalize resolves them on demand).
    hostingEligible: originalAuthors.length > 0 || fallbackEligible || authorSetStatus === 'pending',
    pinningAvailable: input.hasPinataJwt,
  };

  return { status: 200, json: ctx };
}

/**
 * Computes the strict URDNA2015 `bodyHash` (32-byte blake2b-256 hex) for the
 * wallet `signData` prompt.
 */
export async function prepareAddendumBodyHash(input: {
  body: unknown;
  db: D1Database;
}): Promise<HandlerResult> {
  try {
    const parsed = baseBodySchema.safeParse(input.body);
    if (!parsed.success) {
      return { status: 400, json: { error: parsed.error.issues[0]?.message ?? 'invalid input' } };
    }
    const cleaned = cleanAddendumBody(parsed.data);
    if (!cleaned.ok) {
      return { status: cleaned.status, json: { error: cleaned.error } };
    }

    const action = await getGovernanceActionSummary(input.db, cleaned.gaId);
    if (!action) {
      return { status: 404, json: { error: 'governance action not found' } };
    }

    const { bodyHashHex } = await canonicalizeCip100Body(
      { '@context': CIP185_DOCUMENT_CONTEXT, '@type': CIP185_DOC_TYPE, body: cleaned.body },
      { safe: true },
    );

    return {
      status: 200,
      json: {
        bodyHash: bodyHashHex,
        governanceActionId: cleaned.govActionId,
      },
    };
  } catch (err) {
    console.error('[addendums] prepare bodyHash failed', err);
    return { status: 500, json: { error: 'internal error' } };
  }
}

export type PinGateChecker = () => Promise<
  | { ok: true; jwt: string; groupId?: string }
  | { ok: false; status: number; json: Record<string, unknown> }
>;

/**
 * Validates the signed CIP-0185 addendum witness against recomputed canonical
 * `bodyHash`, classifies the signer against `O` or key-based deposit return
 * account, and either:
 * - returns `{ hostMode: 'external', dataHash, docJson, fileName }` without
 *   pinning or spending Pinata budget, or
 * - stores the document on DRepTalk ('dreptalk', the default) and returns its
 *   URL under /addendum/, gated like Pinata to authors or the deposit key, or
 * - enforces the Pinata authorship/deposit-account spam guard, invokes
 *   `pinGate()`, pins the exact bytes to IPFS, and records `kind: 'cip185'` in
 *   `gov_action_metadata`.
 */
export async function handleAddendumFinalize(input: {
  body: unknown;
  db: D1Database;
  network: CardanoNetwork;
  expectedNetworkId: number;
  nowMs: number;
  gateway?: DedicatedGateway | null;
  fetcher?: typeof fetch;
  pinGate?: PinGateChecker;
  upload?: FileUploader;
}): Promise<HandlerResult> {
  try {
    const parsed = finalizeSchema.safeParse(input.body);
    if (!parsed.success) {
      return { status: 400, json: { error: parsed.error.issues[0]?.message ?? 'invalid input' } };
    }

    const cleaned = cleanAddendumBody(parsed.data);
    if (!cleaned.ok) {
      return { status: cleaned.status, json: { error: cleaned.error } };
    }

    const action = await getGovernanceActionSummary(input.db, cleaned.gaId);
    if (!action) {
      return { status: 404, json: { error: 'governance action not found' } };
    }

    const { bodyHashHex } = await canonicalizeCip100Body(
      { '@context': CIP185_DOCUMENT_CONTEXT, '@type': CIP185_DOC_TYPE, body: cleaned.body },
      { safe: true },
    );

    const verified = await verifyPublishedAddendumWitness({
      keyHex: parsed.data.author.keyHex,
      signatureHex: parsed.data.author.signatureHex,
      bodyHashHex,
      expectedNetworkId: input.expectedNetworkId,
    });
    if (!verified.ok) {
      return { status: 400, json: { error: 'invalid_witness', detail: verified.reason } };
    }

    const authorName = parsed.data.author.name
      ? sanitizeExternalText(parsed.data.author.name, ADDENDUM_AUTHOR_NAME_MAX)
      : '';

    const { docJson, dataHash } = buildAddendumDocument({
      body: cleaned.body,
      authors: [
        {
          ...(authorName ? { name: authorName } : {}),
          witness: {
            witnessAlgorithm: 'CIP-0008',
            publicKey: verified.publicKeyHex,
            signature: parsed.data.author.signatureHex,
          },
        },
      ],
    });

    const nowSec = Math.floor(input.nowMs / 1000);
    let authorSet = await getAuthorSetForAction(input.db, cleaned.gaId);
    if (!authorSet && parsed.data.hostMode !== 'external') {
      // Cache miss on interactive hosting: inspect original authors read-only
      // (only persisting if 'verified', never burning sync retry attempts).
      authorSet = await resolveActionAuthorSet(action, {
        db: input.db,
        network: input.network,
        now: nowSec,
        gateway: input.gateway ?? null,
        fetcher: input.fetcher,
        persistMode: 'verified-only',
      });
    }

    const signerPubLower = verified.publicKeyHex.toLowerCase();
    const signerKeyHash = bytesToHex(blake2b224(hexToBytes(signerPubLower)));
    const isOriginalAuthor =
      authorSet?.status === 'verified' &&
      authorSet.authorKeys.some(k => k.pubKeyHex.toLowerCase() === signerPubLower);
    const depositReturnKeyHashHex = rewardKeyHashFromStakeAddress(action.returnAddress);
    const hasNoAnchoredOrig = !action.anchorUrl || !action.anchorHash;
    const fallbackAllowed =
      hasNoAnchoredOrig ||
      (authorSet !== null &&
        (authorSet.status !== 'verified' || authorSet.authorKeys.length === 0));
    const isDepositAccount =
      fallbackAllowed &&
      depositReturnKeyHashHex !== null &&
      signerKeyHash === depositReturnKeyHashHex;

    const signerMatch = isOriginalAuthor
      ? 'original-author'
      : isDepositAccount
        ? 'deposit-account'
        : 'unverified';

    if (parsed.data.hostMode === 'external') {
      return {
        status: 200,
        json: {
          hostMode: 'external',
          dataHash,
          docJson,
          fileName: `${dataHash}.jsonld`,
          txHash: cleaned.txHash,
          index: cleaned.index,
          governanceActionId: cleaned.govActionId,
          signerMatch,
        },
      };
    }

    // Hosting spam guard: DRepTalk hosts documents (on its own site or its
    // shared Pinata account) only for original proposal authors, or the deposit
    // return key when O is empty or unknown. Other signers can still publish
    // with their own link (hostMode='external').
    if (signerMatch === 'unverified') {
      return {
        status: 403,
        json: {
          error: 'pin_requires_author',
          message:
            'DRepTalk hosts addendums only for the original authors of this governance action. You can still publish it with your own link under Advanced.',
        },
      };
    }

    if (parsed.data.hostMode === 'dreptalk') {
      await putAddendumDoc(input.db, {
        hash: dataHash,
        gaId: cleaned.gaId,
        body: docJson,
        createdBy: signerKeyHash,
        now: nowSec,
      });
      return {
        status: 200,
        json: {
          hostMode: 'dreptalk',
          anchorUrl: `${resolveNetwork(input.network).siteOrigin}${addendumDocPath(dataHash)}`,
          dataHash,
          txHash: cleaned.txHash,
          index: cleaned.index,
        },
      };
    }

    if (!input.pinGate) {
      return { status: 503, json: { error: 'ipfs hosting unavailable' } };
    }

    // Check D1 metadata cache BEFORE charging the Pinata quota so re-signing
    // an already-pinned document never wastes pin budget.
    const existing = await serveGovActionMetadata(input.db, dataHash, nowSec);
    if (existing) {
      return {
        status: 200,
        json: {
          hostMode: 'pinata',
          anchorUrl: `ipfs://${existing.cid}`,
          dataHash,
          txHash: cleaned.txHash,
          index: cleaned.index,
          governanceActionId: cleaned.govActionId,
          signerMatch,
          reused: true,
        },
      };
    }

    const gate = await input.pinGate();
    if (!gate.ok) {
      return { status: gate.status, json: gate.json };
    }

    const { cid, fileId } = await pinDocument({
      bytes: new TextEncoder().encode(docJson),
      fileName: `${dataHash}.jsonld`,
      contentType: 'application/ld+json',
      jwt: gate.jwt,
      groupId: gate.groupId,
      upload: input.upload,
    });

    await putGovActionMetadata(input.db, {
      hash: dataHash,
      cid,
      body: docJson,
      createdAt: nowSec,
      pinataFileId: fileId,
      kind: 'cip185',
    });

    return {
      status: 200,
      json: {
        hostMode: 'pinata',
        anchorUrl: `ipfs://${cid}`,
        dataHash,
        txHash: cleaned.txHash,
        index: cleaned.index,
        governanceActionId: cleaned.govActionId,
        signerMatch,
      },
    };
  } catch (err) {
    console.error('[addendums] finalize failed', err);
    return { status: 500, json: { error: 'internal error' } };
  }
}
