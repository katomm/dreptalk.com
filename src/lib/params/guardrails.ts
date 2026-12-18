// The constitution's guardrails on the updatable protocol parameters, keyed by
// ledger key. Transcribed from the parameter sections of the constitution's
// guardrails appendix (economic, network, technical/security and governance
// parameters, voting thresholds included). Bounds are in the units of
// paramDefs.ts: ratios as rationals, amounts in lovelace, sizes in bytes,
// periods in epochs.
//
// Binding: 'y' is checked by the guardrails script, 'x' is not checkable,
// '~' is checkable in principle but the script lacks the data (history,
// other parameters). Where the constitution's text and the deployed script
// differ, the entry follows the script (the constitution says the deployed
// version prevails) and a comment names the difference.
//
// Leaf module: imports nothing but the rational type, so paramDefs.ts can read
// its bounds from here.
import { compareRational, type Rational } from '../format/rational.js';

export type GuardrailKind = 'min' | 'max' | 'notZero' | 'notNegative' | 'noDecrease' | 'text';

export interface Guardrail {
  /** The constitution's guardrail ID, e.g. TC-02. */
  id: string;
  kind: GuardrailKind;
  /** The bound of a min or max rule, null for every other kind. */
  bound: Rational | null;
  /** The epoch_params field of a sub-value the rule applies to, null for the whole parameter. */
  subField: string | null;
  /** The rule as the constitution words it. */
  text: string;
  binding: 'y' | 'x' | '~';
}

const r = (n: bigint, d = 1n): Rational => ({ n, d });

type Binding = Guardrail['binding'];

const min = (id: string, bound: Rational, text: string, binding: Binding = 'y', subField: string | null = null): Guardrail => ({
  id, kind: 'min', bound, subField, text, binding,
});
const max = (id: string, bound: Rational, text: string, binding: Binding = 'y', subField: string | null = null): Guardrail => ({
  id, kind: 'max', bound, subField, text, binding,
});
const rule = (id: string, kind: 'notZero' | 'notNegative' | 'noDecrease' | 'text', text: string, binding: Binding, subField: string | null = null): Guardrail => ({
  id, kind, bound: null, subField, text, binding,
});

// Rules of the network parameter section that apply to each of its parameters.
const NETWORK_RULES: readonly Guardrail[] = [
  rule('NETWORK-01', 'text', 'No individual network parameter should change more than once per two epochs.', 'x'),
  rule('NETWORK-02', 'text', 'Only one network parameter should be changed per epoch unless they are directly correlated, e.g., per-transaction and per-block memory unit limits.', 'x'),
];

const TX_FEE_RULES: readonly Guardrail[] = [
  rule('TFGEN-01', 'text', 'To maintain a consistent level of protection against denial-of-service attacks, txFeeFixed and txFeePerByte should be adjusted whenever Plutus Execution prices are adjusted (executionUnitPrices[steps/memory]).', 'x'),
  rule('TFGEN-02', 'text', 'Any changes to txFeeFixed or txFeePerByte must consider the implications of reducing the cost of a denial-of-service attack or increasing the maximum transaction fee so that it becomes impossible to construct a transaction.', 'x'),
];

const MEM_RULES = (scope: 'tx' | 'block'): readonly Guardrail[] => {
  const mem = scope === 'tx' ? 'max_tx_ex_mem' : 'max_block_ex_mem';
  return [rule('MEU-M-01', 'text', 'maxBlockExecutionUnits[memory] must not be less than maxTxExecutionUnits[memory].', '~', mem)];
};
const STEPS_RULES = (scope: 'tx' | 'block'): readonly Guardrail[] => {
  const steps = scope === 'tx' ? 'max_tx_ex_steps' : 'max_block_ex_steps';
  return [rule('MEU-S-01', 'text', 'maxBlockExecutionUnits[steps] must not be less than maxTxExecutionUnits[steps].', '~', steps)];
};

