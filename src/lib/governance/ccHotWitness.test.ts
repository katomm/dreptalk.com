import { describe, it, expect } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex } from '../crypto/hex.js';
import { CC_WITNESS_ERROR_TEXT, checkCcWitness, keyHashOf, readCcWitness } from './ccHotWitness.js';

const SECRET = new Uint8Array(32).fill(7);
const VKEY = bytesToHex(ed25519.getPublicKey(SECRET));
const BODY = 'ab'.repeat(32);
const SIG = bytesToHex(ed25519.sign(Buffer.from(BODY, 'hex'), SECRET));
const HOT = keyHashOf(VKEY);

const signerJson = (sig = SIG, pub = VKEY) => JSON.stringify({ workMode: 'sign', signature: sig, publicKey: pub });
const cliEnvelope = (sig = SIG, pub = VKEY) =>
  JSON.stringify({ type: 'TxWitness ConwayEra', description: 'Key Witness ShelleyEra', cborHex: `8200825820${pub}5840${sig}` });

describe('readCcWitness', () => {
  it('reads cardano-signer JSON', () => {
    expect(readCcWitness(signerJson())).toEqual({ vkeyHex: VKEY, signatureHex: SIG });
  });

  it('tolerates a CBOR wrapped public key from cardano-signer', () => {
    expect(readCcWitness(signerJson(SIG, `5820${VKEY}`))).toEqual({ vkeyHex: VKEY, signatureHex: SIG });
  });

  it('reads a cardano-cli witness text envelope', () => {
    expect(readCcWitness(cliEnvelope())).toEqual({ vkeyHex: VKEY, signatureHex: SIG });
  });

  it('rejects anything else', () => {
    expect(readCcWitness('not json')).toBeNull();
    expect(readCcWitness(JSON.stringify({ signature: 'zz', publicKey: VKEY }))).toBeNull();
    expect(readCcWitness(JSON.stringify({ type: 'TxWitness ConwayEra', cborHex: '8201' }))).toBeNull();
    expect(readCcWitness(JSON.stringify({ type: 'Tx ConwayEra', cborHex: `8200825820${VKEY}5840${SIG}` }))).toBeNull();
    expect(readCcWitness('x'.repeat(5000))).toBeNull();
  });
});

describe('checkCcWitness', () => {
  it('accepts a signature of the body hash by the seat hot key, in both forms', () => {
    for (const input of [signerJson(), cliEnvelope()]) {
      const r = checkCcWitness({ input, bodyHashHex: BODY, hotKeyHashHex: HOT });
      expect(r).toEqual({ ok: true, witness: { keyHashHex: HOT, vkeyHex: VKEY, signatureHex: SIG } });
    }
  });

  it('rejects a key that is not the seat hot key', () => {
    expect(checkCcWitness({ input: signerJson(), bodyHashHex: BODY, hotKeyHashHex: 'cd'.repeat(28) })).toEqual({ ok: false, reason: 'wrong key' });
  });

  it('rejects a signature over another body hash', () => {
    expect(checkCcWitness({ input: signerJson(), bodyHashHex: 'cd'.repeat(32), hotKeyHashHex: HOT })).toEqual({ ok: false, reason: 'bad signature' });
  });

  it('refuses a paste that contains a secret key', () => {
    const leaked = JSON.stringify({ signature: SIG, publicKey: VKEY, secretKey: '00'.repeat(32) });
    expect(readCcWitness(leaked)).toBeNull();
    expect(checkCcWitness({ input: leaked, bodyHashHex: BODY, hotKeyHashHex: HOT })).toEqual({ ok: false, reason: 'secret key' });
  });

  it('rejects unreadable input', () => {
    expect(checkCcWitness({ input: '{}', bodyHashHex: BODY, hotKeyHashHex: HOT })).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('has a message for every failure, free of dashes and semicolons', () => {
    for (const text of Object.values(CC_WITNESS_ERROR_TEXT)) expect(text).not.toMatch(/[–—;]/);
  });
});
