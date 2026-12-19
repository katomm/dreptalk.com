/// <reference types="@cloudflare/workers-types" />
// D1 loaders of the protocol parameter archive: the overview of every
// parameter and the page of one. Reads the param_changes log up to the epoch
// it has been brought to, the open ParameterChange proposals and the epoch
// totals. No Koios on a page request.
import { epochFromUnix, epochStartUnix, type NetworkConfig } from '../config/network.js';
import { getParamLogState } from '../db/paramLog.js';
import { parameterChangeMap, payloadRational, registryKey } from '../governance/onchain.js';
import { payloadKoiosFields } from '../governance/paramLog.js';
import type { ModelParams } from '../governance/paramImpact.js';
import { ARCHIVE, type ArchiveEntry, archiveByLedgerKey, archiveBySlug } from './archive.js';
import {
  changedValue,
  plainOutputMinLovelace,
  refScriptFeeLovelace,
  rewardSeries,
  SIMPLE_TRANSFER_BYTES,
  type SeriesPoint,
  stepSeries,
  txFeeLovelace,
} from './effects.js';
import { type EpochTotalsRow, loadEpochTotals } from './epochTotals.js';
import { eraName, hardForkLabel } from './eras.js';
import type { ChangeSummary } from './links.js';
import { changeCount, currentValue, type HistoryEvent, historyEvents, type LogRow, majorAt, majorTimeline, normaliseValue } from './history.js';

export interface Freshness {
  /** The last epoch the log has been brought up to. Null means no data yet, pages gate on it. */
  asOfEpoch: number | null;
  currentEpoch: number;
  behind: boolean;
}

export interface OpenProposal {
  id: string;
  title: string;
  status: string;
  /** The proposed values of this entry's Koios fields, see payloadFieldValues. */
  values: Record<string, unknown>;
}

export interface OverviewRow {
  entry: ArchiveEntry;
  current: ReturnType<typeof currentValue>;
  /** The first logged value, null when the log has none for the entry. */
  first: { epoch: number; eraName: string } | null;
  lastChange: { epoch: number; eraName: string } | null;
  /** The hard fork that removed a retired parameter, with its ledger era. Null while it is in use. */
  retirement: { epoch: number; era: string } | null;
  changeCount: number;
  open: OpenProposal[];
}

export interface StripPoint {
  epoch: number;
  /** The hard fork name in force at the epoch. */
  eraName: string;
  slugs: string[];
  /** The number of parameters that changed in the epoch (ten thresholds in one action count once). */
  changes: number;
  decidedOnChain: boolean;
  hardFork: boolean;
  /** Before and after of a lone single field change, null otherwise. */
  single: { slug: string; before: string | null; after: string } | null;
}

export interface Overview {
  rows: OverviewRow[];
  strip: StripPoint[];
  firstYear: number | null;
  /** The first logged epoch of the whole log, null when it is empty. */
  firstEpoch: number | null;
  freshness: Freshness;
  protocol: { major: number; minor: number; name: string } | null;
}

export interface ParamPage {
  entry: ArchiveEntry;
  current: ReturnType<typeof currentValue>;
  events: HistoryEvent[];
  open: OpenProposal[];
  freshness: Freshness;
  series: SeriesPoint[] | null;
  seriesMetric: string | null;
  latestTotals: EpochTotalsRow | null;
  /**
   * Inputs for the effects at asOfEpoch (own and dependency fields, cost models left out). A
   * retired parameter's own fields are left out too: its value comes from `current`.
   */
  inForce: Record<string, string>;
  /** The hard forks in the log (each protocol major version's first epoch), for the chart's era markers. */
  eraMarks: { epoch: number; name: string }[];
}

const COST_MODELS_FIELD = 'cost_models';
const REWARD_FIELDS = ['optimal_pool_count', 'influence', 'monetary_expand_rate', 'treasury_growth_rate', 'min_pool_cost'];
const FEE_FIELDS = ['min_fee_a', 'min_fee_b'];
const REF_SCRIPT_EXAMPLE_BYTES = 10_000;

// Payload sub-keys of the composite parameters, in the order of their Koios
// fields from payloadKoiosFields.
const SUB_KEYS: Record<string, readonly string[]> = {
  maxTxExecutionUnits: ['memory', 'steps'],
  maxBlockExecutionUnits: ['memory', 'steps'],
  executionUnitPrices: ['priceMemory', 'priceSteps'],
  dRepVotingThresholds: [
    'motionNoConfidence',
    'committeeNormal',
    'committeeNoConfidence',
    'updateToConstitution',
    'hardForkInitiation',
    'ppNetworkGroup',
    'ppEconomicGroup',
    'ppTechnicalGroup',
    'ppGovGroup',
    'treasuryWithdrawal',
  ],
  poolVotingThresholds: ['motionNoConfidence', 'committeeNormal', 'committeeNoConfidence', 'hardForkInitiation', 'ppSecurityGroup'],
};

