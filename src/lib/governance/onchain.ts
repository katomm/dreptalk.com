// Pure decoder for a governance action's on-chain payload (Koios proposal_description).
// Turns the raw JSON + current epoch params into a display-ready view model.
// No I/O, no DOM; the Astro component renders the result.

import { formatAda } from './view.js';
import { rewardAddressToStakeBech32 } from './stakeAccount.js';
import { HEX_HASH_224_RE, HEX_HASH_256_RE } from '../crypto/hex.js';
import { isRecord } from '../util/isRecord.js';
import { formatLovelaceExact, formatRationalDecimal, formatRationalPercent, rationalFromNumber, reduce, type Rational } from '../format/rational.js';
import type { CardanoNetwork } from '../config/network.js';
import type { ParamGroup, ParamChangeScope } from './thresholds.js';
import { paramListLabel } from './paramDefs.js';

export type Fmt = 'lovelace' | 'lovelacePerByte' | 'ratio' | 'decimal' | 'percent' | 'int' | 'bytes' | 'exUnits' | 'costModels';

export interface ParamMeta {
  snake: string;
  group: string;
  label: string;
  format: Fmt;
}

// camelCase ledger param name → display metadata + the snake_case epoch_params key
// used for old→new. snake '' means "no comparable scalar in epoch_params" (new only).
// Keys follow the Conway JSON names of the Koios payload (the cardano-cli
// protocol-parameters keys in __fixtures__/conwayPParamsKeys.json), older names
// are aliases in PARAM_ALIASES. Unknown keys fall back to a humanized label.
// Labels are sentence case. The six parameters the submit form offers take
// theirs from paramDefs.ts, so the form and this list never drift apart.
export const PARAM_REGISTRY: Record<string, ParamMeta> = {
  govActionDeposit: { snake: 'gov_action_deposit', group: 'Governance', label: 'Governance action deposit', format: 'lovelace' },
  dRepDeposit: { snake: 'drep_deposit', group: 'Governance', label: 'DRep deposit', format: 'lovelace' },
  committeeMinSize: { snake: 'committee_min_size', group: 'Governance', label: 'Committee min size', format: 'int' },
  committeeMaxTermLength: { snake: 'committee_max_term_length', group: 'Governance', label: 'Committee max term length', format: 'int' },
  govActionLifetime: { snake: 'gov_action_lifetime', group: 'Governance', label: 'Governance action lifetime', format: 'int' },
  dRepActivity: { snake: 'drep_activity', group: 'Governance', label: 'DRep activity', format: 'int' },
  treasuryCut: { snake: 'treasury_growth_rate', group: 'Economic', label: paramListLabel('tau'), format: 'percent' },
  monetaryExpansion: { snake: 'monetary_expand_rate', group: 'Economic', label: paramListLabel('rho'), format: 'percent' },
  txFeePerByte: { snake: 'min_fee_a', group: 'Economic', label: 'Min fee coefficient (a)', format: 'int' },
  txFeeFixed: { snake: 'min_fee_b', group: 'Economic', label: 'Min fee constant (b)', format: 'lovelace' },
  minFeeRefScriptCostPerByte: { snake: 'min_fee_ref_script_cost_per_byte', group: 'Economic', label: 'Ref script cost per byte', format: 'lovelace' },
  minPoolCost: { snake: 'min_pool_cost', group: 'Economic', label: paramListLabel('minPoolCost'), format: 'lovelace' },
  stakeAddressDeposit: { snake: 'key_deposit', group: 'Economic', label: 'Key deposit', format: 'lovelace' },
  stakePoolDeposit: { snake: 'pool_deposit', group: 'Economic', label: 'Pool deposit', format: 'lovelace' },
  utxoCostPerByte: { snake: 'coins_per_utxo_size', group: 'Economic', label: paramListLabel('utxoCostPerByte'), format: 'lovelacePerByte' },
  maxBlockBodySize: { snake: 'max_block_size', group: 'Network', label: 'Max block body size', format: 'bytes' },
  maxTxSize: { snake: 'max_tx_size', group: 'Network', label: 'Max tx size', format: 'bytes' },
  maxBlockHeaderSize: { snake: 'max_bh_size', group: 'Network', label: 'Max block header size', format: 'bytes' },
  maxValueSize: { snake: 'max_val_size', group: 'Network', label: 'Max value size', format: 'bytes' },
  maxTxExecutionUnits: { snake: '', group: 'Network', label: 'Max tx execution units', format: 'exUnits' },
  maxBlockExecutionUnits: { snake: '', group: 'Network', label: 'Max block execution units', format: 'exUnits' },
  maxCollateralInputs: { snake: 'max_collateral_inputs', group: 'Network', label: 'Max collateral inputs', format: 'int' },
  collateralPercentage: { snake: 'collateral_percent', group: 'Technical', label: 'Collateral percentage', format: 'int' },
  stakePoolTargetNum: { snake: 'optimal_pool_count', group: 'Technical', label: paramListLabel('k'), format: 'int' },
  poolPledgeInfluence: { snake: 'influence', group: 'Technical', label: paramListLabel('a0'), format: 'decimal' },
  poolRetireMaxEpoch: { snake: 'max_epoch', group: 'Technical', label: 'Pool retire max epoch (eMax)', format: 'int' },
  costModels: { snake: 'cost_models', group: 'Technical', label: 'Cost models', format: 'costModels' },
  // Structured values without one comparable scalar, shown as "Updated".
  executionUnitPrices: { snake: '', group: 'Economic', label: 'Execution unit prices', format: 'costModels' },
  poolVotingThresholds: { snake: '', group: 'Governance', label: 'Pool voting thresholds', format: 'costModels' },
  dRepVotingThresholds: { snake: '', group: 'Governance', label: 'DRep voting thresholds', format: 'costModels' },
};

