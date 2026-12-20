// The protocol parameter archive: one entry per parameter page. A registry of
// its own because PARAM_REGISTRY holds the Conway payload keys only, while the
// archive also covers the retired parameters and the protocol version. The
// tests keep the two in step (fields and group). Slugs are fixed, never
// derived, so a renamed ledger key never moves a page.
import { DREP_THRESHOLD_FIELDS, POOL_THRESHOLD_FIELDS } from '../governance/paramLog.js';

export type Role = 'holder' | 'drep' | 'spo' | 'builder';
export type EffectKind = 'fee' | 'refScript' | 'minUtxo' | 'deposit' | 'reward' | 'rewardNoHistory' | 'saturation' | 'epochs' | 'sentence';
export type ArchiveGroup = 'Network' | 'Economic' | 'Technical' | 'Governance' | 'Protocol';

export interface ArchiveEntry {
  slug: string;
  /** The camelCase ledger key (the Conway payload key for current parameters). */
  ledgerKey: string;
  /** The epoch_params fields the parameter covers. */
  koiosFields: readonly string[];
  /** PARAM_REGISTRY's group for current parameters, the old group for retired ones. */
  group: ArchiveGroup;
  roles: readonly Role[];
  effect: EffectKind;
  /**
   * One or two plain sentences. Placeholders: {value} is the display-formatted value
   * including its unit (e.g. "5%" or "44 lovelace"), {valueAda} is the value
   * in ada. Templates never add a unit of their own.
   */
  forYou: string;
  /** The protocol major version that removed the parameter, null while it is in use. */
  retiredSinceMajor: number | null;
  /** The constitution's name when it differs from the ledger key. */
  constitutionName: string | null;
  /** The effect series when the effect kind's default does not fit, null for the default. */
  seriesMetric: string | null;
  /** The slug of the parameter that replaced a retired one, null for none. */
  successorSlug: string | null;
  /** What the successor is, closing "Its successor is X, ..." on the retirement event. */
  successorNote: string | null;
  /** The text before and after the predecessor's link under the history. */
  predecessorHistoryNote: LinkedNote | null;
  /** The text before and after the predecessor's link under the effect chart. */
  predecessorChartNote: LinkedNote | null;
}

/** A sentence around one link: the text before it and the text after it. */
export type LinkedNote = readonly [string, string];

type Optional = 'retiredSinceMajor' | 'constitutionName' | 'seriesMetric' | 'successorSlug' | 'successorNote' | 'predecessorHistoryNote' | 'predecessorChartNote';
type Row = Omit<ArchiveEntry, Optional> & Partial<Pick<ArchiveEntry, Optional>>;