/** A payload number (whole amount, decimal or rational) as a float, null for anything else. */
function payloadNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v);
  const q = payloadRational(v);
  return q ? Number(q.n) / Number(q.d) : null;
}

/**
 * A ParameterChange payload value as the entry's Koios fields, so a proposed
 * composite value can be placed on each sub-value's corridor. Cost models and
 * anything not numeric give no fields.
 */
export function payloadFieldValues(ledgerKey: string, value: unknown): Record<string, number> {
  const key = registryKey(ledgerKey);
  const out: Record<string, number> = {};
  const subs = Object.hasOwn(SUB_KEYS, key) ? SUB_KEYS[key] : null;
  if (subs) {
    if (!value || typeof value !== 'object') return out;
    const fields = payloadKoiosFields(key);
    subs.forEach((sub, i) => {
      const n = payloadNumber((value as Record<string, unknown>)[sub]);
      if (n !== null && fields[i]) out[fields[i]] = n;
    });
    return out;
  }
  const entry = ARCHIVE.find((e) => e.ledgerKey === key);
  const field = entry?.koiosFields.length === 1 ? entry.koiosFields[0] : null;
  if (field === null || field === COST_MODELS_FIELD) return out;
  const n = payloadNumber(value);
  if (n !== null) out[field] = n;
  return out;
}

type DbRow = { param_key: string; epoch: number; value_json: string; gov_action_id: string | null };

const toLogRows = (rows: readonly DbRow[]): LogRow[] =>
  rows.map((r) => ({ paramKey: r.param_key, epoch: r.epoch, valueJson: r.value_json, govActionId: r.gov_action_id }));

function freshnessOf(asOfEpoch: number | null, cfg: NetworkConfig, now: number): Freshness {
  const currentEpoch = epochFromUnix(Math.floor(now / 1000), cfg);
  return { asOfEpoch, currentEpoch, behind: asOfEpoch !== null && asOfEpoch < currentEpoch };
}

function firstYearOf(rows: readonly LogRow[], cfg: NetworkConfig): number | null {
  if (rows.length === 0) return null;
  const first = Math.min(...rows.map((r) => r.epoch));
  return new Date(epochStartUnix(first, cfg) * 1000).getUTCFullYear();
}

/** The open ParameterChange proposals (ratified ones take effect at the next boundary) per ledger key. */
export async function loadOpenProposals(db: D1Database): Promise<Map<string, OpenProposal[]>> {
  const { results } = await db
    .prepare(
      `SELECT id, title, status, onchain_payload FROM governance_actions
       WHERE type = 'ParameterChange' AND status IN ('active', 'pending', 'ratified') ORDER BY id`,
    )
    .all<{ id: string; title: string | null; status: string; onchain_payload: string | null }>();
  const byKey = new Map<string, OpenProposal[]>();
  for (const r of results) {
    const map = parameterChangeMap(r.onchain_payload);
    if (!map) continue;
    for (const [payloadKey, value] of Object.entries(map)) {
      const key = registryKey(payloadKey);
      const list = byKey.get(key) ?? [];
      list.push({ id: r.id, title: r.title ?? '', status: r.status, values: payloadFieldValues(key, value) });
      byKey.set(key, list);
    }
  }
  return byKey;
}

/** The value of every field as of the end of the log, per byte where the unit changed. */
function valuesInForce(rows: readonly LogRow[], timeline: readonly [number, number][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of [...rows].sort((a, b) => a.epoch - b.epoch)) {
    if (r.paramKey === COST_MODELS_FIELD) continue;
    const v = normaliseValue(r.paramKey, r.valueJson, majorAt(timeline, r.epoch));
    if (v !== null) out[r.paramKey] = v;
  }
  return out;
}

/** The newest value of a field, null when it has none. */
function latestNumber(rows: readonly LogRow[], field: string): number | null {
  const own = rows.filter((r) => r.paramKey === field).sort((a, b) => b.epoch - a.epoch);
  for (const r of own) {
    const v = normaliseValue(field, r.valueJson, 0);
    if (v !== null) return Number(v);
  }
  return null;
}