// Older payload key names to their Conway name in PARAM_REGISTRY, so payloads
// stored under the old names keep decoding.
export const PARAM_ALIASES: Record<string, string> = {
  minFeeA: 'txFeePerByte',
  minFeeB: 'txFeeFixed',
  keyDeposit: 'stakeAddressDeposit',
  poolDeposit: 'stakePoolDeposit',
  coinsPerUTxOByte: 'utxoCostPerByte',
};

/** The PARAM_REGISTRY key for a payload key, resolving an old name to its Conway name. */
export const registryKey = (key: string): string => (Object.hasOwn(PARAM_ALIASES, key) ? PARAM_ALIASES[key] : key);

// The security-relevant parameters: the constitution's "Parameters Critical to the
// Operation of the Blockchain" (constitution section 2.1, guardrail PARAM-03a).
// Changing any one requires an SPO vote (pvtPPSecurityGroup) on top of the DRep
// vote; a parameter change touching none of these has no SPO vote at all. Keys are
// the Conway JSON names, old payload names resolve through PARAM_ALIASES.
export const SECURITY_PARAMS: ReadonlySet<string> = new Set([
  'maxBlockBodySize',
  'maxTxSize',
  'maxBlockHeaderSize',
  'maxValueSize',
  'maxBlockExecutionUnits',
  'txFeePerByte',
  'txFeeFixed',
  'minFeeRefScriptCostPerByte',
  'utxoCostPerByte',
  'govActionDeposit',
]);

// PARAM_REGISTRY's display group to the DRep voting group it counts toward.
const GROUP_TO_DREP: Record<string, ParamGroup> = {
  Network: 'network',
  Economic: 'economic',
  Technical: 'technical',
  Governance: 'governance',
};

/**
 * The predecessor an action points at, as "txId#index", or null when it names
 * none. A governance action of a lineage-tracked type (parameter change, hard
 * fork, committee, constitution) carries its predecessor as the first payload
 * element, and the ledger only ever enacts a child of the current tip. Types
 * without a lineage (treasury withdrawals, info actions) put something else
 * there, hence the shape check rather than a blind index read.
 */