const ROWS: readonly Row[] = [
  {
    slug: 'tx-fee-per-byte', ledgerKey: 'txFeePerByte', koiosFields: ['min_fee_a'], group: 'Economic',
    roles: ['holder', 'builder'], effect: 'fee',
    forYou: 'Each byte of a transaction adds {valueAda} to its fee.',
  },
  {
    slug: 'tx-fee-fixed', ledgerKey: 'txFeeFixed', koiosFields: ['min_fee_b'], group: 'Economic',
    roles: ['holder', 'builder'], effect: 'fee',
    forYou: 'Every transaction pays {valueAda} plus a fee per byte.',
  },
  {
    slug: 'min-fee-ref-script-cost-per-byte', ledgerKey: 'minFeeRefScriptCostPerByte', koiosFields: ['min_fee_ref_script_cost_per_byte'], group: 'Economic',
    roles: ['builder'], effect: 'refScript', constitutionName: 'minFeeRefScriptCoinsPerByte',
    forYou: 'A transaction that uses a reference script pays {valueAda} per byte of that script, with a higher rate for large scripts.',
  },
  {
    slug: 'utxo-cost-per-byte', ledgerKey: 'utxoCostPerByte', koiosFields: ['coins_per_utxo_size'], group: 'Economic',
    roles: ['holder', 'builder'], effect: 'minUtxo',
    predecessorHistoryNote: ['Before Alonzo the fixed ', ' set the minimum ada of every output.'],
    predecessorChartNote: [
      'The chart starts with Alonzo, when the minimum became a price for the size of each output (per word until Babbage, per byte since). Before that the fixed ',
      ' set the minimum of every output.',
    ],
    forYou: 'Every output must hold at least {valueAda} for each byte it takes up, and you get it back when the output is spent.',
  },
  {
    slug: 'min-utxo-value', ledgerKey: 'minUTxOValue', koiosFields: ['min_utxo_value'], group: 'Economic',
    roles: ['holder', 'builder'], effect: 'sentence', retiredSinceMajor: 5,
    successorSlug: 'utxo-cost-per-byte', successorNote: 'a price per byte of each output',
    forYou: 'Before Alonzo every output had to hold at least {valueAda}.',
  },
  {
    slug: 'stake-address-deposit', ledgerKey: 'stakeAddressDeposit', koiosFields: ['key_deposit'], group: 'Economic',
    roles: ['holder'], effect: 'deposit',
    forYou: 'Registering a stake address to delegate locks a deposit of {valueAda}, refunded when you deregister it.',
  },
  {
    slug: 'stake-pool-deposit', ledgerKey: 'stakePoolDeposit', koiosFields: ['pool_deposit'], group: 'Economic',
    roles: ['spo'], effect: 'deposit',
    forYou: 'Registering a stake pool locks a deposit of {valueAda}, refunded when the pool retires.',
  },
  {
    slug: 'drep-deposit', ledgerKey: 'dRepDeposit', koiosFields: ['drep_deposit'], group: 'Governance',
    roles: ['drep'], effect: 'deposit',
    forYou: 'Registering as a DRep locks a deposit of {valueAda}, refunded when you retire as a DRep.',
  },
  {
    slug: 'gov-action-deposit', ledgerKey: 'govActionDeposit', koiosFields: ['gov_action_deposit'], group: 'Governance',
    roles: ['holder', 'drep'], effect: 'deposit', constitutionName: 'govDeposit',
    forYou: 'Submitting a governance action locks a deposit of {valueAda}, returned once the action is enacted, expires or is dropped.',
  },
  {
    slug: 'monetary-expansion', ledgerKey: 'monetaryExpansion', koiosFields: ['monetary_expand_rate'], group: 'Economic',
    roles: ['holder', 'spo'], effect: 'reward',
    forYou: 'Each epoch, up to {value} of the remaining reserves is released to fund staking rewards and the treasury.',
  },
  {
    slug: 'treasury-cut', ledgerKey: 'treasuryCut', koiosFields: ['treasury_growth_rate'], group: 'Economic',
    roles: ['holder', 'drep'], effect: 'reward', seriesMetric: 'treasuryPerEpoch',
    forYou: "The treasury takes {value} of each epoch's rewards before stake pools and delegators are paid.",
  },
  {
    slug: 'stake-pool-target-num', ledgerKey: 'stakePoolTargetNum', koiosFields: ['optimal_pool_count'], group: 'Technical',
    roles: ['holder', 'spo'], effect: 'saturation',
    forYou: "The reward formula encourages stake to spread across {value} pools of equal size. Stake above a pool's saturation point earns no extra rewards.",
  },
  {
    slug: 'min-pool-cost', ledgerKey: 'minPoolCost', koiosFields: ['min_pool_cost'], group: 'Economic',
    roles: ['holder', 'spo'], effect: 'rewardNoHistory',
    forYou: 'Each pool must set a fixed cost of at least {valueAda} per epoch. The pool takes it from its rewards before delegators are paid, but never more than it earned.',
  },
  {
    slug: 'pool-pledge-influence', ledgerKey: 'poolPledgeInfluence', koiosFields: ['influence'], group: 'Technical',
    roles: ['spo'], effect: 'rewardNoHistory',
    forYou: 'A pledge influence of {value} gives pools whose owners pledge more a larger share of the rewards.',
  },
  {
    slug: 'pool-retire-max-epoch', ledgerKey: 'poolRetireMaxEpoch', koiosFields: ['max_epoch'], group: 'Technical',
    roles: ['spo'], effect: 'epochs',
    forYou: 'A pool can announce its retirement at most {value} ahead.',
  },
  {
    slug: 'max-block-body-size', ledgerKey: 'maxBlockBodySize', koiosFields: ['max_block_size'], group: 'Network',
    roles: ['spo', 'builder'], effect: 'sentence',
    forYou: 'A block can carry at most {value} of transactions.',
  },
  {
    slug: 'max-tx-size', ledgerKey: 'maxTxSize', koiosFields: ['max_tx_size'], group: 'Network',
    roles: ['builder'], effect: 'sentence',
    forYou: 'A single transaction can be at most {value} in size.',
  },
  {
    slug: 'max-block-header-size', ledgerKey: 'maxBlockHeaderSize', koiosFields: ['max_bh_size'], group: 'Network',
    roles: ['spo'], effect: 'sentence',
    forYou: 'A block header can be at most {value} in size.',
  },
  {
    slug: 'max-value-size', ledgerKey: 'maxValueSize', koiosFields: ['max_val_size'], group: 'Network',
    roles: ['builder'], effect: 'sentence',
    forYou: 'The ada and tokens in one output can take up at most {value}.',
  },
  {
    slug: 'max-tx-execution-units', ledgerKey: 'maxTxExecutionUnits', koiosFields: ['max_tx_ex_mem', 'max_tx_ex_steps'], group: 'Network',
    roles: ['builder'], effect: 'sentence',
    forYou: 'The scripts in one transaction can use at most {value}.',
  },
  {
    slug: 'max-block-execution-units', ledgerKey: 'maxBlockExecutionUnits', koiosFields: ['max_block_ex_mem', 'max_block_ex_steps'], group: 'Network',
    roles: ['spo', 'builder'], effect: 'sentence',
    forYou: 'All scripts in one block together can use at most {value}.',
  },
  {
    slug: 'execution-unit-prices', ledgerKey: 'executionUnitPrices', koiosFields: ['price_mem', 'price_step'], group: 'Economic',
    roles: ['builder'], effect: 'sentence',
    forYou: 'Running Plutus scripts costs {value}.',
  },
  {
    slug: 'max-collateral-inputs', ledgerKey: 'maxCollateralInputs', koiosFields: ['max_collateral_inputs'], group: 'Network',
    roles: ['builder'], effect: 'sentence',
    forYou: 'A script transaction can name at most {value} inputs as collateral.',
  },
  {
    slug: 'collateral-percentage', ledgerKey: 'collateralPercentage', koiosFields: ['collateral_percent'], group: 'Technical',
    roles: ['builder'], effect: 'sentence',
    forYou: 'A script transaction must put up collateral of {value} of its fee, which it loses only if a script fails.',
  },
  {
    slug: 'cost-models', ledgerKey: 'costModels', koiosFields: ['cost_models'], group: 'Technical',
    roles: ['builder'], effect: 'sentence',
    forYou: 'Cost models assign memory units and CPU steps to each Plutus operation. These values determine script fees.',
  },
  {
    slug: 'gov-action-lifetime', ledgerKey: 'govActionLifetime', koiosFields: ['gov_action_lifetime'], group: 'Governance',
    roles: ['holder', 'drep'], effect: 'epochs',
    forYou: 'A governance action can be voted on for {value} before it expires.',
  },
  {
    slug: 'drep-activity', ledgerKey: 'dRepActivity', koiosFields: ['drep_activity'], group: 'Governance',
    roles: ['drep'], effect: 'epochs',
    forYou: 'A DRep becomes inactive after {value} with open actions and no vote or registration update. The stake delegated to them stops counting until they do either again.',
  },
  {
    slug: 'committee-min-size', ledgerKey: 'committeeMinSize', koiosFields: ['committee_min_size'], group: 'Governance',
    roles: ['drep'], effect: 'sentence',
    forYou: 'The constitutional committee needs at least {value} active members to approve governance actions.',
  },
  {
    slug: 'committee-max-term-length', ledgerKey: 'committeeMaxTermLength', koiosFields: ['committee_max_term_length'], group: 'Governance',
    roles: ['drep'], effect: 'epochs',
    forYou: 'A constitutional committee member can be elected for at most {value} at a time.',
  },
  {
    slug: 'drep-voting-thresholds', ledgerKey: 'dRepVotingThresholds', koiosFields: DREP_THRESHOLD_FIELDS, group: 'Governance',
    roles: ['drep'], effect: 'sentence',
    forYou: 'Each threshold sets the share of active DRep stake that must vote yes on one type of governance action.',
  },
  {
    slug: 'pool-voting-thresholds', ledgerKey: 'poolVotingThresholds', koiosFields: POOL_THRESHOLD_FIELDS, group: 'Governance',
    roles: ['spo'], effect: 'sentence',
    forYou: 'Each threshold sets the share of pool voting stake needed to approve a particular type of governance action.',
  },
  {
    slug: 'decentralisation-param', ledgerKey: 'decentralisationParam', koiosFields: ['decentralisation'], group: 'Technical',
    roles: ['spo'], effect: 'sentence', retiredSinceMajor: 7,
    forYou: 'It set the share of blocks made by federated core nodes until stake pools made every block.',
  },
  {
    slug: 'protocol-version', ledgerKey: 'protocolVersion', koiosFields: ['protocol_major', 'protocol_minor'], group: 'Protocol',
    roles: ['holder', 'drep', 'spo', 'builder'], effect: 'sentence',
    forYou: 'The network runs protocol version {value}. Each increase in the major version number is a hard fork.',
  },
];

