// The history of one archive parameter from the param_changes log: today's
// value and one event per epoch that changed it, with who decided the change.
// Pure, the page loads the rows and the protocol major timeline.
import type { CardanoNetwork } from '../config/network.js';
import type { ArchiveEntry } from './archive.js';
import { BOOTSTRAP_END_MAJOR, CONWAY_MAJOR, eraName, updateProposalTxIds } from './eras.js';

export interface LogRow {
  paramKey: string;
  epoch: number;
  valueJson: string;
  govActionId: string | null;
}

export type Decider =
  | { kind: 'updateProposal'; txIds: readonly string[] }
  | { kind: 'conwayGenesis' }
  | { kind: 'govAction'; id: string }
  | { kind: 'unlinked' }
  /** The field's first logged value. */
  | { kind: 'first' };

export interface HistoryChange {
  field: string;
  /** Normalised values (per byte for the UTxO cost), null for cost models and retired fields. */
  before: string | null;
  after: string | null;
  /** The logged values as they were on chain. */
  rawBefore: string | null;
  rawAfter: string | null;
  /** The unit of rawAfter when it differs from the normalised unit (per word UTxO cost before Babbage). */
  rawUnit: 'perWord' | null;
  /** The unit of rawBefore when it differs from the normalised unit (per word UTxO cost before Babbage). */
  rawUnitBefore: 'perWord' | null;
}

export interface HistoryEvent {
  epoch: number;
  /** The ledger era at the event's epoch. */
  era: string;
  /** The hard fork (protocol version) name at the event's epoch. */
  eraName: string;
  changes: HistoryChange[];
  decider: Decider;
  /** Between the Chang hard fork and the end of the Conway bootstrap phase. */
  bootstrap: boolean;
  /** The parameter stopped existing here, the event keeps no value. */
  retirement: boolean;
}

// coins_per_utxo_size was per word before Babbage, per byte since.
const PER_WORD_FIELD = 'coins_per_utxo_size';
const PER_BYTE_SINCE_MAJOR = 7;

const DECIMAL = /^(-?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i;

/** A decimal as digits and a scale (value = digits / 10^scale), or null when not a number. */
function parseDecimal(text: string): { neg: boolean; digits: bigint; scale: number } | null {
  const m = DECIMAL.exec(text.trim());
  if (!m) return null;
  const frac = m[3] ?? '';
  return { neg: m[1] === '-', digits: BigInt(m[2] + frac), scale: frac.length - Number(m[4] ?? 0) };
}

function formatDecimal(neg: boolean, digits: bigint, scale: number): string {
  let s = digits.toString();
  if (scale <= 0) {
    s = digits === 0n ? '0' : s + '0'.repeat(-scale);
  } else {
    s = s.padStart(scale + 1, '0');
    s = `${s.slice(0, -scale)}.${s.slice(-scale)}`.replace(/\.?0+$/, '');
  }
  return neg && s !== '0' ? `-${s}` : s;
}

/** A scalar value as a decimal string, null for 'null' and for objects (cost models). */
function rawValue(valueJson: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(valueJson);
  } catch {
    return null;
  }
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = parseDecimal(String(v));
  return d ? formatDecimal(d.neg, d.digits, d.scale) : String(v);
}

function isPerWord(field: string, major: number): boolean {
  return field === PER_WORD_FIELD && major < PER_BYTE_SINCE_MAJOR;
}

/** A logged value as a plain decimal string, per word values converted to per byte. */
export function normaliseValue(field: string, valueJson: string, majorAtEpoch: number): string | null {
  const raw = rawValue(valueJson);
  if (raw === null || !isPerWord(field, majorAtEpoch)) return raw;
  const d = parseDecimal(raw);
  if (!d) return raw;
  // Divide by 8 exactly: times 125, three more decimal places.
  return formatDecimal(d.neg, d.digits * 125n, d.scale + 3);
}