export function lineagePredecessor(payloadJson: string | null): string | null {
  if (!payloadJson) return null;
  let payload: { contents?: unknown };
  try {
    payload = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  const contents = payload?.contents;
  if (!Array.isArray(contents)) return null;
  const first = contents[0];
  if (first == null) return null;
  const { txId, govActionIx } = first as { txId?: unknown; govActionIx?: unknown };
  if (typeof txId !== 'string' || typeof govActionIx !== 'number') return null;
  return `${txId}#${govActionIx}`;
}

/** The distinct predecessor transaction ids of the given payloads, for a lineage lookup. */
export function lineagePredecessorTxIds(payloads: (string | null)[]): string[] {
  const ids = new Set<string>();
  for (const p of payloads) {
    const pointer = lineagePredecessor(p);
    if (pointer) ids.add(pointer.slice(0, pointer.indexOf('#')));
  }
  return [...ids];
}

/**
 * The changed-parameter map (contents[1]) of a ParameterChange payload, or null
 * when the payload is absent, malformed, or another action type.
 */
export function parameterChangeMap(payloadJson: string | null): Record<string, unknown> | null {
  if (!payloadJson) return null;
  let payload: { tag?: string; contents?: unknown[] };
  try {
    payload = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  if (payload?.tag !== 'ParameterChange' || !Array.isArray(payload.contents)) return null;
  const map = payload.contents[1];
  return map && typeof map === 'object' ? (map as Record<string, unknown>) : null;
}

/**
 * The voting scope of a ParameterChange: which DRep groups it touches and whether
 * any changed parameter is security-relevant (which adds the SPO vote). Reads the
 * changed-parameter map (contents[1]) of the on-chain payload, the same shape
 * decodeParams uses. Returns null when the payload is absent, malformed, or not a
 * parameter change, so callers can decide how to handle an unknown scope.
 */
export function parameterChangeScope(payloadJson: string | null): ParamChangeScope | null {
  const map = parameterChangeMap(payloadJson);
  if (!map) return null;
  const groups = new Set<ParamGroup>();
  let touchesSecurity = false;
  for (const payloadKey of Object.keys(map)) {
    const key = registryKey(payloadKey);
    if (SECURITY_PARAMS.has(key)) touchesSecurity = true;
    const g = GROUP_TO_DREP[(Object.hasOwn(PARAM_REGISTRY, key) ? PARAM_REGISTRY[key].group : undefined) ?? ''];
    if (g) groups.add(g);
  }
  return { groups: [...groups], touchesSecurity };
}

const groupNum = (v: number): string => v.toLocaleString('en-US');

function fmtRatio(v: unknown, maxDecimals = 2): string {
  let n: number | null = null;
  if (v && typeof v === 'object' && 'numerator' in v && 'denominator' in v) {
    const o = v as { numerator: number; denominator: number };
    n = o.denominator ? o.numerator / o.denominator : null;
  } else if (typeof v === 'number') {
    n = v;
  }
  if (n === null || Number.isNaN(n)) return String(v);
  const s = (n * 100).toFixed(maxDecimals);
  // Strip trailing zeros only inside the fractional part ("50.00" -> "50",
  // "66.70" -> "66.7"); a whole number like "50" must stay "50", not "5".
  return `${s.includes('.') ? s.replace(/\.?0+$/, '') : s}%`;
}

function fmtExUnits(v: unknown): string {
  if (v && typeof v === 'object') {
    const o = v as { memory?: number; steps?: number };
    if (o.memory != null || o.steps != null) {
      return `${groupNum(o.memory ?? 0)} mem / ${groupNum(o.steps ?? 0)} steps`;
    }
  }
  return String(v);
}

/** A payload rational: a JSON number (the ledger's decimal form) or { numerator, denominator }. */
export function payloadRational(v: unknown): Rational | null {
  if (typeof v === 'number') return rationalFromNumber(v);
  if (v && typeof v === 'object' && 'numerator' in v && 'denominator' in v) {
    const { numerator, denominator } = v as { numerator: unknown; denominator: unknown };
    // BigInt throws on a fraction or an unsafe number, and this decoder must
    // never throw on a public page, so anything else falls back to raw display.
    if (Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator) && (denominator as number) > 0) {
      return reduce({ n: BigInt(numerator as number), d: BigInt(denominator as number) });
    }
  }
  return null;
}

/** A payload amount as a whole-number string, or null when it is anything else. */
export function wholeAmount(v: unknown): string | null {
  const s = typeof v === 'number' ? (Number.isSafeInteger(v) ? String(v) : null) : typeof v === 'string' ? v : null;
  return s !== null && /^\d+$/.test(s) ? s : null;
}

export function formatValue(fmt: Fmt, v: unknown): string {
  switch (fmt) {
    case 'lovelace': {
      // Exact, so a sub-ada change is never shown as no change.
      const s = wholeAmount(v);
      return s !== null ? formatLovelaceExact(BigInt(s)) : (formatAda(String(v)) ?? String(v));
    }
    case 'lovelacePerByte': {
      const s = wholeAmount(v);
      return s !== null ? `${BigInt(s).toLocaleString('en-US')} lovelace/byte` : String(v);
    }
    case 'decimal': {
      const q = payloadRational(v);
      return q ? formatRationalDecimal(q) : String(v);
    }
    case 'percent': {
      const q = payloadRational(v);
      return q ? formatRationalPercent(q) : String(v);
    }
    case 'ratio':
      return fmtRatio(v);
    case 'bytes':
      return typeof v === 'number' ? `${groupNum(v)} bytes` : String(v);
    case 'exUnits':
      return fmtExUnits(v);
    case 'costModels':
      return 'Updated';
    default:
      if (typeof v === 'number') return groupNum(v);
      if (typeof v === 'string' && /^\d+$/.test(v)) return BigInt(v).toLocaleString('en-US');
      return String(v);
  }
}

export function humanizeKey(key: string): string {
  // Sentence case like the registry labels: "someNewParam" reads "Some new param".
  return key.replace(/([a-z0-9])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());
}

interface RewardAccount {
  credential?: { keyHash?: string; scriptHash?: string };
}

// Encodes a treasury-withdrawal recipient as a bech32 stake address. The network
// comes from app config, not the payload's "network" string (untrusted). Builds
// the 29-byte reward address (header + 28-byte hash) and reuses the stake encoder.
export function rewardAccountToBech32(acct: RewardAccount, network: CardanoNetwork): string {
  const key = recipientKey(acct);
  return key ? recipientKeyToBech32(key, network) : '(unknown recipient)';
}

/** A treasury recipient: credential type plus lowercase 28-byte hash. */
export interface RecipientKey {
  credType: 'keyHash' | 'scriptHash';
  hash: string;
}
/** One payload entry. `key` is null when the credential has no valid hash. */
export interface TreasuryEntry {
  key: RecipientKey | null;
  lovelace: bigint;
}

export function recipientKeyId(k: RecipientKey): string {
  return `${k.credType}:${k.hash}`;
}

/** Bech32 stake address of a validated recipient key. */
export function recipientKeyToBech32(key: RecipientKey, network: CardanoNetwork): string {
  const header = (key.credType === 'scriptHash' ? 0xf0 : 0xe0) | (network === 'mainnet' ? 1 : 0);
  return rewardAddressToStakeBech32(header.toString(16).padStart(2, '0') + key.hash, network);
}

function recipientKey(acct: unknown): RecipientKey | null {
  const cred = isRecord(acct) && isRecord(acct.credential) ? acct.credential : {};
  const isScript = typeof cred.scriptHash === 'string';
  const hash = isScript ? cred.scriptHash : cred.keyHash;
  if (typeof hash !== 'string' || !HEX_HASH_224_RE.test(hash)) return null;
  return { credType: isScript ? 'scriptHash' : 'keyHash', hash: hash.toLowerCase() };
}

/**
 * Every entry of a TreasuryWithdrawals payload (the parsed object). Never
 * throws: [] for a non-treasury or malformed payload, non-array items skipped,
 * 0n for an amount that is not whole, key null for a credential without a
 * valid hash (such an entry still counts toward the total).
 */
export function treasuryEntries(payload: unknown): TreasuryEntry[] {
  if (!isRecord(payload) || payload.tag !== 'TreasuryWithdrawals') return [];
  const contents = payload.contents;
  if (!Array.isArray(contents) || !Array.isArray(contents[0])) return [];
  const out: TreasuryEntry[] = [];
  for (const entry of contents[0] as unknown[]) {
    if (!Array.isArray(entry)) continue;
    out.push({ key: recipientKey(entry[0]), lovelace: payloadLovelace(entry[1]) ?? 0n });
  }
  return out;
}

export interface ParamRow {
  group: string;
  label: string;
  /** The PARAM_REGISTRY key (old payload names resolved), null for a parameter the registry does not know. */
  registryKey: string | null;
  oldValue: string | null;
  newValue: string;
}
export interface TreasuryRow {
  address: string;
  ada: string;
  // Set by decodeTreasury, left out by the submit preview which has no credential.
  key?: RecipientKey | null;
}
// Full committee member identity: the on-chain cold-key hash is kept verbatim
// (never truncated) so a later lookup can resolve a name and the copy button can
// copy the exact id. `label` is the truncated string for display only.
export interface CommitteeMemberChange {
  credentialType: 'keyHash' | 'scriptHash';
  coldKeyHex: string;
  label: string;
  termEpoch: number | null;
}

export type OnchainChanges =
  | { kind: 'params'; rows: ParamRow[] }
  | { kind: 'hardfork'; fromVersion: string | null; toVersion: string }
  | { kind: 'treasury'; rows: TreasuryRow[]; totalAda: string }
  | { kind: 'committee'; added: CommitteeMemberChange[]; removed: CommitteeMemberChange[]; threshold: string | null }
  // dataHash is the blake2b-256 of the constitution document the anchor points
  // at, not the action's own CIP-108 metadata hash. It is what lets a reader
  // verify the document they open is the one that was proposed.
  | { kind: 'constitution'; anchorUrl: string | null; dataHash: string | null; scriptHash: string | null }
  | { kind: 'note'; text: string; tag: 'NoConfidence' | 'InfoAction' };

/**
 * The first 8 and last 6 characters of a hash or id, joined by an ellipsis,
 * and left whole when it is short enough that shortening would save nothing.
 * The one shortening rule for on-chain identifiers, shared with the submit
 * page's change notes and its committee panel so the same credential reads the
 * same everywhere.
 */
export function shortenHash(h: string): string {
  return h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h;
}

function labelMemberKey(raw: string): string {
  const dash = raw.indexOf('-');
  if (dash === -1) return shortenHash(raw);
  return `${raw.slice(0, dash)} ${shortenHash(raw.slice(dash + 1))}`;
}

function labelMemberObj(o: unknown): string {
  if (o && typeof o === 'object') {
    const c = o as { scriptHash?: string; keyHash?: string };
    if (typeof c.scriptHash === 'string') return `scriptHash ${shortenHash(c.scriptHash)}`;
    if (typeof c.keyHash === 'string') return `keyHash ${shortenHash(c.keyHash)}`;
  }
  return '(member)';
}

// The added-map key is "<credType>-<hex>", keep the full hex and split off the type.
function memberFromRaw(raw: string, termEpoch: number | null): CommitteeMemberChange {
  const dash = raw.indexOf('-');
  const credentialType = dash > -1 && raw.slice(0, dash) === 'scriptHash' ? 'scriptHash' : 'keyHash';
  const coldKeyHex = dash > -1 ? raw.slice(dash + 1) : raw;
  return { credentialType, coldKeyHex, label: labelMemberKey(raw), termEpoch };
}

// The removed entry is { keyHash } | { scriptHash }. Keep the full hex verbatim.
function memberFromObj(o: unknown): CommitteeMemberChange {
  const c = (o && typeof o === 'object' ? o : {}) as { scriptHash?: string; keyHash?: string };
  if (typeof c.scriptHash === 'string') {
    return { credentialType: 'scriptHash', coldKeyHex: c.scriptHash, label: labelMemberObj(o), termEpoch: null };
  }
  return {
    credentialType: 'keyHash',
    coldKeyHex: typeof c.keyHash === 'string' ? c.keyHash : '',
    label: labelMemberObj(o),
    termEpoch: null,
  };
}

// Finds the first array element that is an object carrying `key`. Used to pull a
// payload field by shape rather than position, tolerant of an optional leading
// prev-action pointer.
function findObjByKey<T>(arr: unknown[], key: string): T | undefined {
  return arr.find((c) => c !== null && typeof c === 'object' && key in c) as T | undefined;
}

function decodeParams(contents: unknown[], ep: Record<string, unknown>): OnchainChanges {
  const map = contents[1];
  const rows: ParamRow[] = [];
  if (map && typeof map === 'object') {
    for (const [key, val] of Object.entries(map)) {
      const rk = registryKey(key);
      const meta = Object.hasOwn(PARAM_REGISTRY, rk) ? PARAM_REGISTRY[rk] : undefined;
      if (meta) {
        const old = meta.snake ? ep[meta.snake] : undefined;
        rows.push({
          group: meta.group,
          label: meta.label,
          registryKey: rk,
          oldValue: old === undefined || old === null ? null : formatValue(meta.format, old),
          newValue: formatValue(meta.format, val),
        });
      } else {
        rows.push({
          group: 'Other',
          label: humanizeKey(key),
          registryKey: null,
          oldValue: null,
          newValue: val !== null && typeof val === 'object' ? 'Updated' : String(val),
        });
      }
    }
  }
  return { kind: 'params', rows };
}

function decodeHardFork(contents: unknown[], ep: Record<string, unknown>): OnchainChanges {
  const ver = findObjByKey<{ major: number; minor?: number }>(contents, 'major');
  const toVersion = ver ? `${ver.major}.${ver.minor ?? 0}` : '';
  // A row rebuilt from the parameter log holds whole numbers as digit strings.
  const maj = wholeAmount(ep.protocol_major);
  const fromVersion = maj !== null ? `${maj}.${wholeAmount(ep.protocol_minor) ?? '0'}` : null;
  return { kind: 'hardfork', fromVersion, toVersion };
}

/**
 * Typed target version for a HardForkInitiation proposal, straight off the
 * raw Koios proposal_description payload (not a stored JSON string).
 * Shares findObjByKey's lookup with decodeHardFork above, so the two can never
 * disagree on where the version object lives in the payload. Returns null for
 * any non-hard-fork payload or one missing the version object.
 */
export function parseHardForkVersion(payload: unknown): { major: number; minor: number } | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as { tag?: string; contents?: unknown };
  if (obj.tag !== 'HardForkInitiation') return null;
  const contents = Array.isArray(obj.contents) ? obj.contents : [];
  const ver = findObjByKey<{ major: number; minor?: number }>(contents, 'major');
  if (!ver || typeof ver.major !== 'number') return null;
  return { major: ver.major, minor: typeof ver.minor === 'number' ? ver.minor : 0 };
}

