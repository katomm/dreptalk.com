import { decodeBech32, encodeBech32 } from '../crypto/bech32.js';
import { bytesToHex, HEX_64_SOURCE, hexToBytes } from '../crypto/hex.js';

const GOV_ACTION_KEY_RE = new RegExp(`^(${HEX_64_SOURCE})#(\\d+)$`);
const TX_HASH_RE = new RegExp(`^${HEX_64_SOURCE}$`);

export interface DecodedGovActionId {
  txHash: string;
  index: number;
}

/**
 * Decodes a lower-case CIP-0129 governance action identifier (`gov_action1...`)
 * into its 32-byte transaction hash (lowercase hex) and action index. Returns
 * null for mixed/uppercase strings or malformed payloads.
 */
export function decodeGovActionId(bech32Id: string): DecodedGovActionId | null {
  if (!bech32Id || bech32Id !== bech32Id.toLowerCase() || !bech32Id.startsWith('gov_action1')) {
    return null;
  }
  let prefix: string;
  let data: Uint8Array;
  try {
    ({ prefix, data } = decodeBech32(bech32Id));
  } catch {
    return null;
  }
  if (prefix !== 'gov_action' || data.length < 33 || data.length > 36) return null;
  const idxBytes = data.slice(32);
  // Minimal big-endian encoding: a leading 0x00 is only valid for single-byte 0.
  if (idxBytes.length > 1 && idxBytes[0] === 0) return null;
  let index = 0;
  for (const byte of idxBytes) {
    index = index * 256 + byte;
  }
  if (!Number.isSafeInteger(index) || index < 0) return null;
  return {
    txHash: bytesToHex(data.slice(0, 32)),
    index,
  };
}

/**
 * Encodes a transaction hash and non-negative action index into lower-case
 * CIP-0129 `gov_action1...` bech32 form.
 */
export function encodeGovActionId(txHashHex: string, index: number): string {
  const normalized = txHashHex.trim().toLowerCase();
  if (!TX_HASH_RE.test(normalized)) {
    throw new Error('encodeGovActionId: txHashHex must be 64 hex chars');
  }
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) {
    throw new Error('encodeGovActionId: index must be a uint32');
  }
  const idxBytes: number[] = [];
  if (index === 0) {
    idxBytes.push(0);
  } else {
    let n = index;
    while (n > 0) {
      idxBytes.unshift(n & 0xff);
      n = Math.floor(n / 256);
    }
  }
  const txBytes = hexToBytes(normalized);
  const payload = new Uint8Array(32 + idxBytes.length);
  payload.set(txBytes, 0);
  payload.set(idxBytes, 32);
  return encodeBech32('gov_action', payload);
}

/** Canonical DRepTalk action primary key (`<txHash>#<index>`). */
export function toActionKey(txHash: string, index: number): string {
  return `${txHash.trim().toLowerCase()}#${index}`;
}

/** Parses `<64-hex-txHash>#<index>` into `{ txHash, index }`, or null when invalid. */
export function parseActionKey(gaId: string): DecodedGovActionId | null {
  const m = GOV_ACTION_KEY_RE.exec(gaId.trim().toLowerCase());
  if (!m) return null;
  const index = Number(m[2]);
  if (!Number.isSafeInteger(index) || index < 0 || index > 0xffffffff) return null;
  return { txHash: m[1], index };
}

/**
 * Extracts the 28-byte key hash (lowercase hex) from a CIP-19 reward/stake
 * address ONLY when its credential is a key credential (0xe0/0xe1).
 * Script credentials (0xf0/0xf1) and malformed inputs return null, enforcing
 * CIP-0185's rule that script deposit return accounts have no fallback in v1.
 */
export function rewardKeyHashFromStakeAddress(stakeAddr: string | null | undefined): string | null {
  if (!stakeAddr) return null;
  let prefix: string;
  let data: Uint8Array;
  try {
    ({ prefix, data } = decodeBech32(stakeAddr.trim().toLowerCase()));
  } catch {
    return null;
  }
  if ((prefix !== 'stake' && prefix !== 'stake_test') || data.length !== 29) return null;
  if (data[0] >> 4 !== 0b1110) return null;
  return bytesToHex(data.slice(1, 29));
}
