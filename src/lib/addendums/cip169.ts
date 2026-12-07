import type { CardanoNetwork } from '../config/network.js';
import {
  decodeOnchainChanges,
  lineagePredecessor,
  parseConstitutionScriptHash,
  parseHardForkVersion,
  parseProposalPolicyHash,
  recipientKeyToBech32,
  treasuryEntries,
} from '../governance/onchain.js';
import { isRecord } from '../util/isRecord.js';

const KOIOS_TYPE_TO_CIP116_TAG: Record<string, string> = {
  InfoAction: 'info_action',
  ParameterChange: 'parameter_change_action',
  HardForkInitiation: 'hard_fork_initiation_action',
  TreasuryWithdrawals: 'treasury_withdrawals_action',
  NoConfidence: 'no_confidence',
  UpdateCommittee: 'update_committee',
  NewCommittee: 'update_committee',
  NewConstitution: 'new_constitution',
  UpdateConstitution: 'new_constitution',
};

function normStr(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(Math.trunc(v));
  if (typeof v === 'string') return v.trim();
  return null;
}

function normHex(v: unknown): string | null {
  return typeof v === 'string' ? v.trim().toLowerCase() : null;
}

/**
 * Checks CIP-0169 `body.onChain` on an original governance action's metadata
 * document against the actual on-chain proposal procedure.
 *
 * CIP-0185 requirement:
 * "If the original metadata carries a CIP-0169 `onChain` property that does not
 * match the on-chain action, its author signatures may have been copied from
 * another proposal. Tooling SHOULD warn about the mismatch next to every
 * update for that action."
 */
