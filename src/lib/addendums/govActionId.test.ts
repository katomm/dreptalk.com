import { describe, expect, it } from 'vitest';
import { encodeBech32 } from '../crypto/bech32.js';
import { hexToBytes } from '../crypto/hex.js';
import {
  decodeGovActionId,
  encodeGovActionId,
  parseActionKey,
  rewardKeyHashFromStakeAddress,
  toActionKey,
} from './govActionId.js';

const OFFICIAL_GOV_ACTION_ID =
  'gov_action1g4rurffw7f7neduyc0e6p0c259tqpm59j6fknwsfgk7dsns068esqxgylar';
const ZERO_TX = '00'.repeat(32);

describe('CIP-0129 governanceActionId encoding', () => {
  it('decodes the official CIP-0185 vector governanceActionId', () => {
    const decoded = decodeGovActionId(OFFICIAL_GOV_ACTION_ID);
    expect(decoded).not.toBeNull();
    expect(decoded?.txHash).toHaveLength(64);
    expect(decoded?.index).toBe(0);
    expect(encodeGovActionId(decoded!.txHash, decoded!.index)).toBe(OFFICIAL_GOV_ACTION_ID);
  });

  it('round-trips txHash + index for 0, 1, 255, 256, and 65535', () => {
    const txHash = 'ab'.repeat(32);
    for (const index of [0, 1, 255, 256, 65535]) {
      const encoded = encodeGovActionId(txHash, index);
      expect(encoded.startsWith('gov_action1')).toBe(true);
      expect(decodeGovActionId(encoded)).toEqual({ txHash, index });
    }
  });

  it('rejects uppercase, wrong prefixes, bad payload lengths, and non-minimal index bytes', () => {
    expect(decodeGovActionId(OFFICIAL_GOV_ACTION_ID.toUpperCase())).toBeNull();
    expect(
      decodeGovActionId('drep1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'),
    ).toBeNull();
    expect(decodeGovActionId('not-bech32')).toBeNull();

    // Only 32 bytes (missing index) -> rejected.
    expect(decodeGovActionId(encodeBech32('gov_action', hexToBytes(ZERO_TX)))).toBeNull();

    // Non-minimal big-endian index (leading 0x00 followed by 0x01) -> rejected.
    const nonMinimal = new Uint8Array([...hexToBytes(ZERO_TX), 0x00, 0x01]);
    expect(decodeGovActionId(encodeBech32('gov_action', nonMinimal))).toBeNull();
  });

  it('parses and formats DRepTalk action keys cleanly', () => {
    const tx = 'CD'.repeat(32);
    expect(toActionKey(tx, 3)).toBe(`${'cd'.repeat(32)}#3`);
    expect(parseActionKey(`${'CD'.repeat(32)}#12`)).toEqual({ txHash: 'cd'.repeat(32), index: 12 });
    expect(parseActionKey('invalid#0')).toBeNull();
    expect(parseActionKey(`${'ab'.repeat(32)}#-1`)).toBeNull();
  });
});

describe('rewardKeyHashFromStakeAddress', () => {
  it('extracts key hashes for key-credential reward addresses (0xe0/0xe1) and rejects scripts (0xf0/0xf1)', () => {
    const cred = hexToBytes('11'.repeat(28));
    const preprodKeyAddr = encodeBech32('stake_test', new Uint8Array([0xe0, ...cred]));
    const mainnetKeyAddr = encodeBech32('stake', new Uint8Array([0xe1, ...cred]));
    const preprodScriptAddr = encodeBech32('stake_test', new Uint8Array([0xf0, ...cred]));
    const mainnetScriptAddr = encodeBech32('stake', new Uint8Array([0xf1, ...cred]));

    expect(rewardKeyHashFromStakeAddress(preprodKeyAddr)).toBe('11'.repeat(28));
    expect(rewardKeyHashFromStakeAddress(mainnetKeyAddr)).toBe('11'.repeat(28));
    expect(rewardKeyHashFromStakeAddress(preprodScriptAddr)).toBeNull();
    expect(rewardKeyHashFromStakeAddress(mainnetScriptAddr)).toBeNull();
    expect(rewardKeyHashFromStakeAddress(null)).toBeNull();
    expect(rewardKeyHashFromStakeAddress('not-a-stake-address')).toBeNull();
  });
});
