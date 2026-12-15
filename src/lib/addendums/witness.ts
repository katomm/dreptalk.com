import { decodeCoseKeyPubKey, verifyCoseSign1 } from '../auth/cose.js';
import { keyHashMatchesAddress } from '../cardano/identity.js';
import { verifyEd25519 } from '../crypto/ed25519.js';
import { bytesToHex, HEX_64_SOURCE, hexToBytes } from '../crypto/hex.js';
import { jsonLdValue } from '../governance/metadata.js';
import { isRecord } from '../util/isRecord.js';
import { sanitizeExternalText } from '../validation/input.js';
import { ADDENDUM_AUTHOR_NAME_READ_MAX, ADDENDUM_MAX_WITNESSES } from './constants.js';
import type { VerifiedDocumentSigner } from './types.js';

const HEX_64_CI_RE = new RegExp(`^${HEX_64_SOURCE}$`, 'i');

function parseBodyHashBytes(bodyHashHex: string): Uint8Array | null {
  try {
    const bytes = hexToBytes(bodyHashHex);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

function readJsonLdString(v: unknown): string {
  const unwrapped = jsonLdValue(v);
  return typeof unwrapped === 'string' ? unwrapped.trim() : '';
}

/**
 * Extracts the raw 32-byte Ed25519 public key from a CIP-0100 witness
 * `publicKey` field:
 * - `ed25519`: raw 32-byte hex (64 hex chars)
 * - `CIP-0008`: either raw 32-byte hex (64 hex chars) or a CBOR-encoded COSE_Key
 */
export function extractEd25519PubKey(
  rawPubKeyHex: string,
  algorithm: 'ed25519' | 'CIP-0008',
): Uint8Array | null {
  const hex = rawPubKeyHex.trim();
  if (!hex || hex.length > 4096) return null;
  if (HEX_64_CI_RE.test(hex)) {
    try {
      const bytes = hexToBytes(hex);
      return bytes.length === 32 ? bytes : null;
    } catch {
      return null;
    }
  }
  if (algorithm === 'CIP-0008') {
    const decoded = decodeCoseKeyPubKey(hex);
    return decoded.ok ? decoded.pubKey : null;
  }
  return null;
}

/**
 * Verifies every witness in a CIP-0100 / CIP-0108 / CIP-0185 `authors` array
 * against the 32-byte canonical body hash `bodyHashHex`.
 *
 * Returns deduplicated valid signers keyed by lowercase 32-byte Ed25519 public
 * key hex (so keys match regardless of `ed25519` vs `CIP-0008` algorithm) plus
 * counts of invalid/total witness entries.
 */
export async function verifyCip100Witnesses(
  authorsRaw: unknown,
  bodyHashHex: string,
): Promise<{
  validSigners: VerifiedDocumentSigner[];
  invalidCount: number;
  totalCount: number;
  /** True when entries beyond ADDENDUM_MAX_WITNESSES were not checked. */
  truncated: boolean;
}> {
  const bodyHashBytes = parseBodyHashBytes(bodyHashHex);
  if (!bodyHashBytes || !Array.isArray(authorsRaw)) {
    return { validSigners: [], invalidCount: 0, totalCount: 0, truncated: false };
  }

  const entries = authorsRaw.slice(0, ADDENDUM_MAX_WITNESSES);
  const truncated = authorsRaw.length > entries.length;
  const byPubKey = new Map<string, VerifiedDocumentSigner>();
  // Unchecked entries count as invalid: a witness nobody verified must never
  // let a document pass as signed only by the keys that were checked.
  let invalidCount = authorsRaw.length - entries.length;

  for (const entry of entries) {
    if (!isRecord(entry)) {
      invalidCount++;
      continue;
    }
    const name =
      sanitizeExternalText(readJsonLdString(entry.name), ADDENDUM_AUTHOR_NAME_READ_MAX) || null;
    const witness = entry.witness;
    if (!isRecord(witness)) {
      invalidCount++;
      continue;
    }
    const alg = readJsonLdString(witness.witnessAlgorithm);
    const pubKeyHexRaw = readJsonLdString(witness.publicKey);
    const sigHexRaw = readJsonLdString(witness.signature);

    if (
      (alg !== 'ed25519' && alg !== 'CIP-0008') ||
      !pubKeyHexRaw ||
      !sigHexRaw ||
      sigHexRaw.length > 16_384
    ) {
      invalidCount++;
      continue;
    }

    const pubKey = extractEd25519PubKey(pubKeyHexRaw, alg);
    if (!pubKey) {
      invalidCount++;
      continue;
    }

    let ok = false;
    if (alg === 'ed25519') {
      try {
        const sigBytes = hexToBytes(sigHexRaw);
        if (sigBytes.length === 64) {
          const res = await verifyEd25519(sigBytes, bodyHashBytes, pubKey);
          ok = res.ok;
        }
      } catch {
        ok = false;
      }
    } else {
      const res = await verifyCoseSign1({
        signatureHex: sigHexRaw,
        publicKey: pubKey,
        expectedPayloadBytes: bodyHashBytes,
        // CIP-0108 witnesses come from CIP-30 signData, which never hashes the payload.
        allowHashed: false,
      });
      ok = res.ok;
    }

    if (!ok) {
      invalidCount++;
      continue;
    }

    const pubKeyHex = bytesToHex(pubKey);
    const existing = byPubKey.get(pubKeyHex);
    if (!existing) {
      byPubKey.set(pubKeyHex, { pubKeyHex, name, witnessAlgorithm: alg });
    } else if (!existing.name && name) {
      existing.name = name;
    }
  }

  return {
    validSigners: [...byPubKey.values()],
    invalidCount,
    totalCount: authorsRaw.length,
    truncated,
  };
}

/**
 * Verifies a browser wallet CIP-30 `signData` witness produced during addendum
 * publishing. Accepts reward addresses (0xe0/0xe1) and CIP-95 DRep credential
 * addresses (0x60/0x61 or bare 28-byte hash), enforcing key-hash binding and
 * network tag matching when the address carries one.
 */
export async function verifyPublishedAddendumWitness(input: {
  keyHex: string;
  signatureHex: string;
  bodyHashHex: string;
  expectedNetworkId: number;
}): Promise<{ ok: true; publicKeyHex: string } | { ok: false; reason: string }> {
  const bodyHashBytes = parseBodyHashBytes(input.bodyHashHex);
  if (!bodyHashBytes) return { ok: false, reason: 'bodyHashHex must be 32 bytes' };

  const decoded = decodeCoseKeyPubKey(input.keyHex);
  if (!decoded.ok) return { ok: false, reason: decoded.reason };
  const pubKey = decoded.pubKey;

  const res = await verifyCoseSign1({
    signatureHex: input.signatureHex,
    publicKey: pubKey,
    expectedPayloadBytes: bodyHashBytes,
    allowHashed: false,
  });
  if (!res.ok || !res.addressBytes) {
    return { ok: false, reason: res.reason ?? 'invalid witness signature' };
  }
  if (!keyHashMatchesAddress(pubKey, res.addressBytes)) {
    return { ok: false, reason: 'witness key does not match protected header address' };
  }
  if (res.addressBytes.length === 29 || res.addressBytes.length === 57) {
    const netTag = res.addressBytes[0] & 0x0f;
    if (netTag !== input.expectedNetworkId) {
      return { ok: false, reason: 'witness address network tag mismatch' };
    }
  }
  return { ok: true, publicKeyHex: bytesToHex(pubKey) };
}
