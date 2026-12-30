// Page model of the treasury recipients overview and the address pages. The
// pure builder turns stored rows into everything the pages render, so tiles,
// bar, chart, table, CSV and share card all read one result. The loader only
// does the three reads.
import type { RecipientLabel } from '../../../config/treasury-recipients.js';
import { txExplorerUrl, type CardanoNetwork, type NetworkConfig } from '../config/network.js';
import { listEpochBalances } from '../db/governanceEpochStats.js';
import { getProtocolParams } from '../db/protocolParams.js';
import { countEnactedWithoutPayload, listAllTreasuryRows } from '../db/treasury.js';
import { listContractNames, type StoredContractName } from '../db/treasuryContractNames.js';
import { csvField } from '../format/csv.js';
import { isoDate } from '../format/date.js';
import { recipientKeyId } from '../governance/onchain.js';
import { parseStakeAddress } from '../governance/treasuryWithdrawals.js';
import { labelFor, type AddressLabel } from './labels.js';
import { proposerShortLabel } from './recipientHistory.js';
import {
  concentrationSegments,
  groupRecipients,
  paidByQuarter,
  paidInEpochs,
  sumPaid,
  UNKNOWN_RECIPIENT_ID,
  type BarSegment,
  type RecipientSummary,
  type TreasuryActionRow,
} from './recipients.js';
import {
  EPOCHS_PER_YEAR,
  paidByEnactedEpoch,
  projectRunway,
  runwayInputs,
  runwayPresets,
  type EpochBalance,
  type RunwayInputs,
  type RunwayPreset,
  type RunwayProjection,
} from './runway.js';

export interface RunwaySection {
  inputs: RunwayInputs;
  presets: RunwayPreset[];
  /** Stored treasury balances up to the last closed epoch. */
  history: { epoch: number; treasury: bigint }[];
  initial: RunwayProjection;
  initialSpend: bigint;
  /**
   * Enacted withdrawals the inflow cannot add back (no payload or no
   * enactment epoch), so their treasury drop reads as lower inflow.
   */
  incompletePayouts: number;
}

export interface RecipientsPageData {
  network: CardanoNetwork;
  summaries: RecipientSummary[];
  labels: Map<string, AddressLabel | null>;
  /** Stored contract names by stake address, any status. */
  contractNames: Map<string, StoredContractName>;
  /** Live topic slug by action id, for label source links. */
  slugs: Map<string, string | null>;
  totalPaid: bigint;
  /** Addresses that received a payout. */
  paidAddressCount: number;
  /** Addresses that were only ever requested for. */
  requestedOnlyCount: number;
  /** Newest synced balance, the figure /treasury shows. The runway starts at the last closed epoch instead. */
  treasury: bigint | null;
  treasuryEpoch: number | null;
  paidLast12: bigint;
  segments: BarSegment[];
  quarters: { quarter: string; bySegment: Map<string, bigint> }[];
  runway: RunwaySection | null;
  /** Enacted payouts without an enactment epoch, left out of time buckets. */
  undatedPayouts: number;
}

export interface BuildInput {
  rows: TreasuryActionRow[];
  balances: EpochBalance[];
  currentEpoch: number | null;
  /** Newest synced treasury balance, from the protocol params row. */
  latestTreasury?: { epoch: number; treasury: bigint } | null;
  cfg: NetworkConfig;
  nowSec: number;
  labels?: readonly RecipientLabel[];
  /** Enacted treasury withdrawals stored without a payload (not in rows). */
  enactedWithoutPayload?: number;
  /** Stored contract names by stake address. */
  contractNames?: Map<string, StoredContractName>;
}

/** Known addresses with a payout, and those only ever requested for. */
function addressCounts(summaries: RecipientSummary[]): { paid: number; requestedOnly: number } {
  const known = summaries.filter((s) => s.id !== UNKNOWN_RECIPIENT_ID);
  const paid = known.filter((s) => s.paid > 0n).length;
  return { paid, requestedOnly: known.length - paid };
}

