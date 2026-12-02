// The internal vote of a committee member: CIP-136 body.internalVote, the count
// of how the people behind one seat voted. Pure, no I/O. The document is
// untrusted, so only whole numbers in a sane range are kept. againstVote is not
// read: the CIP words it unclearly and real documents leave it at zero.
import { jsonLdValue } from './metadata.js';

export interface CcInternalVote {
  constitutional: number;
  unconstitutional: number;
  abstain: number;
  didNotVote: number;
}

const FIELDS: readonly (readonly [keyof CcInternalVote, string])[] = [
  ['constitutional', 'constitutional'],
  ['unconstitutional', 'unconstitutional'],
  ['abstain', 'abstain'],
  ['didNotVote', 'did not vote'],
];

const MAX_COUNT = 999;

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function count(v: unknown): number {
  const u = jsonLdValue(v);
  return typeof u === 'number' && Number.isInteger(u) && u > 0 && u <= MAX_COUNT ? u : 0;
}

/** The counts in an internalVote object, or null when none is above zero. */
function countsFrom(v: unknown): CcInternalVote | null {
  const iv = asRecord(v);
  const out = {
    constitutional: count(iv.constitutional),
    unconstitutional: count(iv.unconstitutional),
    abstain: count(iv.abstain),
    didNotVote: count(iv.didNotVote),
  };
  return FIELDS.some(([key]) => out[key] > 0) ? out : null;
}

/** The internal vote of a rationale document, or null when it states none. */
export function internalVoteFromDoc(doc: unknown): CcInternalVote | null {
  return countsFrom(asRecord(asRecord(doc).body).internalVote);
}

/** The stored JSON form back to counts, null on anything unreadable. */
export function parseInternalVote(stored: string | null | undefined): CcInternalVote | null {
  if (!stored) return null;
  try {
    return countsFrom(JSON.parse(stored));
  } catch {
    return null;
  }
}

/** "4 unconstitutional, 2 abstain, 1 did not vote": the counts above zero, in the CIP's order. */
export function formatInternalVote(iv: CcInternalVote): string {
  return FIELDS.filter(([key]) => iv[key] > 0)
    .map(([key, label]) => `${iv[key]} ${label}`)
    .join(', ');
}
