// Names that SundaeSwap treasury contracts publish for themselves on chain
// (TOM metadata standard, transaction metadata label 1694). Pure: the sync
// phase gathers the Koios facts, this module decides.
//
// A contract instance is the policy of a one-shot REGISTRY token. Its UTxO
// holds the script registry datum, whose field 0 is the treasury script
// credential. An instance belongs to a recipient only when that credential is
// the recipient's own script hash, and its name is the `publish` label in the
// REGISTRY mint metadata. Labels elsewhere (fund, disburse) name other things.

import { isRecord } from '../util/isRecord.js';

export const REGISTRY_ASSET_HEX = '5245474953545259';
export const TOM_LABEL = '1694';
const POLICY_RE = /^[0-9a-f]{56}$/;
const MAX_LABEL = 120;

export class DatumUnreadable extends Error {}

/** Plutus JSON `constructor` as an own property, never the inherited Object.prototype.constructor. */
function ctor(v: Record<string, unknown>): unknown {
  return Object.hasOwn(v, 'constructor') ? (v as { constructor: unknown }).constructor : undefined;
}

/** `1694.instance` of one transaction's metadata (top level, next to `body`), lowercased, null unless a 56-hex policy id. */
export function tomInstance(metadata: Record<string, unknown> | null): string | null {
  const tom = metadata?.[TOM_LABEL];
  if (!isRecord(tom) || typeof tom.instance !== 'string') return null;
  const id = tom.instance.toLowerCase();
  return POLICY_RE.test(id) ? id : null;
}

/** The instances of several transactions, unique, first-seen order. */
export function candidateInstances(txMetadata: { metadata: Record<string, unknown> | null }[]): string[] {
  const seen = new Set<string>();
  for (const t of txMetadata) {
    const id = tomInstance(t.metadata);
    if (id) seen.add(id);
  }
  return [...seen];
}

/**
 * Treasury script hash (lowercased) from a registry datum as Koios datum_info
 * returns it. 'foreign' for a parsed datum of another layout. Throws for null
 * or anything that is not a parsed datum, so the caller retries later instead
 * of storing a negative result.
 */
export function registryTreasuryHash(datumValue: unknown): string | 'foreign' {
  if (!isRecord(datumValue) || typeof ctor(datumValue) !== 'number' || !Array.isArray(datumValue.fields)) {
    throw new DatumUnreadable('registry datum is not readable');
  }
  if (ctor(datumValue) !== 0) return 'foreign';
  const treasury = datumValue.fields[0];
  if (!isRecord(treasury) || ctor(treasury) !== 1 || !Array.isArray(treasury.fields)) return 'foreign';
  const inner = treasury.fields[0];
  if (!isRecord(inner) || typeof inner.bytes !== 'string') return 'foreign';
  const hash = inner.bytes.toLowerCase();
  return POLICY_RE.test(hash) ? hash : 'foreign';
}

/**
 * Control and format characters (bidi overrides, zero-width) out, whitespace
 * collapsed, at most 120 code points so a cut never splits a surrogate pair.
 * Null when nothing is left.
 */
export function cleanLabel(raw: string): string | null {
  const s = raw.replace(/\p{Cf}/gu, '').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const points = Array.from(s);
  return points.length > MAX_LABEL ? `${points.slice(0, MAX_LABEL - 1).join('')}…` : s;
}

/** The `publish` label from REGISTRY mint metadata, cleaned. Strings over 64 bytes arrive as arrays. */
export function publishLabel(mintMetadata: Record<string, unknown> | null, policyId: string): string | null {
  const tom = mintMetadata?.[TOM_LABEL];
  if (!isRecord(tom)) return null;
  if (typeof tom.instance === 'string' && tom.instance.toLowerCase() !== policyId.toLowerCase()) return null;
  const body = tom.body;
  if (!isRecord(body) || body.event !== 'publish') return null;
  const label = body.label;
  const text = typeof label === 'string' ? label : Array.isArray(label) && label.every((p) => typeof p === 'string') ? label.join('') : null;
  return text == null ? null : cleanLabel(text);
}

export interface CandidateFacts {
  instance: string;
  registryUtxos: number;
  treasuryHash: string | 'foreign' | null;
  mintTx: string | null;
  mintMetadata: Record<string, unknown> | null;
}

export type ContractNameResult =
  | { status: 'named'; instance: string; label: string; publishTx: string }
  | { status: 'none'; instance: string | null; reason: 'no-candidate' | 'no-match' | 'ambiguous' | 'no-label' };

export function resolveContractName(scriptHash: string, candidates: CandidateFacts[]): ContractNameResult {
  if (candidates.length === 0) return { status: 'none', instance: null, reason: 'no-candidate' };
  const hash = scriptHash.toLowerCase();
  const kept = candidates.filter((c) => c.registryUtxos === 1 && c.treasuryHash === hash);
  if (kept.length === 0) return { status: 'none', instance: null, reason: 'no-match' };
  if (kept.length > 1) return { status: 'none', instance: null, reason: 'ambiguous' };
  const [c] = kept;
  const label = publishLabel(c.mintMetadata, c.instance);
  if (label == null || c.mintTx == null) return { status: 'none', instance: c.instance, reason: 'no-label' };
  return { status: 'named', instance: c.instance, label, publishTx: c.mintTx };
}