function stripOf(perEntry: readonly { entry: ArchiveEntry; events: HistoryEvent[] }[]): StripPoint[] {
  const byEpoch = new Map<number, { entry: ArchiveEntry; event: HistoryEvent }[]>();
  for (const { entry, events } of perEntry) {
    // The first event is the first logged value, retirements come with their hard fork.
    for (const event of events.slice(1)) {
      if (event.retirement) continue;
      const list = byEpoch.get(event.epoch) ?? [];
      list.push({ entry, event });
      byEpoch.set(event.epoch, list);
    }
  }
  return [...byEpoch]
    .sort(([a], [b]) => a - b)
    .map(([epoch, list]) => {
      const lone = list.length === 1 && list[0].event.changes.length === 1 ? list[0] : null;
      const change = lone?.event.changes[0];
      return {
        epoch,
        eraName: list[0].event.eraName,
        slugs: list.map((x) => x.entry.slug),
        changes: list.length,
        decidedOnChain: list.some((x) => x.event.decider.kind === 'govAction'),
        hardFork: list.some((x) => x.event.changes.some((c) => c.field === 'protocol_major')),
        single: lone && change && change.after !== null ? { slug: lone.entry.slug, before: change.before, after: change.after } : null,
      };
    });
}

/** Every archive parameter with today's value, its last change and open proposals. */
export async function loadOverview(db: D1Database, cfg: NetworkConfig, now: number): Promise<Overview> {
  const lastEpoch = await getParamLogState(db);
  const freshness = freshnessOf(lastEpoch, cfg, now);
  if (lastEpoch === null) return { rows: [], strip: [], firstYear: null, firstEpoch: null, freshness, protocol: null };

  const [{ results }, open] = await Promise.all([
    db
      .prepare('SELECT param_key, epoch, value_json, gov_action_id FROM param_changes WHERE epoch <= ?')
      .bind(lastEpoch)
      .all<DbRow>(),
    loadOpenProposals(db),
  ]);
  const rows = toLogRows(results);
  const timeline = majorTimeline(rows);

  const perEntry = ARCHIVE.map((entry) => ({ entry, events: historyEvents(entry, rows, timeline, cfg.network, { warnUnlinked: false }) }));
  const overviewRows = perEntry.map(({ entry, events }): OverviewRow => {
    const last = events.slice(1).filter((e) => !e.retirement).at(-1);
    const retired = events.find((e) => e.retirement);
    return {
      entry,
      current: currentValue(entry, rows, timeline),
      first: events[0] ? { epoch: events[0].epoch, eraName: events[0].eraName } : null,
      lastChange: last ? { epoch: last.epoch, eraName: last.eraName } : null,
      retirement: retired ? { epoch: retired.epoch, era: retired.era } : null,
      changeCount: changeCount(events),
      open: open.get(entry.ledgerKey) ?? [],
    };
  });

  const major = latestNumber(rows, 'protocol_major');
  const protocol =
    major === null ? null : { major, minor: latestNumber(rows, 'protocol_minor') ?? 0, name: eraName(major)?.name ?? hardForkLabel(major) };

  let firstEpoch: number | null = null;
  for (const r of rows) if (firstEpoch === null || r.epoch < firstEpoch) firstEpoch = r.epoch;
  return { rows: overviewRows, strip: stripOf(perEntry), firstYear: firstYearOf(rows, cfg), firstEpoch, freshness, protocol };
}

/**
 * How often each of the given parameters changed, for the rows of a
 * ParameterChange proposal. Counted like the overview (one change per epoch,
 * the first value and a retirement excluded), from one log read of the touched
 * fields up to the logged epoch. Keys outside the archive are left out.
 */
export async function loadChangeSummaries(
  db: D1Database,
  cfg: NetworkConfig,
  ledgerKeys: readonly string[],
): Promise<Map<string, ChangeSummary>> {
  const out = new Map<string, ChangeSummary>();
  const entries = [...new Set(ledgerKeys)].map(archiveByLedgerKey).filter((e): e is ArchiveEntry => e !== null);
  if (entries.length === 0) return out;

  // The protocol major gives the era of each event. At most the 33 entries'
  // fields, well under the bound parameter limit. Without a log state the
  // epoch bound is NULL and no row matches.
  const fields = [...new Set([...entries.flatMap((e) => e.koiosFields), 'protocol_major'])];
  const { results } = await db
    .prepare(
      `SELECT param_key, epoch, value_json, gov_action_id FROM param_changes
       WHERE epoch <= (SELECT last_epoch FROM param_log_state WHERE id = 1) AND param_key IN (${fields.map(() => '?').join(', ')})`,
    )
    .bind(...fields)
    .all<DbRow>();
  const rows = toLogRows(results);
  const timeline = majorTimeline(rows);
  for (const entry of entries) {
    const events = historyEvents(entry, rows, timeline, cfg.network, { warnUnlinked: false });
    if (events.length === 0) continue;
    const last = events.slice(1).filter((e) => !e.retirement).at(-1);
    out.set(entry.ledgerKey, { changes: changeCount(events), sinceEra: events[0].eraName, lastEra: last?.eraName ?? null });
  }
  return out;
}