export const ARCHIVE: readonly ArchiveEntry[] = ROWS.map((row) => ({
  ...row,
  retiredSinceMajor: row.retiredSinceMajor ?? null,
  constitutionName: row.constitutionName ?? null,
  seriesMetric: row.seriesMetric ?? null,
  successorSlug: row.successorSlug ?? null,
  successorNote: row.successorNote ?? null,
  predecessorHistoryNote: row.predecessorHistoryNote ?? null,
  predecessorChartNote: row.predecessorChartNote ?? null,
}));

/**
 * The ledger keys of the Conway security group: changes to them need the
 * stake pools' vote as well as the DReps' and the committee's.
 */
export const SECURITY_GROUP: ReadonlySet<string> = new Set([
  'maxBlockBodySize',
  'maxTxSize',
  'maxBlockHeaderSize',
  'maxValueSize',
  'maxBlockExecutionUnits',
  'txFeePerByte',
  'txFeeFixed',
  'utxoCostPerByte',
  'govActionDeposit',
  'minFeeRefScriptCostPerByte',
]);

const BY_SLUG = new Map(ARCHIVE.map((e) => [e.slug, e]));

export function archiveBySlug(slug: string): ArchiveEntry | null {
  return BY_SLUG.get(slug) ?? null;
}

const BY_SUCCESSOR = new Map(ARCHIVE.flatMap((e) => (e.successorSlug === null ? [] : [[e.successorSlug, e] as const])));