/** The protocol major version per epoch it changed, from the protocol_major rows. */
export function majorTimeline(rows: readonly LogRow[]): [epoch: number, major: number][] {
  const out: [number, number][] = [];
  for (const r of [...rows].filter((r) => r.paramKey === 'protocol_major').sort((a, b) => a.epoch - b.epoch)) {
    const major = Number(rawValue(r.valueJson));
    if (!Number.isFinite(major)) continue;
    if (out.length > 0 && out[out.length - 1][1] === major) continue;
    out.push([r.epoch, major]);
  }
  return out;
}

/** The protocol major version in force at an epoch, 0 before the first logged one. */
export function majorAt(timeline: readonly [number, number][], epoch: number): number {
  let major = 0;
  for (const [e, m] of timeline) {
    if (e > epoch) break;
    major = m;
  }
  return major;
}

function firstEpochWithMajor(timeline: readonly [number, number][], min: number): number | null {
  return timeline.find(([, m]) => m >= min)?.[0] ?? null;
}

function entryRows(entry: ArchiveEntry, rows: readonly LogRow[]): LogRow[] {
  return rows.filter((r) => entry.koiosFields.includes(r.paramKey)).sort((a, b) => a.epoch - b.epoch);
}

/** The first epoch of a retired entry's rows that falls in or after the retiring version. */
function retirementEpoch(entry: ArchiveEntry, rows: readonly LogRow[], timeline: readonly [number, number][]): number | null {
  const retired = entry.retiredSinceMajor;
  if (retired === null) return null;
  return rows.find((r) => majorAt(timeline, r.epoch) >= retired)?.epoch ?? null;
}

/**
 * Today's value per field: the newest value before any retirement row, 'null'
 * rows skipped. retiredSince is the era that removed the parameter, once the
 * timeline has reached it.
 */
export function currentValue(
  entry: ArchiveEntry,
  rows: readonly LogRow[],
  timeline: readonly [number, number][],
): { values: Record<string, string>; retiredSince: string | null } {
  const own = entryRows(entry, rows);
  const cut = retirementEpoch(entry, own, timeline);
  const values: Record<string, string> = {};
  for (const r of own) {
    if (cut !== null && r.epoch >= cut) break;
    const v = normaliseValue(r.paramKey, r.valueJson, majorAt(timeline, r.epoch));
    if (v !== null) values[r.paramKey] = v;
  }
  const latestMajor = timeline.length > 0 ? timeline[timeline.length - 1][1] : 0;
  const retired = entry.retiredSinceMajor;
  const retiredSince = retired !== null && latestMajor >= retired ? (eraName(retired)?.era ?? null) : null;
  return { values, retiredSince };
}

/**
 * One event per epoch that changed the entry, oldest first. A Conway change
 * without a linked governance action is logged unless warnUnlinked is false.
 */
