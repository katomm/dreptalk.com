// The internal vote of a committee member: CIP-136 body.internalVote, the count
// of how the people behind one seat voted. Pure, no I/O. The document is
// untrusted, so a count is kept only when every number it states is a whole
// number in a sane range: a partial count would read as the full one. againstVote
// is not read: the CIP words it unclearly and real documents leave it at zero.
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

/** One count: 0 when the field is absent, null when it holds anything but a whole number in range. */
function count(v: unknown): number | null {
  const u = jsonLdValue(v);
  if (u == null) return 0;
  return typeof u === 'number' && Number.isInteger(u) && u >= 0 && u <= MAX_COUNT ? u : null;
}

/** The counts in an internalVote object, or null when none is above zero or one is unreadable. */
function countsFrom(v: unknown): CcInternalVote | null {
  const iv = asRecord(v);
  const constitutional = count(iv.constitutional);
  const unconstitutional = count(iv.unconstitutional);
  const abstain = count(iv.abstain);
  const didNotVote = count(iv.didNotVote);
  if (constitutional == null || unconstitutional == null || abstain == null || didNotVote == null) return null;
  const out = { constitutional, unconstitutional, abstain, didNotVote };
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