/**
 * A guardrails script hash as one payload slot proves it: a 56-hex hash, a
 * proven absence (an explicit null, or a well-formed constitution body
 * without a script key), or a slot that could not be read. Unreadable never
 * collapses into none: only a proof of absence may let a treasury withdrawal
 * build without a policy.
 */
export type GuardrailLeaf = { kind: 'hash'; hex: string } | { kind: 'none' } | { kind: 'unreadable' };

function guardrailLeafFromSlot(slot: unknown): GuardrailLeaf {
  if (slot === null) return { kind: 'none' };
  if (typeof slot === 'string' && HEX_HASH_224_RE.test(slot)) return { kind: 'hash', hex: slot.toLowerCase() };
  return { kind: 'unreadable' };
}

/**
 * Policy hash a ParameterChange or TreasuryWithdrawals proposal was submitted
 * with, straight off the raw Koios proposal_description payload. The ledger
 * only accepts either action when its policy hash equals the constitution's
 * guardrails script hash at submission time, so a ratified one witnesses that
 * script. The slot differs by tag: ParameterChange is [prevId, update,
 * policyHash], TreasuryWithdrawals is [withdrawals, policyHash] (both checked
 * on preprod Koios). The payload must have exactly that many slots, anything
 * else is unreadable. Fail-closed trade-off: should Koios ever add a slot,
 * every treasury withdrawal answers 503 guardrail_unknown and the
 * NewConstitution prefill stays empty until this parser is updated. That is
 * the safe direction, and a known risk noted in the execution record.
 */