/** The retired parameter the entry replaced, or null. */
export function archivePredecessor(entry: Pick<ArchiveEntry, 'slug'>): ArchiveEntry | null {
  return BY_SUCCESSOR.get(entry.slug) ?? null;
}

/** The parameter that replaced a retired entry, or null. */
export function archiveSuccessor(entry: Pick<ArchiveEntry, 'successorSlug'>): ArchiveEntry | null {
  return entry.successorSlug === null ? null : archiveBySlug(entry.successorSlug);
}

const BY_LEDGER_KEY = new Map(ARCHIVE.map((e) => [e.ledgerKey, e]));

/** The entry of a ledger key (the Conway name, old payload names are resolved by the caller), or null. */
export function archiveByLedgerKey(ledgerKey: string): ArchiveEntry | null {
  return BY_LEDGER_KEY.get(ledgerKey) ?? null;
}

/** The overview page of the archive. */
export const ARCHIVE_INDEX_PATH = '/protocol-parameters/';

/** The page of one parameter. */
export const archivePath = (slug: string): string => `${ARCHIVE_INDEX_PATH}${slug}/`;

/** The overview and every parameter page, for the sitemap. */
export function archivePaths(): string[] {
  return [ARCHIVE_INDEX_PATH, ...ARCHIVE.map((e) => archivePath(e.slug))];
}