/** Whether the entry's effect reads the reward model (and with it the epoch totals). */
const usesRewardModel = (entry: ArchiveEntry): boolean =>
  entry.effect === 'reward' || entry.effect === 'rewardNoHistory' || entry.effect === 'saturation';

/** The Koios fields a page's effect depends on beside its own. */
function dependencyFields(entry: ArchiveEntry): string[] {
  if (entry.effect === 'fee') return FEE_FIELDS;
  return usesRewardModel(entry) ? REWARD_FIELDS : [];
}

function seriesMetricOf(entry: ArchiveEntry): string | null {
  switch (entry.effect) {
    case 'fee':
      return 'feeSimpleTransfer';
    case 'refScript':
      return 'refScriptFee10k';
    case 'minUtxo':
      return 'minAdaPlain';
    case 'deposit':
      return 'depositAda';
    case 'reward':
      return entry.seriesMetric ?? 'yearlyReturnPer10k';
    case 'saturation':
      return 'saturationPointAda';
    default:
      return null;
  }
}

/** The reward model parameters in force per epoch, from the log. */
function paramsAtFromLog(rows: readonly LogRow[]): (epoch: number) => ModelParams | null {
  const steps = (field: string) =>
    rows
      .filter((r) => r.paramKey === field)
      .map((r) => ({ epoch: r.epoch, value: normaliseValue(field, r.valueJson, 0) }))
      .filter((s): s is { epoch: number; value: string } => s.value !== null)
      .sort((a, b) => a.epoch - b.epoch);
  const fields = { k: steps('optimal_pool_count'), a0: steps('influence'), rho: steps('monetary_expand_rate'), tau: steps('treasury_growth_rate') };
  const at = (list: { epoch: number; value: string }[], epoch: number): number | null => {
    let v: number | null = null;
    for (const s of list) {
      if (s.epoch > epoch) break;
      v = Number(s.value);
    }
    return v;
  };
  return (epoch) => {
    const k = at(fields.k, epoch);
    const a0 = at(fields.a0, epoch);
    const rho = at(fields.rho, epoch);
    const tau = at(fields.tau, epoch);
    return k === null || a0 === null || rho === null || tau === null ? null : { k, a0, rho, tau };
  };
}

function effectSeries(
  entry: ArchiveEntry,
  events: readonly HistoryEvent[],
  rows: readonly LogRow[],
  timeline: readonly [number, number][],
  /** Totals up to lastEpoch. */
  totals: readonly EpochTotalsRow[],
  lastEpoch: number | null,
  cfg: NetworkConfig,
): SeriesPoint[] | null {
  const metric = seriesMetricOf(entry);
  if (metric === null) return null;
  if (lastEpoch === null) return [];
  const field = entry.koiosFields[0];
  switch (entry.effect) {
    case 'fee': {
      // The fee depends on both a and b, so the series steps at a change of either.
      const both = historyEvents({ ...entry, koiosFields: FEE_FIELDS, retiredSinceMajor: null }, rows, timeline, cfg.network, {
        warnUnlinked: false,
      });
      let a: number | null = null;
      let b: number | null = null;
      return stepSeries(
        both,
        // Carries a and b across events: stepSeries calls this once per event in epoch order.
        (e) => {
          a = changedValue(e, 'min_fee_a') ?? a;
          b = changedValue(e, 'min_fee_b') ?? b;
          return a === null || b === null ? null : Number(txFeeLovelace(BigInt(a), BigInt(b), SIMPLE_TRANSFER_BYTES)) / 1e6;
        },
        lastEpoch,
      );
    }
    case 'refScript':
      return stepSeries(
        events,
        (e) => {
          const v = changedValue(e, field);
          return v === null ? null : refScriptFeeLovelace(v, REF_SCRIPT_EXAMPLE_BYTES) / 1e6;
        },
        lastEpoch,
      );
    case 'minUtxo':
      // A per word rate uses the Alonzo size of the output, from the value as logged on chain.
      return stepSeries(
        events,
        (e) => {
          const c = e.changes.find((x) => x.field === field);
          if (!c || c.after === null) return null;
          const perWord = c.rawUnit === 'perWord' && c.rawAfter !== null;
          return plainOutputMinLovelace(Number(perWord ? c.rawAfter : c.after), perWord) / 1e6;
        },
        lastEpoch,
      );
    case 'deposit':
      return stepSeries(
        events,
        (e) => {
          const v = changedValue(e, field);
          return v === null ? null : v / 1e6;
        },
        lastEpoch,
      );
    case 'reward':
    case 'saturation': {
      const rewardMetric = metric === 'treasuryPerEpoch' ? 'treasury' : metric === 'saturationPointAda' ? 'saturation' : 'return';
      return rewardSeries(
        totals,
        paramsAtFromLog(rows),
        rewardMetric,
      );
    }
    default:
      return null;
  }
}