export function parseProposalPolicyHash(payload: unknown): GuardrailLeaf {
  if (!payload || typeof payload !== 'object') return { kind: 'unreadable' };
  const obj = payload as { tag?: string; contents?: unknown };
  const size = obj.tag === 'TreasuryWithdrawals' ? 2 : obj.tag === 'ParameterChange' ? 3 : 0;
  if (size === 0 || !Array.isArray(obj.contents) || obj.contents.length !== size) return { kind: 'unreadable' };
  return guardrailLeafFromSlot(obj.contents[size - 1]);
}

/**
 * The guardrails script hash a NewConstitution proposal sets. Koios omits the
 * `script` key for a constitution without a guardrail (checked on preview
 * 2026-10-06), so a missing key or an explicit null is a proven absence, but
 * only on the exact shape Koios serves: contents is [prevId or null, body],
 * the body is an object, and its anchor is an object with a string url and a
 * 64-hex dataHash. Anything else (an array where an object belongs, an empty
 * anchor, an extra slot) is unreadable, so a damaged row can never pass for a
 * constitution without guardrails.
 */
export function parseConstitutionScriptHash(payload: unknown): GuardrailLeaf {
  if (!isRecord(payload)) return { kind: 'unreadable' };
  if (payload.tag !== 'NewConstitution' && payload.tag !== 'UpdateConstitution') return { kind: 'unreadable' };
  const contents = payload.contents;
  if (!Array.isArray(contents) || contents.length !== 2) return { kind: 'unreadable' };
  const [prev, body] = contents;
  if (prev !== null && !isRecord(prev)) return { kind: 'unreadable' };
  if (!isRecord(body)) return { kind: 'unreadable' };
  const anchor = body.anchor;
  if (
    !isRecord(anchor) ||
    typeof anchor.url !== 'string' ||
    typeof anchor.dataHash !== 'string' ||
    // Lowercased first: the shared pattern is lowercase only, Koios may not be.
    !HEX_HASH_256_RE.test(anchor.dataHash.toLowerCase())
  ) {
    return { kind: 'unreadable' };
  }
  if (!('script' in body)) return { kind: 'none' };
  return guardrailLeafFromSlot(body.script);
}