export function checkCip169OnChainMatch(
  originalDoc: unknown,
  action: {
    type: string;
    deposit: string | null;
    returnAddress: string | null;
    onchainPayload: string | null;
  },
  network: CardanoNetwork,
): { mismatch: boolean; reason: string | null } {
  if (!isRecord(originalDoc) || !isRecord(originalDoc.body)) {
    return { mismatch: false, reason: null };
  }
  const onChain = originalDoc.body.onChain;
  if (onChain === undefined || onChain === null) {
    return { mismatch: false, reason: null };
  }
  if (!isRecord(onChain)) {
    return { mismatch: true, reason: 'Original metadata body.onChain is malformed.' };
  }
  // CIP-0169 forbids the self-referential ProposalProcedure.anchor.
  if ('anchor' in onChain && onChain.anchor !== undefined) {
    return {
      mismatch: true,
      reason: 'Original metadata body.onChain includes a forbidden self-referential anchor.',
    };
  }

  const deposit = normStr(onChain.deposit);
  if (action.deposit && deposit !== null && deposit !== action.deposit) {
    return {
      mismatch: true,
      reason: 'Original metadata body.onChain deposit does not match the on-chain action.',
    };
  }

  const rewardAccount =
    typeof onChain.reward_account === 'string' ? onChain.reward_account.trim().toLowerCase() : null;
  if (
    action.returnAddress &&
    rewardAccount !== null &&
    rewardAccount !== action.returnAddress.toLowerCase()
  ) {
    return {
      mismatch: true,
      reason:
        'Original metadata body.onChain reward_account does not match the on-chain deposit return account.',
    };
  }

  const govAction = isRecord(onChain.gov_action) ? onChain.gov_action : null;
  if (!govAction || typeof govAction.tag !== 'string') {
    return { mismatch: true, reason: 'Original metadata body.onChain is missing gov_action.tag.' };
  }
  const expectedTag = KOIOS_TYPE_TO_CIP116_TAG[action.type];
  if (expectedTag && govAction.tag !== expectedTag) {
    return {
      mismatch: true,
      reason: `Original metadata body.onChain action tag (${govAction.tag}) does not match ${action.type}.`,
    };
  }

  if (!action.onchainPayload) {
    return { mismatch: false, reason: null };
  }

  let rawPayload: unknown = null;
  try {
    rawPayload = JSON.parse(action.onchainPayload);
  } catch {
    return { mismatch: false, reason: null };
  }

  // Check predecessor pointer if both declare one.
  const actualPrev = lineagePredecessor(action.onchainPayload);
  if ('gov_action_id' in govAction && govAction.gov_action_id !== undefined) {
    if (govAction.gov_action_id === null) {
      if (actualPrev !== null) {
        return {
          mismatch: true,
          reason:
            'Original metadata body.onChain predecessor gov_action_id does not match on-chain action.',
        };
      }
    } else if (isRecord(govAction.gov_action_id)) {
      const tx = normHex(govAction.gov_action_id.transaction_id);
      const ix = govAction.gov_action_id.gov_action_index;
      if (!tx || typeof ix !== 'number' || `${tx}#${ix}` !== actualPrev) {
        return {
          mismatch: true,
          reason:
            'Original metadata body.onChain predecessor gov_action_id does not match on-chain action.',
        };
      }
    }
  }

  if (govAction.tag === 'treasury_withdrawals_action') {
    const expectedPolicy = parseProposalPolicyHash(rawPayload);
    const onChainPolicy = govAction.policy_hash == null ? null : normHex(govAction.policy_hash);
    if (expectedPolicy.kind === 'hash' && onChainPolicy !== expectedPolicy.hex) {
      return {
        mismatch: true,
        reason:
          'Original metadata body.onChain policy_hash does not match on-chain treasury withdrawal.',
      };
    }
    if (expectedPolicy.kind === 'none' && onChainPolicy !== null) {
      return {
        mismatch: true,
        reason:
          'Original metadata body.onChain specifies a policy_hash where the on-chain action has none.',
      };
    }

    const rewards = Array.isArray(govAction.rewards) ? govAction.rewards : [];
    const expectedEntries = treasuryEntries(rawPayload).map(e => ({
      addr: e.key ? recipientKeyToBech32(e.key, network).toLowerCase() : '',
      coin: e.lovelace.toString(),
    }));
    const actualSorted = expectedEntries.map(e => `${e.addr}:${e.coin}`).sort();
    const metaSorted = rewards
      .map(r => {
        if (!isRecord(r)) return 'invalid';
        const key = typeof r.key === 'string' ? r.key.trim().toLowerCase() : '';
        const val = normStr(r.value) ?? '';
        return `${key}:${val}`;
      })
      .sort();
    if (
      actualSorted.length !== metaSorted.length ||
      actualSorted.some((v, i) => v !== metaSorted[i])
    ) {
      return {
        mismatch: true,
        reason:
          'Original metadata body.onChain treasury recipients or amounts do not match the on-chain action.',
      };
    }
  } else if (govAction.tag === 'hard_fork_initiation_action') {
    const actualVer = parseHardForkVersion(rawPayload);
    const pv = isRecord(govAction.protocol_version) ? govAction.protocol_version : null;
    if (actualVer && pv && (pv.major !== actualVer.major || (pv.minor ?? 0) !== actualVer.minor)) {
      return {
        mismatch: true,
        reason:
          'Original metadata body.onChain protocol_version does not match the on-chain action.',
      };
    }
  } else if (govAction.tag === 'new_constitution') {
    const constObj = isRecord(govAction.constitution) ? govAction.constitution : null;
    const decoded = decodeOnchainChanges(action.onchainPayload, null, network);
    if (constObj && decoded?.kind === 'constitution') {
      const anchor = isRecord(constObj.anchor) ? constObj.anchor : null;
      const url = typeof anchor?.url === 'string' ? anchor.url : null;
      const dataHash = normHex(anchor?.data_hash);
      if (
        (decoded.anchorUrl && url && decoded.anchorUrl !== url) ||
        (decoded.dataHash && dataHash && decoded.dataHash.toLowerCase() !== dataHash)
      ) {
        return {
          mismatch: true,
          reason:
            'Original metadata body.onChain constitution anchor does not match the on-chain action.',
        };
      }
      const script = parseConstitutionScriptHash(rawPayload);
      const metaScript = constObj.script_hash == null ? null : normHex(constObj.script_hash);
      if (script.kind === 'hash' && metaScript !== script.hex) {
        return {
          mismatch: true,
          reason:
            'Original metadata body.onChain constitution script_hash does not match the on-chain action.',
        };
      }
      if (script.kind === 'none' && metaScript !== null) {
        return {
          mismatch: true,
          reason:
            'Original metadata body.onChain constitution script_hash is present where on-chain action has none.',
        };
      }
    }
  }

  return { mismatch: false, reason: null };
}