export function buildRecipientsPage(inp: BuildInput): RecipientsPageData {
  const summaries = groupRecipients(inp.rows, inp.cfg);
  const counts = addressCounts(summaries);
  const labels = new Map(summaries.map((s) => [s.id, labelFor(s, inp.cfg.network, inp.labels)]));
  const segments = concentrationSegments(summaries);
  const L = inp.currentEpoch != null ? inp.currentEpoch - 1 : null;
  // Fallback of the tile. Without protocol params the newest stored epoch may
  // still be open, so it stops one before it, like the runway does with L.
  const tileLimit = L ?? Math.max(...inp.balances.map((b) => b.epoch)) - 1;

  const closed = inp.balances.filter((b) => b.epoch <= tileLimit);
  const tile = inp.latestTreasury ?? [...closed].reverse().find((b) => b.treasury != null);

  let undatedPayouts = 0;
  for (const r of inp.rows) if (r.status === 'enacted' && r.enactedEpoch == null) undatedPayouts++;

  let runway: RunwaySection | null = null;
  if (L != null && inp.currentEpoch != null) {
    const inputs = runwayInputs(inp.balances, paidByEnactedEpoch(inp.rows), L, inp.cfg);
    if (inputs) {
      const presets = runwayPresets(summaries, L, inp.currentEpoch);
      const initialSpend = presets[0].lovelacePerYear;
      runway = {
        inputs,
        presets,
        history: closed.filter((b) => b.treasury != null).map((b) => ({ epoch: b.epoch, treasury: b.treasury as bigint })),
        initial: projectRunway(inputs, initialSpend),
        initialSpend,
        incompletePayouts: undatedPayouts + (inp.enactedWithoutPayload ?? 0),
      };
    }
  }

  return {
    network: inp.cfg.network,
    summaries,
    labels,
    contractNames: inp.contractNames ?? new Map(),
    slugs: new Map(inp.rows.map((r) => [r.id, r.slug])),
    totalPaid: sumPaid(summaries),
    paidAddressCount: counts.paid,
    requestedOnlyCount: counts.requestedOnly,
    treasury: tile?.treasury ?? null,
    treasuryEpoch: tile?.epoch ?? null,
    paidLast12: L != null ? paidInEpochs(summaries, L - (EPOCHS_PER_YEAR - 1), L) : 0n,
    segments,
    quarters: paidByQuarter(summaries, segments.map((s) => s.id), inp.nowSec),
    runway,
    undatedPayouts,
  };
}

export async function loadRecipientsPage(db: D1Database, cfg: NetworkConfig, nowSec: number): Promise<RecipientsPageData> {
  const [rows, balances, params, enactedWithoutPayload, contractNames] = await Promise.all([
    listAllTreasuryRows(db),
    listEpochBalances(db, 0),
    getProtocolParams(db),
    countEnactedWithoutPayload(db),
    listContractNames(db),
  ]);
  const latestTreasury =
    params?.treasuryLovelace && params.treasuryEpoch != null
      ? { epoch: params.treasuryEpoch, treasury: BigInt(params.treasuryLovelace) }
      : null;
  return buildRecipientsPage({ rows, balances, currentEpoch: params?.epoch ?? null, latestTreasury, cfg, nowSec, enactedWithoutPayload, contractNames });
}

export interface RecipientPageData {
  summary: RecipientSummary;
  label: AddressLabel | null;
  /** The stored contract name row of this address, if any. */
  contract: StoredContractName | undefined;
  /** Live topic slug by action id, for the label source link. */
  slugs: Map<string, string | null>;
}

/** The summary of one stake address on this network, null when it is malformed or never a recipient. */
export function findRecipient(
  rows: TreasuryActionRow[],
  cfg: NetworkConfig,
  address: string,
  labels?: readonly RecipientLabel[],
  contractNames?: Map<string, StoredContractName>,
): RecipientPageData | null {
  const parsed = parseStakeAddress(address, cfg.network);
  if (!parsed.ok) return null;
  const { kind, hashHex } = parsed.value.credential;
  const id = recipientKeyId({ credType: kind === 'script' ? 'scriptHash' : 'keyHash', hash: hashHex.toLowerCase() });
  const summary = groupRecipients(rows, cfg).find((s) => s.id === id);
  if (!summary) return null;
  const slugs = new Map(rows.map((r) => [r.id, r.slug]));
  return { summary, label: labelFor(summary, cfg.network, labels), contract: contractNames?.get(summary.address ?? ''), slugs };
}

export async function loadRecipientPage(db: D1Database, cfg: NetworkConfig, address: string): Promise<RecipientPageData | null> {
  const [rows, contractNames] = await Promise.all([listAllTreasuryRows(db), listContractNames(db)]);
  return findRecipient(rows, cfg, address, undefined, contractNames);
}

export interface RecipientsTeaser {
  totalPaid: bigint;
  /** Addresses that received a payout. */
  addressCount: number;
  topName: string;
  /** False when topName is a shortened address. */
  topNamed: boolean;
  topPct: number;
  segments: BarSegment[];
  labels: Map<string, AddressLabel | null>;
  contractNames: Map<string, StoredContractName>;
}

/** What the /treasury page teases: total paid, the largest recipient and the concentration bar. Null when nothing is paid. */
export function recipientsTeaser(
  rows: TreasuryActionRow[],
  cfg: NetworkConfig,
  labels?: readonly RecipientLabel[],
  contractNames?: Map<string, StoredContractName>,
): RecipientsTeaser | null {
  const summaries = groupRecipients(rows, cfg);
  const segments = concentrationSegments(summaries);
  const [top] = segments;
  if (!top?.summary) return null;
  const labelById = new Map(summaries.map((s) => [s.id, labelFor(s, cfg.network, labels)]));
  const label = labelById.get(top.id) ?? null;
  const name = displayName(top.summary, label, contractNames?.get(top.summary.address ?? ''));
  return {
    totalPaid: sumPaid(summaries),
    addressCount: addressCounts(summaries).paid,
    topName: name.text,
    topNamed: name.source !== 'address',
    topPct: top.pct,
    segments,
    labels: labelById,
    contractNames: contractNames ?? new Map(),
  };
}