/**
 * Reads a caller loads once for many pages (the card list): the log state,
 * the open proposals and the epoch totals. A field left undefined is read here.
 */
export interface SharedPageData {
  lastEpoch: number | null;
  open?: Map<string, OpenProposal[]>;
  totals?: EpochTotalsRow[];
}

/** The log state and the log rows of the fields up to it, read together so they agree. */
async function logRowsWithState(db: D1Database, fields: readonly string[]): Promise<[number | null, DbRow[]]> {
  const [state, rows] = await db.batch([
    db.prepare('SELECT last_epoch FROM param_log_state WHERE id = 1'),
    db
      .prepare(
        `SELECT param_key, epoch, value_json, gov_action_id FROM param_changes
         WHERE epoch <= (SELECT last_epoch FROM param_log_state WHERE id = 1) AND param_key IN (${fields.map(() => '?').join(', ')})`,
      )
      .bind(...fields),
  ]);
  return [(state.results[0] as { last_epoch: number } | undefined)?.last_epoch ?? null, rows.results as DbRow[]];
}

/** The log rows of the fields up to a known epoch. */
async function logRowsUpTo(db: D1Database, fields: readonly string[], lastEpoch: number | null): Promise<DbRow[]> {
  if (lastEpoch === null) return [];
  const { results } = await db
    .prepare(
      `SELECT param_key, epoch, value_json, gov_action_id FROM param_changes
       WHERE epoch <= ? AND param_key IN (${fields.map(() => '?').join(', ')})`,
    )
    .bind(lastEpoch, ...fields)
    .all<DbRow>();
  return results;
}

/**
 * One parameter's page: today's value, its history, open proposals and effect
 * series. Null for an unknown slug. With `shared` the reads it carries are not
 * repeated and unlinked changes are not logged again for every page.
 */
export async function loadParamPage(
  db: D1Database,
  cfg: NetworkConfig,
  slug: string,
  now: number,
  shared?: SharedPageData,
): Promise<ParamPage | null> {
  const entry = archiveBySlug(slug);
  if (!entry) return null;

  const fields = [...new Set([...entry.koiosFields, 'protocol_major', ...dependencyFields(entry)])];
  const [[lastEpoch, dbRows], open, totals] = await Promise.all([
    shared === undefined
      ? logRowsWithState(db, fields)
      : logRowsUpTo(db, fields, shared.lastEpoch).then((r): [number | null, DbRow[]] => [shared.lastEpoch, r]),
    shared?.open !== undefined ? shared.open : loadOpenProposals(db),
    !usesRewardModel(entry) ? ([] as EpochTotalsRow[]) : shared?.totals !== undefined ? shared.totals : loadEpochTotals(db),
  ]);
  const freshness = freshnessOf(lastEpoch, cfg, now);
  const rows = toLogRows(dbRows);
  const timeline = majorTimeline(rows);
  const events = historyEvents(entry, rows, timeline, cfg.network, { warnUnlinked: shared === undefined });
  // Totals bounded to the log, so no epoch is paired with parameters the log has not reached.
  const inScope = lastEpoch === null ? [] : totals.filter((t) => t.epoch <= lastEpoch);
  const inForce = valuesInForce(rows, timeline);
  if (entry.retiredSinceMajor !== null) for (const f of entry.koiosFields) delete inForce[f];

  return {
    entry,
    current: currentValue(entry, rows, timeline),
    events,
    open: open.get(entry.ledgerKey) ?? [],
    freshness,
    series: effectSeries(entry, events, rows, timeline, inScope, lastEpoch, cfg),
    seriesMetric: seriesMetricOf(entry),
    latestTotals: inScope.at(-1) ?? null,
    inForce,
    eraMarks: timeline.map(([epoch, major]) => ({ epoch, name: hardForkLabel(major) })),
  };
}
