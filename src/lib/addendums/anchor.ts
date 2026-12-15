import { HEX_64_SOURCE } from '../crypto/hex.js';
import { REFERENCE_URI_MAX } from '../governance/infoActionLimits.js';
import { isRecord } from '../util/isRecord.js';
import { CIP185_ANCHOR_TYPE, MAX_ANCHOR_URI_CHUNK_BYTES } from './constants.js';
import { toActionKey } from './govActionId.js';

const HEX_64_CI_RE = new RegExp(`^${HEX_64_SOURCE}$`, 'i');
const TEXT_ENCODER = new TextEncoder();

export interface ParsedUpdateAnchor {
  txHash: string;
  index: number;
  gaId: string;
  dataHash: string;
  uri: string;
}

/**
 * Splits a URI into chunks of at most 64 UTF-8 bytes so the Cardano ledger
 * accepts the label 1694 metadata array without splitting multi-byte codepoints.
 */
export function chunkUriForMetadata(uri: string): string[] {
  if (!uri) throw new Error('URI must not be empty');
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of uri) {
    const chBytes = TEXT_ENCODER.encode(ch).length;
    if (chBytes > MAX_ANCHOR_URI_CHUNK_BYTES) {
      throw new Error('Single codepoint exceeds 64-byte metadata limit');
    }
    if (currentBytes + chBytes > MAX_ANCHOR_URI_CHUNK_BYTES) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Parses and validates an on-chain label 1694 `GovernanceActionUpdateAnchor`
 * metadatum object. Returns null for any other label 1694 document or malformed
 * anchor.
 */
export function parseUpdateAnchorMetadata(meta1694: unknown): ParsedUpdateAnchor | null {
  if (!isRecord(meta1694)) return null;
  if (meta1694['@type'] !== CIP185_ANCHOR_TYPE) return null;

  const rawTxHash = meta1694.txHash;
  const rawIndex = meta1694.index;
  const rawDataHash = meta1694.dataHash;
  const rawUri = meta1694.uri;

  if (typeof rawTxHash !== 'string' || !HEX_64_CI_RE.test(rawTxHash)) return null;
  if (typeof rawIndex !== 'number' || !Number.isSafeInteger(rawIndex) || rawIndex < 0) return null;
  if (typeof rawDataHash !== 'string' || !HEX_64_CI_RE.test(rawDataHash)) return null;
  if (!Array.isArray(rawUri) || rawUri.length === 0) return null;

  let uri = '';
  for (const part of rawUri) {
    if (typeof part !== 'string') return null;
    uri += part;
  }
  const trimmedUri = uri.trim();
  if (!trimmedUri || trimmedUri.length > REFERENCE_URI_MAX) return null;

  const txHash = rawTxHash.toLowerCase();
  const dataHash = rawDataHash.toLowerCase();
  return {
    txHash,
    index: rawIndex,
    gaId: toActionKey(txHash, rawIndex),
    dataHash,
    uri: trimmedUri,
  };
}