export function historyEvents(
  entry: ArchiveEntry,
  rows: readonly LogRow[],
  timeline: readonly [number, number][],
  network: CardanoNetwork,
  opts: { warnUnlinked?: boolean } = {},
): HistoryEvent[] {
  const warnUnlinked = opts.warnUnlinked ?? true;
  const own = entryRows(entry, rows);
  const cut = retirementEpoch(entry, own, timeline);
  const changEpoch = firstEpochWithMajor(timeline, CONWAY_MAJOR);
  const bootstrapEnd = firstEpochWithMajor(timeline, BOOTSTRAP_END_MAJOR) ?? Number.POSITIVE_INFINITY;
  const isCostModel = entry.ledgerKey === 'costModels';

  const byEpoch = new Map<number, LogRow[]>();
  for (const r of own) {
    if (cut !== null && r.epoch > cut) break;
    const group = byEpoch.get(r.epoch);
    if (group) group.push(r);
    else byEpoch.set(r.epoch, [r]);
  }

  const prev = new Map<string, { value: string | null; raw: string | null; perWord: boolean }>();
  const events: HistoryEvent[] = [];
  for (const [epoch, group] of byEpoch) {
    const major = majorAt(timeline, epoch);
    const retirement = epoch === cut;
    const allFirst = group.every((r) => !prev.has(r.paramKey));
    const changes: HistoryChange[] = group.map((r) => {
      const before = prev.get(r.paramKey) ?? { value: null, raw: null, perWord: false };
      const keep = !isCostModel && !retirement;
      const after = keep ? normaliseValue(r.paramKey, r.valueJson, major) : null;
      const rawAfter = keep ? rawValue(r.valueJson) : null;
      const perWord = rawAfter !== null && isPerWord(r.paramKey, major);
      prev.set(r.paramKey, { value: after, raw: rawAfter, perWord });
      return {
        field: r.paramKey,
        before: before.value,
        after,
        rawBefore: before.raw,
        rawAfter,
        rawUnit: perWord ? 'perWord' : null,
        rawUnitBefore: before.perWord ? 'perWord' : null,
      };
    });

    const info = eraName(major);
    const event: HistoryEvent = {
      epoch,
      era: info?.era ?? `Protocol version ${major}`,
      eraName: info?.name ?? `Protocol version ${major}`,
      changes,
      decider: retirement ? retirementDecider(group, epoch, major, changEpoch, network) : decide(group, epoch, major, allFirst, changEpoch, network),
      bootstrap: changEpoch !== null && epoch > changEpoch && epoch < bootstrapEnd,
      retirement,
    };
    if (warnUnlinked && event.decider.kind === 'unlinked') {
      console.warn(`param history: ${entry.slug} changed in epoch ${epoch} without a linked governance action`);
    }
    events.push(event);
  }

  // A retired parameter without a log row at its hard fork (decentralisation
  // stayed at 0 until Babbage removed it) still gets its retirement event.
  const retired = entry.retiredSinceMajor;
  const retiredAt = retired === null ? null : firstEpochWithMajor(timeline, retired);
  if (cut === null && retiredAt !== null && prev.size > 0) {
    const major = majorAt(timeline, retiredAt);
    const info = eraName(major);
    events.push({
      epoch: retiredAt,
      era: info?.era ?? `Protocol version ${major}`,
      eraName: info?.name ?? `Protocol version ${major}`,
      changes: [...prev].map(([field, before]) => ({
        field,
        before: before.value,
        after: null,
        rawBefore: before.raw,
        rawAfter: null,
        rawUnit: null,
        rawUnitBefore: before.perWord ? 'perWord' : null,
      })),
      decider: retirementDecider([], retiredAt, major, changEpoch, network),
      bootstrap: changEpoch !== null && retiredAt > changEpoch && retiredAt < bootstrapEnd,
      retirement: true,
    });
  }
  return events;
}

/** A retirement comes with its hard fork: the update proposal up to Chang, the normal rules after. */
function retirementDecider(
  group: readonly LogRow[],
  epoch: number,
  major: number,
  changEpoch: number | null,
  network: CardanoNetwork,
): Decider {
  if (major <= CONWAY_MAJOR) return { kind: 'updateProposal', txIds: updateProposalTxIds(network, major) };
  return decide(group, epoch, major, false, changEpoch, network);
}

function decide(
  group: readonly LogRow[],
  epoch: number,
  major: number,
  allFirst: boolean,
  changEpoch: number | null,
  network: CardanoNetwork,
): Decider {
  const linked = group.find((r) => r.govActionId !== null);
  if (linked?.govActionId) return { kind: 'govAction', id: linked.govActionId };
  if (group.some((r) => r.paramKey === 'protocol_major') && major <= CONWAY_MAJOR) {
    return { kind: 'updateProposal', txIds: updateProposalTxIds(network, major) };
  }
  if (epoch === changEpoch) return { kind: 'conwayGenesis' };
  // A first logged value came from genesis or a hard fork, never from an update proposal.
  if (allFirst) return { kind: 'first' };
  if (major < CONWAY_MAJOR) return { kind: 'updateProposal', txIds: [] };
  return { kind: 'unlinked' };
}

/** How often the parameter changed: every event after the first, retirement excluded. */
export function changeCount(events: readonly HistoryEvent[]): number {
  return events.slice(1).filter((e) => !e.retirement).length;
}