export async function loadRecipientsTeaser(db: D1Database, cfg: NetworkConfig): Promise<RecipientsTeaser | null> {
  const [rows, contractNames] = await Promise.all([listAllTreasuryRows(db), listContractNames(db)]);
  return recipientsTeaser(rows, cfg, undefined, contractNames);
}

/** "stake17x3n2kr…qmvjw": first 12 and last 6 characters. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 12)}…${address.slice(-6)}`;
}

export interface DisplayName {
  text: string;
  source: 'proposal' | 'contract' | 'address';
  /** The contract's own name whenever one is stored, also next to a proposal label. */
  contractName: string | null;
  publishTx: string | null;
}

/**
 * How an address is named everywhere: the proposal-text label, else the name
 * its contract published on chain, else the shortened stake address. The
 * proposer relation is a badge, never a name.
 */
export function displayName(s: RecipientSummary, label: AddressLabel | null, contract: StoredContractName | undefined): DisplayName {
  const named = contract?.status === 'named' && contract.label ? contract : null;
  const base = { contractName: named?.label ?? null, publishTx: named?.publishTx ?? null };
  if (label?.kind === 'proposal') return { ...base, text: label.label, source: 'proposal' };
  if (named?.label) return { ...base, text: named.label, source: 'contract' };
  const text = s.address ? shortAddress(s.address) : 'Unknown recipient';
  return { ...base, text, source: 'address' };
}

/** Display text only, for the bar, chart and card legends. */
export function addressName(s: RecipientSummary, label: AddressLabel | null, contract: StoredContractName | undefined): string {
  return displayName(s, label, contract).text;
}

export interface RecipientRowView {
  name: string;
  /** Full stake address under the name whenever the name is not the address itself. */
  showAddress: boolean;
  badge: { kind: 'proposal' | 'contract' | 'proposer'; text: string; href: string | null } | null;
}

/** One row of the recipient table. */
export function recipientRowView(
  s: RecipientSummary,
  label: AddressLabel | null,
  contract: StoredContractName | undefined,
  network: CardanoNetwork,
  sourceSlug: string | null = null,
): RecipientRowView {
  const n = displayName(s, label, contract);
  let badge: RecipientRowView['badge'] = null;
  if (n.source === 'proposal') badge = { kind: 'proposal', text: 'Named in proposal', href: sourceSlug ? `/t/${sourceSlug}/` : null };
  else if (n.source === 'contract' && n.publishTx) badge = { kind: 'contract', text: 'Named by its contract', href: txExplorerUrl(network, n.publishTx) };
  else if (label?.kind === 'proposer') badge = { kind: 'proposer', text: `Same address as the proposer, ${label.name}`, href: null };
  return { name: n.text, showAddress: n.source !== 'address' && s.address != null, badge };
}

/** "Submitted by Intersect (46), Input Output (11) and 3 more". */
export function proposersLine(s: RecipientSummary, max = 3): string | null {
  // One registry proposer can own several return addresses, so merge by name.
  const byName = new Map<string, number>();
  for (const p of s.proposers) {
    const who = proposerShortLabel(p.returnAddress);
    if (who != null) byName.set(who, (byName.get(who) ?? 0) + p.count);
  }
  const named = [...byName].map(([who, count]) => ({ who, count })).sort((a, b) => b.count - a.count);
  if (named.length === 0) return null;
  const shown = named.slice(0, max).map((p) => `${p.who} (${p.count})`);
  const rest = named.length - shown.length;
  return `Submitted by ${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
}

/** Segment share as text, one decimal: "70.8 %". */
export function pctText(pct: number): string {
  return `${pct.toFixed(1)} %`;
}

function isoDay(sec: number | null): string {
  return sec == null ? '' : isoDate(new Date(sec * 1000));
}

/** One row per address, amounts in lovelace. */
export function recipientsCsv(data: RecipientsPageData): string {
  const lines = ['stake_address,credential_type,label,paid_lovelace,requested_not_paid_lovelace,withdrawals,first_payout,last_payout,contract_name,still_open_lovelace'];
  for (const s of data.summaries) {
    const label = data.labels.get(s.id) ?? null;
    const n = displayName(s, label, data.contractNames.get(s.address ?? ''));
    const labelText = n.source !== 'address' ? n.text : label?.kind === 'proposer' ? label.name : '';
    lines.push(
      [
        s.address ?? 'unknown',
        s.key?.credType ?? '',
        csvField(labelText),
        s.paid.toString(),
        s.notPaid.toString(),
        String(s.withdrawals),
        isoDay(s.firstPaidAt),
        isoDay(s.lastPaidAt),
        csvField(n.contractName ?? ''),
        s.open.toString(),
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