/** A payload amount as exact lovelace, or null when it is not a whole amount. */
export function payloadLovelace(v: unknown): bigint | null {
  const s = wholeAmount(v);
  return s === null ? null : BigInt(s);
}

function decodeTreasury(contents: unknown[], network: CardanoNetwork): OnchainChanges {
  const rows: TreasuryRow[] = [];
  let total = 0n;
  for (const { key, lovelace } of treasuryEntries({ tag: 'TreasuryWithdrawals', contents })) {
    total += lovelace;
    const address = key ? recipientKeyToBech32(key, network) : '(unknown recipient)';
    rows.push({ address, ada: formatAda(String(lovelace)) ?? `${lovelace}`, key });
  }
  return { kind: 'treasury', rows, totalAda: formatAda(String(total)) ?? `${total}` };
}

/**
 * Sum of lovelace in a TreasuryWithdrawals on-chain payload, as raw bigint
 * (decodeTreasury only exposes a formatted ada string). Returns 0n for any
 * non-treasury or malformed payload.
 */
export function treasuryTotalLovelace(payload: unknown): bigint {
  return treasuryEntries(payload).reduce((sum, e) => sum + e.lovelace, 0n);
}

function decodeCommittee(contents: unknown[]): OnchainChanges {
  const removedRaw = Array.isArray(contents[1]) ? (contents[1] as unknown[]) : [];
  const addedRaw = contents[2] && typeof contents[2] === 'object' ? (contents[2] as Record<string, unknown>) : {};
  const thrRaw =
    contents[3] && typeof contents[3] === 'object' && 'numerator' in (contents[3] as object) ? contents[3] : null;
  const added = Object.entries(addedRaw).map(([who, epoch]) =>
    memberFromRaw(who, typeof epoch === 'number' ? epoch : null),
  );
  const removed = removedRaw.map(memberFromObj);
  // Committee thresholds are conventionally read as whole percents (2/3 -> 67%);
  // the fractional precision that param ratios need would only add noise here.
  return { kind: 'committee', added, removed, threshold: thrRaw ? fmtRatio(thrRaw, 0) : null };
}

