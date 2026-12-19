// Links into the protocol parameter archive from other pages: the rows of a
// ParameterChange proposal and the guardrail IDs of the constitution page.
// Pure, the proposal page loads the change summaries.
import { type ArchiveEntry, archiveByLedgerKey, archivePath } from './archive.js';
import { GUARDRAILS } from './guardrails.js';

/** How often a parameter changed, counted like the overview: one per change epoch. */
export interface ChangeSummary {
  changes: number;
  /** The hard fork name of the first logged value. */
  sinceEra: string;
  /** The hard fork name of the last change, null when it never changed. */
  lastEra: string | null;
}

/** "changed 3 times since Shelley, last in Alonzo", or null without a summary. */
export function changeSentence(summary: ChangeSummary | null | undefined): string | null {
  if (!summary) return null;
  if (summary.changes === 0 || summary.lastEra === null) return `unchanged since ${summary.sinceEra}`;
  const times = summary.changes === 1 ? 'once' : `${summary.changes} times`;
  return `changed ${times} since ${summary.sinceEra}, last in ${summary.lastEra}`;
}

export interface ParamArchiveLink {
  href: string;
  note: string | null;
}

/**
 * The archive link of a proposal row, keyed by its Conway ledger key. Null for
 * a parameter the archive does not know. The note is left out when the
 * summaries are not loaded.
 */
export function paramArchiveLink(
  registryKey: string | null,
  summaries: ReadonlyMap<string, ChangeSummary> | null,
): ParamArchiveLink | null {
  const entry = registryKey === null ? null : archiveByLedgerKey(registryKey);
  if (!entry) return null;
  return { href: archivePath(entry.slug), note: changeSentence(summaries?.get(entry.ledgerKey)) };
}

// Guardrail ID to the ledger keys whose rules carry it. Rules shared by
// several parameters (network rules, voting thresholds, the per block and per
// transaction pairs) have no single page to link to.
const KEYS_BY_GUARDRAIL = new Map<string, Set<string>>();
for (const [key, rails] of Object.entries(GUARDRAILS)) {
  for (const g of rails ?? []) {
    const keys = KEYS_BY_GUARDRAIL.get(g.id) ?? new Set<string>();
    keys.add(key);
    KEYS_BY_GUARDRAIL.set(g.id, keys);
  }
}

/** The archive entry a guardrail ID belongs to, null when it belongs to none or to several. */
export function guardrailParam(id: string): ArchiveEntry | null {
  const [key, ...others] = KEYS_BY_GUARDRAIL.get(id) ?? [];
  return key === undefined || others.length > 0 ? null : archiveByLedgerKey(key);
}