// Voting thresholds: every sub-field gets VT-GEN-01 plus the range of its action type.
const PCT = (p: bigint): Rational => r(p, 100n);
const VT_GEN_01 = 'All thresholds must be greater than 50% and less than or equal to 100%.';
const VT_RANGES = {
  'VT-GEN-02a': { lo: 51n, hi: 75n, text: 'Economic, network and technical/security parameter thresholds must be in the range 51% to 75%.' },
  'VT-GEN-03': { lo: 75n, hi: 90n, text: 'Governance parameter thresholds must be in the range 75% to 90%.' },
  'VT-HF-01': { lo: 51n, hi: 80n, text: '"Hard Fork Initiation" action thresholds must be in the range 51% to 80%.' },
  'VT-CON-01': { lo: 65n, hi: 90n, text: '"New Constitution" action thresholds must be in the range 65% to 90%.' },
  'VT-CC-01': { lo: 51n, hi: 90n, text: '"Update Committee" action thresholds must be in the range 51% to 90%.' },
  'VT-NC-01': { lo: 51n, hi: 75n, text: '"No Confidence" action thresholds must be in the range 51% to 75%.' },
} as const;
type VtRange = keyof typeof VT_RANGES;

function thresholdRails(subField: string, range: VtRange | null): Guardrail[] {
  // VT-GEN-01 asks for more than 50%. The deployed script checks at least 50%,
  // so the bound is inclusive here. Every sub-field with a range rule has a
  // higher minimum anyway.
  const rails = [min('VT-GEN-01', PCT(50n), VT_GEN_01, 'y', subField), max('VT-GEN-01', PCT(100n), VT_GEN_01, 'y', subField)];
  if (range) {
    const { lo, hi, text } = VT_RANGES[range];
    rails.push(min(range, PCT(lo), text, 'y', subField), max(range, PCT(hi), text, 'y', subField));
  }
  return rails;
}

