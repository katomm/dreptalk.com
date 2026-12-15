import { HEX_64_SOURCE } from '../crypto/hex.js';
import { isHttpUrl, jsonLdValue, readReferenceList } from '../governance/metadata.js';
import { resolveAnchorUrl } from '../governance/anchorUrl.js';
import { renderMarkdown } from '../markdown.js';
import { isRecord } from '../util/isRecord.js';
import { sanitizeExternalMultiline, sanitizeExternalText } from '../validation/input.js';
import {
  ADDENDUM_BINDING_FIELD_MAX,
  ADDENDUM_BINDING_RATIONALE_MAX,
  ADDENDUM_BINDING_STATEMENTS_READ_MAX,
  ADDENDUM_BINDING_TEXT_MAX,
  ADDENDUM_COMMENT_MAX,
  ADDENDUM_CONTEXT_READ_MAX,
  ADDENDUM_EXTERNAL_UPDATES_READ_MAX,
  ADDENDUM_REFERENCES_READ_MAX,
  CIP185_DOC_TYPE,
  CIP185_UPDATE_TYPES,
} from './constants.js';
import { decodeGovActionId } from './govActionId.js';
import type {
  AddendumBindingStatement,
  AddendumExternalUpdate,
  AddendumReference,
  AddendumWarning,
} from './types.js';

const HEX_64_CI_RE = new RegExp(`^${HEX_64_SOURCE}$`, 'i');
const KNOWN_UPDATE_TYPE_SET = new Set<string>(CIP185_UPDATE_TYPES);

function readStringOrNull(v: unknown): string | null {
  const u = jsonLdValue(v);
  return typeof u === 'string' ? u : null;
}

function isPositiveInteger(v: unknown): boolean {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

function readIntOrNull(v: unknown): number | null {
  const u = jsonLdValue(v);
  if (typeof u === 'number' && Number.isSafeInteger(u) && u >= 1) return u;
  if (typeof u === 'string' && /^[1-9]\d*$/.test(u.trim())) {
    const n = Number(u.trim());
    if (Number.isSafeInteger(n) && n >= 1) return n;
  }
  return null;
}

function extractBindingStatements(raw: unknown): AddendumBindingStatement[] | null {
  if (!Array.isArray(raw)) return null;
  const out: AddendumBindingStatement[] = [];
  for (const item of raw.slice(0, ADDENDUM_BINDING_STATEMENTS_READ_MAX)) {
    if (!isRecord(item)) continue;
    const field = sanitizeExternalText(
      readStringOrNull(item.field) ?? '',
      ADDENDUM_BINDING_FIELD_MAX,
    );
    const revisedText = sanitizeExternalMultiline(
      readStringOrNull(item.revisedText) ?? '',
      ADDENDUM_BINDING_TEXT_MAX,
    );
    if (!field || !revisedText) continue;
    const originalText = sanitizeExternalMultiline(
      readStringOrNull(item.originalText) ?? '',
      ADDENDUM_BINDING_TEXT_MAX,
    );
    const rationale = sanitizeExternalMultiline(
      readStringOrNull(item.rationale) ?? '',
      ADDENDUM_BINDING_RATIONALE_MAX,
    );
    out.push({
      field,
      ...(originalText ? { originalText } : {}),
      revisedText,
      ...(rationale ? { rationale } : {}),
    });
  }
  return out.length > 0 ? out : null;
}

function extractReferences(raw: unknown): AddendumReference[] | null {
  const basic = readReferenceList(raw, {
    maxItems: ADDENDUM_REFERENCES_READ_MAX,
    maxLabelLen: 200,
    maxUriLen: 2048,
    allowIpfs: true,
    labelKeys: ['label', 'name'],
    dedupe: true,
  });
  if (!basic || !Array.isArray(raw)) return null;

  // Re-attach optional referenceHash by matching trimmed URI.
  const hashByUri = new Map<string, { hashAlgorithm: 'blake2b-256'; hashDigest: string }>();
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const uri = (readStringOrNull(entry.uri) ?? readStringOrNull(entry.url) ?? '').trim();
    if (!uri || !isRecord(entry.referenceHash)) continue;
    const alg = readStringOrNull(entry.referenceHash.hashAlgorithm);
    const digest = readStringOrNull(entry.referenceHash.hashDigest);
    if (alg === 'blake2b-256' && digest && HEX_64_CI_RE.test(digest.trim())) {
      hashByUri.set(uri, { hashAlgorithm: 'blake2b-256', hashDigest: digest.trim().toLowerCase() });
    }
  }

  return basic.map(r => {
    const refHash = hashByUri.get(r.uri);
    return refHash ? { ...r, referenceHash: refHash } : r;
  });
}

