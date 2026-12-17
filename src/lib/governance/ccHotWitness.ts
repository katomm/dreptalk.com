// The committee member's signature on a CC vote, made offline with the hot key
// (no CIP-30 wallet can sign with it). Two forms are accepted:
//
// - cardano-signer: `sign --data-hex <body hash> --secret-key cc-hot.skey --json`
//   prints { "signature": <64 bytes hex>, "publicKey": <32 bytes hex> }.
// - cardano-cli: `conway transaction witness` writes a text envelope
//   { "type": "TxWitness ConwayEra", "cborHex": "8200825820<vkey>5840<sig>" }.
//
// Pure. The signature is checked against the body hash of the transaction
// DRepTalk built, and the key against the seat's hot credential, before
// anything is submitted. The ledger checks again on submit.
import { ed25519 } from '@noble/curves/ed25519.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { bytesToHex, hexToBytes } from '../crypto/hex.js';
import type { ParsedWitness } from './multisigWitness.js';

const HEX = /^[0-9a-f]+$/;
const MAX_INPUT = 4096;

export type CcWitnessError =
  | 'secret key'
  | 'unreadable'
  | 'wrong key'
  | 'bad signature';

function strip(hex: string, prefix: string, len: number): string | null {
  const h = hex.trim().toLowerCase();
  if (!HEX.test(h)) return null;
  if (h.length === len) return h;
  if (h.length === len + prefix.length && h.startsWith(prefix)) return h.slice(prefix.length);
  return null;
}

/**
 * Reads the pasted output into a public key and a signature, or null when it
 * is neither of the two accepted forms.
 */
export function readCcWitness(input: string): { vkeyHex: string; signatureHex: string } | null {
  if (input.length > MAX_INPUT) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(input.trim());
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  // Older cardano-signer versions put the secret key into --json-extended
  // output. Never accept, keep or forward a paste that carries one.
  if ('secretKey' in o) return null;

  if (typeof o.signature === 'string' && typeof o.publicKey === 'string') {
    // cardano-signer prints raw hex. A CBOR wrapped key (5820...) is tolerated.
    const vkeyHex = strip(o.publicKey, '5820', 64);
    const signatureHex = strip(o.signature, '5840', 128);
    return vkeyHex && signatureHex ? { vkeyHex, signatureHex } : null;
  }

  if (typeof o.cborHex === 'string' && typeof o.type === 'string' && /witness/i.test(o.type)) {
    // [0, [vkey, signature]]: 82 00 82 5820 <32 bytes> 5840 <64 bytes>
    const m = o.cborHex.trim().toLowerCase().match(/^8200825820([0-9a-f]{64})5840([0-9a-f]{128})$/);
    return m ? { vkeyHex: m[1], signatureHex: m[2] } : null;
  }
  return null;
}

/** blake2b-224 of a verification key, the key hash a credential names. */
export function keyHashOf(vkeyHex: string): string {
  return bytesToHex(blake2b(hexToBytes(vkeyHex), { dkLen: 28 }));
}

/**
 * Checks a pasted member signature against the transaction body hash and the
 * seat's hot key hash.
 */
export function checkCcWitness(args: {
  input: string;
  bodyHashHex: string;
  hotKeyHashHex: string;
}): { ok: true; witness: ParsedWitness } | { ok: false; reason: CcWitnessError } {
  if (/secretKey/i.test(args.input)) return { ok: false, reason: 'secret key' };
  const read = readCcWitness(args.input);
  if (!read) return { ok: false, reason: 'unreadable' };
  const keyHashHex = keyHashOf(read.vkeyHex);
  if (keyHashHex !== args.hotKeyHashHex.toLowerCase()) return { ok: false, reason: 'wrong key' };
  let valid = false;
  try {
    valid = ed25519.verify(hexToBytes(read.signatureHex), hexToBytes(args.bodyHashHex), hexToBytes(read.vkeyHex));
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'bad signature' };
  return { ok: true, witness: { keyHashHex, vkeyHex: read.vkeyHex, signatureHex: read.signatureHex } };
}

/** What to tell the member for each failure. */
export const CC_WITNESS_ERROR_TEXT: Record<CcWitnessError, string> = {
  'secret key': 'This output contains your secret key. Do not paste it anywhere. Run cardano-signer with --json instead of --json-extended and paste that output.',
  unreadable: 'This is not a signature DRepTalk can read. Paste the whole JSON from cardano-signer, or the witness file from cardano-cli.',
  'wrong key': 'This signature was made with a different key than the hot key of the selected seat.',
  'bad signature': 'The signature does not match this transaction. Sign the body hash shown above, it changes when you build again.',
};