// Retired parameters and the protocol version have no entry.
export const GUARDRAILS: Readonly<Partial<Record<string, readonly Guardrail[]>>> = {
  // Economic parameters.
  txFeePerByte: [
    min('TFPB-01', r(30n), 'txFeePerByte must not be lower than 30 (0.000030 ada). This protects against low-cost denial of service attacks.'),
    max('TFPB-02', r(1000n), 'txFeePerByte must not exceed 1,000 (0.001 ada). This ensures that transactions can be paid for.'),
    rule('TFPB-03', 'notNegative', 'txFeePerByte must not be negative.', 'y'),
    ...TX_FEE_RULES,
  ],
  txFeeFixed: [
    min('TFF-01', r(100_000n), 'txFeeFixed must not be lower than 100,000 (0.1 ada). This protects against low-cost denial of service attacks.'),
    max('TFF-02', r(10_000_000n), 'txFeeFixed must not exceed 10,000,000 (10 ada). This ensures that transactions can be paid for.'),
    rule('TFF-03', 'notNegative', 'txFeeFixed must not be negative.', 'y'),
    ...TX_FEE_RULES,
  ],
  utxoCostPerByte: [
    min('UCPB-01', r(3000n), 'utxoCostPerByte must not be lower than 3,000 (0.003 ada).'),
    max('UCPB-02', r(6500n), 'utxoCostPerByte must not exceed 6,500 (0.0065 ada).'),
    rule('UCPB-03', 'notZero', 'utxoCostPerByte must not be zero.', 'y'),
    rule('UCPB-04', 'notNegative', 'utxoCostPerByte must not be negative.', 'y'),
    rule('UCPB-05a', 'text', 'Changes should account for the acceptable cost of attack, the acceptable time for an attack, the acceptable memory configuration for full node users, the sizes of UTxOs and the current total node memory usage.', 'x'),
  ],
  stakeAddressDeposit: [
    min('SAD-01', r(1_000_000n), 'stakeAddressDeposit must not be lower than 1,000,000 (1 ada).'),
    max('SAD-02', r(5_000_000n), 'stakeAddressDeposit must not exceed 5,000,000 (5 ada).'),
    rule('SAD-03', 'notNegative', 'stakeAddressDeposit must not be negative.', 'y'),
  ],
  stakePoolDeposit: [
    min('SPD-01', r(250_000_000n), 'stakePoolDeposit must not be lower than 250,000,000 (250 ada).'),
    max('SPD-02', r(500_000_000n), 'stakePoolDeposit must not exceed 500,000,000 (500 ada).'),
    rule('SPD-03', 'notNegative', 'stakePoolDeposit must not be negative.', 'y'),
  ],
  minPoolCost: [
    rule('MPC-01', 'notNegative', 'minPoolCost must not be negative.', 'y'),
    max('MPC-02', r(500_000_000n), 'minPoolCost must not exceed 500,000,000 (500 ada).'),
    rule('MPC-03', 'text', 'minPoolCost should be set in line with the economic cost for operating a pool.', 'x'),
  ],
  treasuryCut: [
    min('TC-01', r(1n, 10n), 'treasuryCut must not be lower than 0.1 (10%).'),
    max('TC-02', r(3n, 10n), 'treasuryCut must not exceed 0.3 (30%).'),
    rule('TC-03', 'notNegative', 'treasuryCut must not be negative.', 'y'),
    max('TC-04', r(1n), 'treasuryCut must not exceed 1.0 (100%).'),
    rule('TC-05', 'text', 'treasuryCut must not be changed more than once in any 36 epoch period (approximately 6 months).', '~'),
  ],
  monetaryExpansion: [
    max('ME-01', r(5n, 1000n), 'monetaryExpansion must not exceed 0.005.'),
    min('ME-02', r(1n, 1000n), 'monetaryExpansion must not be lower than 0.001.'),
    rule('ME-03', 'notNegative', 'monetaryExpansion must not be negative.', 'y'),
    rule('ME-04', 'text', 'monetaryExpansion should not be varied by more than +/- 10% in any 73-epoch period (approximately 12 months).', 'x'),
    rule('ME-05', 'text', 'monetaryExpansion should not be changed more than once in any 36-epoch period (approximately 6 months).', 'x'),
  ],
  executionUnitPrices: [
    max('EIUP-PS-01', r(2000n, 10_000_000n), 'executionUnitPrices[priceSteps] must not exceed 2,000 / 10,000,000.', 'y', 'price_step'),
    min('EIUP-PS-02', r(500n, 10_000_000n), 'executionUnitPrices[priceSteps] must not be lower than 500 / 10,000,000.', 'y', 'price_step'),
    max('EIUP-PM-01', r(2000n, 10_000n), 'executionUnitPrices[priceMemory] must not exceed 2,000 / 10,000.', 'y', 'price_mem'),
    min('EIUP-PM-02', r(400n, 10_000n), 'executionUnitPrices[priceMemory] must not be lower than 400 / 10,000.', 'y', 'price_mem'),
    rule('EIUP-GEN-01', 'text', 'The execution prices must be set so that the cost of executing a transaction with maximum CPU steps is similar to the cost of a maximum sized non-script transaction and the cost of executing a transaction with maximum memory units is similar to the cost of a maximum sized non-script transaction.', 'x'),
    rule('EIUP-GEN-02', 'text', 'The execution prices should be adjusted whenever transaction fees are adjusted (txFeeFixed/txFeePerByte). The goal is to ensure that the processing delay is similar for "full" transactions, regardless of their type.', 'x'),
  ],
  minFeeRefScriptCostPerByte: [
    max('MFRS-01', r(1000n), 'minFeeRefScriptCoinsPerByte must not exceed 1,000 (0.001 ada). This ensures that transactions can be paid for.'),
    rule('MFRS-02', 'notNegative', 'minFeeRefScriptCoinsPerByte must not be negative.', 'y'),
    rule('MFRS-03', 'text', 'To maintain a consistent level of protection against denial-of-service attacks, minFeeRefScriptCoinsPerByte should be adjusted whenever Plutus Execution prices are adjusted (executionUnitPrices[steps/memory]) and whenever txFeeFixed is adjusted.', 'x'),
    rule('MFRS-04', 'text', 'Any changes to minFeeRefScriptCoinsPerByte must consider the implications of reducing the cost of a denial-of-service attack or increasing the maximum transaction fee.', 'x'),
  ],

  // Network parameters.
  maxBlockBodySize: [
    max('MBBS-01', r(122_880n), 'maxBlockBodySize must not exceed 122,880 bytes (120KB).'),
    min('MBBS-02', r(24_576n), 'maxBlockBodySize must not be lower than 24,576 bytes (24KB).'),
    // The exception for exceptional circumstances keeps this one a text rule.
    rule('MBBS-03a', 'text', 'maxBlockBodySize must not be decreased, other than in exceptional circumstances where there are potential problems with security, performance, functionality or long-term sustainability.', 'x'),
    rule('MBBS-04', 'text', 'maxBlockBodySize must be large enough to include at least one transaction (that is, maxBlockBodySize must be at least maxTxSize).', '~'),
    rule('MBBS-05', 'text', 'maxBlockBodySize should be changed by at most 10,240 bytes (10KB) per epoch (5 days), and preferably by 8,192 bytes (8KB) or less per epoch.', 'x'),
    rule('MBBS-06', 'text', 'The block size should not induce an additional Transmission Control Protocol (TCP) round trip. Any increase beyond this must be backed by performance analysis, simulation and benchmarking.', 'x'),
    rule('MBBS-07', 'text', 'The impact of any change to maxBlockBodySize must be confirmed by detailed benchmarking/simulation and not exceed the requirements of the block diffusion/propagation time budgets. Any increase to maxBlockBodySize must also consider future requirements for Plutus script execution (maxBlockExecutionUnits[steps]) against the total block diffusion target of 3s with 95% block propagation within 5s. The limit on maximum block size may be increased in the future if this is supported by benchmarking and monitoring results.', 'x'),
    ...NETWORK_RULES,
  ],
  maxTxSize: [
    max('MTS-01', r(32_768n), 'maxTxSize must not exceed 32,768 bytes (32KB).'),
    rule('MTS-02', 'notNegative', 'maxTxSize must not be negative.', 'y'),
    rule('MTS-03', 'noDecrease', 'maxTxSize must not be decreased.', '~'),
    rule('MTS-04', 'text', 'maxTxSize must not exceed maxBlockBodySize.', '~'),
    rule('MTS-05', 'text', 'maxTxSize should not be increased by more than 2,560 bytes (2.5KB) in any epoch, and preferably should be increased by 2,048 bytes (2KB) or less per epoch.', 'x'),
    rule('MTS-06', 'text', 'maxTxSize should not exceed 1/4 of the block size.', 'x'),
    ...NETWORK_RULES,
  ],
  maxTxExecutionUnits: [
    max('MTEU-M-01', r(40_000_000n), 'maxTxExecutionUnits[memory] must not exceed 40,000,000 units.', 'y', 'max_tx_ex_mem'),
    rule('MTEU-M-02', 'notNegative', 'maxTxExecutionUnits[memory] must not be negative.', 'y', 'max_tx_ex_mem'),
    rule('MTEU-M-03', 'noDecrease', 'maxTxExecutionUnits[memory] must not be decreased.', '~', 'max_tx_ex_mem'),
    rule('MTEU-M-04', 'text', 'maxTxExecutionUnits[memory] should not be increased by more than 2,500,000 units in any epoch.', 'x', 'max_tx_ex_mem'),
    ...MEM_RULES('tx'),
    max('MTEU-S-01', r(15_000_000_000n), 'maxTxExecutionUnits[steps] must not exceed 15,000,000,000 (15Bn) units.', 'y', 'max_tx_ex_steps'),
    rule('MTEU-S-02', 'notNegative', 'maxTxExecutionUnits[steps] must not be negative.', 'y', 'max_tx_ex_steps'),
    rule('MTEU-S-03', 'noDecrease', 'maxTxExecutionUnits[steps] must not be decreased.', '~', 'max_tx_ex_steps'),
    rule('MTEU-S-04', 'text', 'maxTxExecutionUnits[steps] should not be increased by more than 500,000,000 (500M) units in any epoch (5 days).', 'x', 'max_tx_ex_steps'),
    ...STEPS_RULES('tx'),
    ...NETWORK_RULES,
  ],
  maxBlockExecutionUnits: [
    max('MBEU-M-01', r(120_000_000n), 'maxBlockExecutionUnits[memory] must not exceed 120,000,000 units.', 'y', 'max_block_ex_mem'),
    rule('MBEU-M-02', 'notNegative', 'maxBlockExecutionUnits[memory] must not be negative.', 'y', 'max_block_ex_mem'),
    rule('MBEU-M-03', 'text', 'maxBlockExecutionUnits[memory] should not be changed (increased or decreased) by more than 10,000,000 units in ANY epoch.', 'x', 'max_block_ex_mem'),
    rule('MBEU-M-04a', 'text', 'The impact of any change to maxBlockExecutionUnits[memory] must be confirmed by detailed benchmarking/simulation and not exceed the requirements of the block diffusion/propagation time budgets, as also impacted by maxBlockExecutionUnits[steps] and maxBlockBodySize. Any increase must also consider previously agreed future requirements for the total block size (maxBlockBodySize) measured against the total block diffusion target of 3s with 95% block propagation within 5s. Future Plutus performance improvements may allow the per-block memory limit to be increased, but must be balanced against the overall diffusion limits as specified in the previous sentence, and future requirements.', 'x', 'max_block_ex_mem'),
    ...MEM_RULES('block'),
    max('MBEU-S-01', r(40_000_000_000n), 'maxBlockExecutionUnits[steps] must not exceed 40,000,000,000 (40Bn) units.', 'y', 'max_block_ex_steps'),
    rule('MBEU-S-02', 'notNegative', 'maxBlockExecutionUnits[steps] must not be negative.', 'y', 'max_block_ex_steps'),
    rule('MBEU-S-03', 'text', 'maxBlockExecutionUnits[steps] should not be changed (increased or decreased) by more than 2,000,000,000 (2Bn) units in any epoch (5 days).', 'x', 'max_block_ex_steps'),
    rule('MBEU-S-04a', 'text', 'The impact of the change to maxBlockExecutionUnits[steps] must be confirmed by detailed benchmarking/simulation and not exceed the requirements of the block diffusion/propagation time budgets, as also impacted by maxBlockExecutionUnits[memory] and maxBlockBodySize. Any increase must also consider previously identified future requirements for the total block size (maxBlockBodySize) measured against the total block diffusion target of 3s with 95% block propagation within 5s. Future Plutus performance improvements may allow the per-block step limit to be increased, but must be balanced against the overall diffusion limits as specified in the previous sentence, and future requirements.', 'x', 'max_block_ex_steps'),
    ...STEPS_RULES('block'),
    ...NETWORK_RULES,
  ],
  maxBlockHeaderSize: [
    max('MBHS-01', r(5000n), 'maxBlockHeaderSize must not exceed 5,000 bytes.'),
    rule('MBHS-02', 'notNegative', 'maxBlockHeaderSize must not be negative.', 'y'),
    rule('MBHS-03', 'text', 'maxBlockHeaderSize must be large enough for the largest valid header.', 'x'),
    rule('MBHS-04', 'text', 'maxBlockHeaderSize should only normally be increased if the protocol changes.', 'x'),
    rule('MBHS-05', 'text', "maxBlockHeaderSize should be within TCP's initial congestion window (3 or 10 MTUs).", 'x'),
    ...NETWORK_RULES,
  ],

  // Technical/security parameters.
  stakePoolTargetNum: [
    min('SPTN-01', r(250n), 'stakePoolTargetNum must not be lower than 250.'),
    max('SPTN-02', r(2000n), 'stakePoolTargetNum must not exceed 2,000.'),
    rule('SPTN-03', 'notNegative', 'stakePoolTargetNum must not be negative.', 'y'),
    rule('SPTN-04', 'notZero', 'stakePoolTargetNum must not be zero.', 'y'),
  ],
  poolPledgeInfluence: [
    min('PPI-01', r(1n, 10n), 'poolPledgeInfluence must not be lower than 0.1.'),
    max('PPI-02', r(1n), 'poolPledgeInfluence must not exceed 1.0.'),
    rule('PPI-03', 'notNegative', 'poolPledgeInfluence must not be negative.', 'y'),
    rule('PPI-04', 'text', 'poolPledgeInfluence should not vary by more than +/- 10% in any 18-epoch period (approximately 3 months).', 'x'),
  ],
  poolRetireMaxEpoch: [
    rule('PRME-01', 'notNegative', 'poolRetireMaxEpoch must not be negative.', 'y'),
    min('PRME-02', r(1n), 'poolRetireMaxEpoch should not be lower than 1.', 'x'),
  ],
  collateralPercentage: [
    min('CP-01', r(100n), 'collateralPercentage must not be lower than 100.'),
    max('CP-02', r(200n), 'collateralPercentage must not exceed 200.'),
    rule('CP-03', 'notNegative', 'collateralPercentage must not be negative.', 'y'),
    rule('CP-04', 'notZero', 'collateralPercentage must not be zero.', 'y'),
  ],
  maxCollateralInputs: [min('MCI-01', r(1n), 'maxCollateralInputs must not be lower than 1.')],
  maxValueSize: [
    max('MVS-01', r(12_288n), 'maxValueSize must not exceed 12,288 bytes (12KB).'),
    rule('MVS-02', 'notNegative', 'maxValueSize must not be negative.', 'y'),
    rule('MVS-03', 'text', 'maxValueSize must be less than maxTxSize.', '~'),
    rule('MVS-04', 'noDecrease', 'maxValueSize must not be reduced.', '~'),
    rule('MVS-05', 'text', 'maxValueSize must be large enough to allow sensible outputs (e.g. any existing on-chain output or anticipated outputs that could be produced by new ledger rules).', 'x'),
  ],
  costModels: [
    rule('PCM-01', 'text', 'Cost model values must be set by benchmarking on a reference architecture.', 'x'),
    rule('PCM-02', 'text', 'The cost model must be updated if new primitives are introduced or a new Plutus language version is added.', 'x'),
    rule('PCM-03a', 'text', 'Cost model values should not normally be negative. Negative values must be justified against the underlying cost model for the associated primitives.', '~'),
    rule('PCM-04', 'text', 'A cost model must be supplied for each Plutus language version that the protocol supports.', '~'),
  ],

  // Governance parameters.
  govActionDeposit: [
    rule('GD-01', 'notNegative', 'govDeposit must not be negative.', 'y'),
    min('GD-02', r(1_000_000n), 'govDeposit must not be lower than 1,000,000 (1 ada).'),
    max('GD-03a', r(10_000_000_000_000n), 'govDeposit must not exceed 10,000,000,000,000 (10 million ada).'),
    rule('GD-04', 'text', 'govDeposit should be adjusted in line with fiat changes.', 'x'),
  ],
  dRepDeposit: [
    rule('DRD-01', 'notNegative', 'dRepDeposit must not be negative.', 'y'),
    min('DRD-02', r(1_000_000n), 'dRepDeposit must not be lower than 1,000,000 (1 ada).'),
    max('DRD-03', r(100_000_000_000n), 'dRepDeposit must not exceed 100,000,000,000 (100,000 ada).'),
    rule('DRD-04', 'text', 'dRepDeposit should be adjusted in line with fiat changes.', 'x'),
  ],
  dRepActivity: [
    min('DRA-01', r(13n), 'dRepActivity must not be lower than 13 epochs (65 days).'),
    max('DRA-02', r(37n), 'dRepActivity must not exceed 37 epochs (185 days).'),
    rule('DRA-03', 'notNegative', 'dRepActivity must not be negative.', 'y'),
    rule('DRA-04', 'text', 'dRepActivity must be greater than govActionLifetime.', '~'),
    rule('DRA-05', 'text', 'dRepActivity should be calculated in human terms (60 days, etc.).', 'x'),
  ],
  dRepVotingThresholds: [
    ...thresholdRails('dvt_motion_no_confidence', 'VT-NC-01'),
    ...thresholdRails('dvt_committee_normal', 'VT-CC-01'),
    ...thresholdRails('dvt_committee_no_confidence', 'VT-CC-01'),
    ...thresholdRails('dvt_update_to_constitution', 'VT-CON-01'),
    ...thresholdRails('dvt_hard_fork_initiation', 'VT-HF-01'),
    ...thresholdRails('dvt_p_p_network_group', 'VT-GEN-02a'),
    ...thresholdRails('dvt_p_p_economic_group', 'VT-GEN-02a'),
    ...thresholdRails('dvt_p_p_technical_group', 'VT-GEN-02a'),
    ...thresholdRails('dvt_p_p_gov_group', 'VT-GEN-03'),
    ...thresholdRails('dvt_treasury_withdrawal', null),
  ],
  poolVotingThresholds: [
    ...thresholdRails('pvt_motion_no_confidence', 'VT-NC-01'),
    ...thresholdRails('pvt_committee_normal', 'VT-CC-01'),
    ...thresholdRails('pvt_committee_no_confidence', 'VT-CC-01'),
    ...thresholdRails('pvt_hard_fork_initiation', 'VT-HF-01'),
    // The deployed script checks only VT-GEN-01 on this sub-field, the
    // threshold PARAM-03a relies on for "more than 50%".
    ...thresholdRails('pvtpp_security_group', null),
  ],
  govActionLifetime: [
    min('GAL-01', r(1n), 'govActionLifetime must not be lower than 1 epoch (5 days).'),
    min('GAL-03', r(2n), 'govActionLifetime should not be lower than 2 epochs (10 days).', 'x'),
    max('GAL-02', r(15n), 'govActionLifetime must not exceed 15 epochs (75 days).'),
    rule('GAL-04', 'text', 'govActionLifetime should be calibrated in human terms (e.g., 30 days, two weeks), to allow sufficient time for voting etc. to take place.', 'x'),
    rule('GAL-05', 'text', 'govActionLifetime must be less than dRepActivity.', '~'),
  ],
  committeeMaxTermLength: [
    rule('CMTL-01a', 'notZero', 'committeeMaxTermLength must not be zero.', 'y'),
    rule('CMTL-02a', 'notNegative', 'committeeMaxTermLength must not be negative.', 'y'),
    min('CMTL-03a', r(18n), 'committeeMaxTermLength must not be lower than 18 epochs (90 days, or approximately 3 months).'),
    max('CMTL-04a', r(293n), 'committeeMaxTermLength must not exceed 293 epochs (approximately 4 years).'),
    max('CMTL-05a', r(220n), 'committeeMaxTermLength should not exceed 220 epochs (approximately 3 years).', 'x'),
  ],
  committeeMinSize: [
    rule('CMS-01', 'notNegative', 'committeeMinSize must not be negative.', 'y'),
    min('CMS-02', r(3n), 'committeeMinSize must not be lower than 3.'),
    max('CMS-03', r(10n), 'committeeMinSize must not exceed 10.'),
  ],
};

