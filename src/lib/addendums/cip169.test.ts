import { describe, expect, it } from 'vitest';
import { resolveNetwork } from '../config/network.js';
import { encodeBech32 } from '../crypto/bech32.js';
import { hexToBytes } from '../crypto/hex.js';
import { checkCip169OnChainMatch } from './cip169.js';

const RETURN_KEY_HEX = '11'.repeat(28);
const RETURN_ADDR_PREPROD = encodeBech32(
  'stake_test',
  new Uint8Array([0xe0, ...hexToBytes(RETURN_KEY_HEX)]),
);
const RECIPIENT_KEY_HEX = '22'.repeat(28);
const RECIPIENT_ADDR_PREPROD = encodeBech32(
  'stake_test',
  new Uint8Array([0xe0, ...hexToBytes(RECIPIENT_KEY_HEX)]),
);
const POLICY_HEX = 'aa'.repeat(28);
const CONST_HASH = 'bb'.repeat(32);

describe('checkCip169OnChainMatch', () => {
  it('returns mismatch: false when body.onChain is absent', () => {
    const res = checkCip169OnChainMatch(
      { body: { title: 'Just CIP-108' } },
      {
        type: 'InfoAction',
        deposit: '1000000000',
        returnAddress: RETURN_ADDR_PREPROD,
        onchainPayload: null,
      },
      'preprod',
    );
    expect(res).toEqual({ mismatch: false, reason: null });
  });

  it('flags forbidden self-referential anchor, deposit mismatch, reward_account mismatch, and wrong action tag', () => {
    const baseAction = {
      type: 'InfoAction',
      deposit: '1000000000',
      returnAddress: RETURN_ADDR_PREPROD,
      onchainPayload: JSON.stringify({ tag: 'InfoAction', contents: [] }),
    };

    expect(
      checkCip169OnChainMatch(
        {
          body: {
            onChain: {
              anchor: { url: 'ipfs://x', dataHash: '00'.repeat(32) },
              gov_action: { tag: 'info_action' },
            },
          },
        },
        baseAction,
        'preprod',
      ).mismatch,
    ).toBe(true);

    expect(
      checkCip169OnChainMatch(
        { body: { onChain: { deposit: '500000000', gov_action: { tag: 'info_action' } } } },
        baseAction,
        'preprod',
      ).mismatch,
    ).toBe(true);

    expect(
      checkCip169OnChainMatch(
        {
          body: {
            onChain: { reward_account: RECIPIENT_ADDR_PREPROD, gov_action: { tag: 'info_action' } },
          },
        },
        baseAction,
        'preprod',
      ).mismatch,
    ).toBe(true);

    expect(
      checkCip169OnChainMatch(
        { body: { onChain: { gov_action: { tag: 'treasury_withdrawals_action' } } } },
        baseAction,
        'preprod',
      ).mismatch,
    ).toBe(true);
  });

  it('validates TreasuryWithdrawals recipients, amounts, and policy_hash', () => {
    const payload = JSON.stringify({
      tag: 'TreasuryWithdrawals',
      contents: [[[{ credential: { keyHash: RECIPIENT_KEY_HEX } }, 250000000]], POLICY_HEX],
    });
    const action = {
      type: 'TreasuryWithdrawals',
      deposit: '1000000000',
      returnAddress: RETURN_ADDR_PREPROD,
      onchainPayload: payload,
    };

    const ok = checkCip169OnChainMatch(
      {
        body: {
          onChain: {
            deposit: '1000000000',
            reward_account: RETURN_ADDR_PREPROD,
            gov_action: {
              tag: 'treasury_withdrawals_action',
              policy_hash: POLICY_HEX,
              rewards: [{ key: RECIPIENT_ADDR_PREPROD, value: '250000000' }],
            },
          },
        },
      },
      action,
      'preprod',
    );
    expect(ok).toEqual({ mismatch: false, reason: null });

    const amountMismatch = checkCip169OnChainMatch(
      {
        body: {
          onChain: {
            deposit: '1000000000',
            reward_account: RETURN_ADDR_PREPROD,
            gov_action: {
              tag: 'treasury_withdrawals_action',
              policy_hash: POLICY_HEX,
              rewards: [{ key: RECIPIENT_ADDR_PREPROD, value: '999999999' }],
            },
          },
        },
      },
      action,
      'preprod',
    );
    expect(amountMismatch.mismatch).toBe(true);
  });

  it('validates HardForkInitiation version, predecessor, and NewConstitution anchor/script', () => {
    const prevTx = 'cc'.repeat(32);
    const hfAction = {
      type: 'HardForkInitiation',
      deposit: '1000000000',
      returnAddress: RETURN_ADDR_PREPROD,
      onchainPayload: JSON.stringify({
        tag: 'HardForkInitiation',
        contents: [
          { txId: prevTx, govActionIx: 1 },
          { major: 10, minor: 1 },
        ],
      }),
    };
    expect(
      checkCip169OnChainMatch(
        {
          body: {
            onChain: {
              gov_action: {
                tag: 'hard_fork_initiation_action',
                gov_action_id: { transaction_id: prevTx, gov_action_index: 1 },
                protocol_version: { major: 10, minor: 1 },
              },
            },
          },
        },
        hfAction,
        'preprod',
      ),
    ).toEqual({ mismatch: false, reason: null });

    expect(
      checkCip169OnChainMatch(
        {
          body: {
            onChain: {
              gov_action: {
                tag: 'hard_fork_initiation_action',
                gov_action_id: null,
                protocol_version: { major: 10, minor: 1 },
              },
            },
          },
        },
        hfAction,
        'preprod',
      ).mismatch,
    ).toBe(true);

    const constAction = {
      type: 'NewConstitution',
      deposit: String(resolveNetwork('preprod').networkId === 0 ? 1000000000 : 1000000000),
      returnAddress: RETURN_ADDR_PREPROD,
      onchainPayload: JSON.stringify({
        tag: 'NewConstitution',
        contents: [
          null,
          { anchor: { url: 'ipfs://const', dataHash: CONST_HASH }, script: POLICY_HEX },
        ],
      }),
    };
    expect(
      checkCip169OnChainMatch(
        {
          body: {
            onChain: {
              gov_action: {
                tag: 'new_constitution',
                gov_action_id: null,
                constitution: {
                  anchor: { url: 'ipfs://const', data_hash: 'ff'.repeat(32) },
                  script_hash: POLICY_HEX,
                },
              },
            },
          },
        },
        constAction,
        'preprod',
      ).mismatch,
    ).toBe(true);
  });
});