function extractExternalUpdates(raw: unknown): AddendumExternalUpdate[] | null {
  if (!Array.isArray(raw)) return null;
  const out: AddendumExternalUpdate[] = [];
  for (const item of raw.slice(0, ADDENDUM_EXTERNAL_UPDATES_READ_MAX)) {
    if (!isRecord(item)) continue;
    const uri = (readStringOrNull(item.uri) ?? '').trim();
    if (!uri || uri.length > 2048) continue;
    if (!isHttpUrl(uri) && resolveAnchorUrl(uri) === null) continue;
    const title = sanitizeExternalText(readStringOrNull(item.title) ?? '', 200);
    out.push({ title: title || uri, uri });
  }
  return out.length > 0 ? out : null;
}

export interface ExtractedAddendum {
  docType: string | null;
  signedGovActionId: string | null;
  actionMatch: boolean;
  updateType: string | null;
  sequenceNumber: number | null;
  supersedes: number | null;
  updateContextHtml: string | null;
  bindingStatements: AddendumBindingStatement[] | null;
  references: AddendumReference[] | null;
  comment: string | null;
  externalUpdates: AddendumExternalUpdate[] | null;
  extractWarnings: AddendumWarning[];
}

/**
 * Extracts, validates, sanitizes, and renders Markdown fields from an untrusted
 * CIP-0185 `GovernanceActionUpdate` JSON-LD document.
 */
export function extractAddendumBody(
  doc: unknown,
  anchor: { txHash: string; index: number },
): ExtractedAddendum {
  const root = isRecord(doc) ? doc : {};
  const body = isRecord(root.body) ? root.body : {};
  const extractWarnings: AddendumWarning[] = [];

  const docType = sanitizeExternalText(readStringOrNull(root['@type']) ?? '', 100) || null;
  if (docType !== CIP185_DOC_TYPE) {
    extractWarnings.push({
      code: 'unexpected-doc-type',
      message: docType
        ? `Document @type is "${docType}" instead of "${CIP185_DOC_TYPE}".`
        : `Document is missing @type "${CIP185_DOC_TYPE}".`,
    });
  }

  const rawGaId = (readStringOrNull(body.governanceActionId) ?? '').trim();
  const signedGovActionId = sanitizeExternalText(rawGaId, 160) || null;
  const decodedGaId = rawGaId ? decodeGovActionId(rawGaId) : null;
  const actionMatch =
    decodedGaId !== null &&
    decodedGaId.txHash === anchor.txHash.toLowerCase() &&
    decodedGaId.index === anchor.index;

  if (!actionMatch) {
    extractWarnings.push({
      code: 'action-mismatch',
      message: signedGovActionId
        ? 'The signed governanceActionId inside this document does not match the on-chain anchor target.'
        : 'This document does not carry a valid CIP-0129 governanceActionId.',
    });
  }

  const rawUpdateType = sanitizeExternalText(readStringOrNull(body.updateType) ?? '', 64) || null;
  if (rawUpdateType && !KNOWN_UPDATE_TYPE_SET.has(rawUpdateType)) {
    extractWarnings.push({
      code: 'unrecognized-update-type',
      message: `Unrecognized updateType "${rawUpdateType}", rendered as informational prose.`,
    });
  }

  const sequenceNumber = readIntOrNull(body.sequenceNumber);
  const supersedes = readIntOrNull(body.supersedes);

  // Schema checks of the CIP-0185 common schema. A document that fails them is
  // still shown, but evaluate never treats it as verified.
  const schemaProblems: string[] = [];
  if (jsonLdValue(root.hashAlgorithm) !== 'blake2b-256') schemaProblems.push('hashAlgorithm must be "blake2b-256"');
  if (!isPositiveInteger(jsonLdValue(body.sequenceNumber))) schemaProblems.push('sequenceNumber must be a positive integer');
  if (body.supersedes !== undefined && !isPositiveInteger(jsonLdValue(body.supersedes))) {
    schemaProblems.push('supersedes must be a positive integer');
  }
  if (!rawUpdateType) schemaProblems.push('updateType is missing');
  if (typeof jsonLdValue(body.updateContext) !== 'string' || !String(jsonLdValue(body.updateContext)).trim()) {
    schemaProblems.push('updateContext is missing');
  }
  if (schemaProblems.length > 0) {
    extractWarnings.push({
      code: 'invalid-document',
      message: `Document does not follow the CIP-0185 schema: ${schemaProblems.join(', ')}.`,
    });
  }

  const rawContext = sanitizeExternalMultiline(
    readStringOrNull(body.updateContext) ?? '',
    ADDENDUM_CONTEXT_READ_MAX,
  );
  const updateContextHtml = rawContext ? renderMarkdown(rawContext) : null;

  const bindingStatements = extractBindingStatements(body.bindingStatements);
  const references = extractReferences(body.references);
  const comment =
    sanitizeExternalMultiline(readStringOrNull(body.comment) ?? '', ADDENDUM_COMMENT_MAX) || null;
  const externalUpdates = extractExternalUpdates(body.externalUpdates);

  return {
    docType,
    signedGovActionId,
    actionMatch,
    updateType: rawUpdateType,
    sequenceNumber,
    supersedes,
    updateContextHtml,
    bindingStatements,
    references,
    comment,
    externalUpdates,
    extractWarnings,
  };
}