const ZERO: Rational = { n: 0n, d: 1n };

/**
 * The numeric limits of a parameter or one of its sub-values: the
 * intersection of the (y) rules. "Not negative" counts as a minimum of zero.
 * "Not zero" leaves the limits alone (every such parameter has a higher
 * minimum). noDecrease is set by a checkable or (~) "must not be decreased"
 * rule. Without a sub-field only the rules on the whole parameter apply.
 * A parameter without rails has no limits.
 */
export function effectiveLimits(
  rails: readonly Guardrail[] | undefined,
  subField?: string | null,
): { min: Rational | null; max: Rational | null; noDecrease: boolean } {
  let lo: Rational | null = null;
  let hi: Rational | null = null;
  let noDecrease = false;
  for (const g of rails ?? []) {
    if (g.subField !== null && g.subField !== (subField ?? null)) continue;
    if (g.kind === 'noDecrease' && g.binding !== 'x') noDecrease = true;
    if (g.binding !== 'y') continue;
    const bound = g.kind === 'notNegative' ? ZERO : g.bound;
    if ((g.kind === 'min' || g.kind === 'notNegative') && bound && (!lo || compareRational(bound, lo) > 0)) lo = bound;
    if (g.kind === 'max' && bound && (!hi || compareRational(bound, hi) < 0)) hi = bound;
  }
  return { min: lo, max: hi, noDecrease };
}