function decodeConstitution(contents: unknown[]): OnchainChanges {
  const body = findObjByKey<{ anchor?: { url?: string; dataHash?: string }; script?: string }>(contents, 'anchor');
  return {
    kind: 'constitution',
    anchorUrl: body?.anchor?.url ?? null,
    dataHash: typeof body?.anchor?.dataHash === 'string' ? body.anchor.dataHash : null,
    scriptHash: typeof body?.script === 'string' ? body.script : null,
  };
}

// Total: never throws on an unexpected shape; returns null instead.
export function decodeOnchainChanges(
  payloadJson: string | null,
  epochParamsJson: string | null,
  network: CardanoNetwork,
): OnchainChanges | null {
  if (!payloadJson) return null;
  let payload: { tag?: string; contents?: unknown[] };
  try {
    payload = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  let ep: Record<string, unknown> = {};
  if (epochParamsJson) {
    try {
      ep = (JSON.parse(epochParamsJson) as Record<string, unknown>) ?? {};
    } catch {
      ep = {};
    }
  }
  const contents = Array.isArray(payload.contents) ? payload.contents : [];
  switch (payload.tag) {
    case 'ParameterChange':
      return decodeParams(contents, ep);
    case 'HardForkInitiation':
      return decodeHardFork(contents, ep);
    case 'TreasuryWithdrawals':
      return decodeTreasury(contents, network);
    case 'UpdateCommittee':
    case 'NewCommittee':
      return decodeCommittee(contents);
    case 'NewConstitution':
    case 'UpdateConstitution':
      return decodeConstitution(contents);
    case 'NoConfidence':
      return {
        kind: 'note',
        tag: 'NoConfidence',
        text: 'Motion of no-confidence in the constitutional committee.',
      };
    case 'InfoAction':
      return {
        kind: 'note',
        tag: 'InfoAction',
        text: 'Informational action. No on-chain effect, the vote signals opinion only.',
      };
    default:
      return null;
  }
}

// One-line summary of an action's on-chain effect, for the list row. `tone` picks
// the styling: 'amount' is the headline figure (treasury), 'change' is an old→new
// pair (a single param, the protocol version), 'plain' is neutral prose. Returns
// null when there is nothing worth a line (info actions carry no on-chain change).
export interface OnchainSummary {
  prefix: string | null; // leading label, e.g. "Requesting", "Minimum pool cost", "Protocol"
  oldValue: string | null; // struck-through previous value (change tone only)
  value: string; // the new or headline value
  tone: 'amount' | 'change' | 'plain';
}

function summarizeCommittee(c: Extract<OnchainChanges, { kind: 'committee' }>): OnchainSummary | null {
  // Plain "-" (not a typographic dash) keeps removals readable as "+2 / -1 members".
  const members: string[] = [];
  if (c.added.length) members.push(`+${c.added.length}`);
  if (c.removed.length) members.push(`-${c.removed.length}`);
  const parts: string[] = [];
  if (members.length) parts.push(`${members.join(' / ')} members`);
  if (c.threshold !== null) parts.push(`threshold ${c.threshold}`);
  return parts.length ? { prefix: null, oldValue: null, value: parts.join(' · '), tone: 'plain' } : null;
}

export function summarizeOnchain(changes: OnchainChanges | null): OnchainSummary | null {
  if (!changes) return null;
  switch (changes.kind) {
    case 'treasury':
      return { prefix: 'Requesting', oldValue: null, value: changes.totalAda, tone: 'amount' };
    case 'params': {
      if (changes.rows.length === 0) return null;
      // A single param reads as old→new; several would overflow the row, so just
      // count them. The full breakdown stays on the detail page.
      if (changes.rows.length === 1) {
        const r = changes.rows[0];
        return { prefix: r.label, oldValue: r.oldValue, value: r.newValue, tone: 'change' };
      }
      return { prefix: null, oldValue: null, value: `${changes.rows.length} parameters changed`, tone: 'plain' };
    }
    case 'hardfork':
      return { prefix: 'Protocol', oldValue: changes.fromVersion, value: changes.toVersion, tone: 'change' };
    case 'committee':
      return summarizeCommittee(changes);
    case 'constitution':
      return {
        prefix: null,
        oldValue: null,
        value: changes.scriptHash ? 'New constitution with guardrails script' : 'New constitution',
        tone: 'plain',
      };
    case 'note':
      // No-confidence is a real motion worth a line; an info action has no on-chain
      // effect, so the row stays clean.
      return changes.tag === 'NoConfidence'
        ? { prefix: null, oldValue: null, value: 'No-confidence motion', tone: 'plain' }
        : null;
  }
}
