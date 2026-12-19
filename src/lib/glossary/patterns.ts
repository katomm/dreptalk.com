// Term-detection patterns for in-page glossary marking, used by the
// client-side walker in components/glossary/GlossaryTerms.astro.
//
// Order matters: longer, more specific phrases come first so they win when
// several patterns could match the same text. Each `key` must be the id of an
// entry in src/content/glossary/. Patterns must not carry the /g flag: the
// walker relies on exec() returning the first match of each text node.

// Basic terms are what every DRep already knows (DRep, voting power, ...).
// Advanced terms are the rarer governance action types worth a definition
// even for that audience. Only the automatic linking reads the tier, every
// entry keeps its glossary page.
export type GlossaryTier = 'basic' | 'advanced';

// Which terms a page links: 'all' for newcomer pages like the help guides,
// 'advanced' for pages read by DReps.
export type GlossaryLevel = 'all' | 'advanced';

export interface GlossaryPattern {
  key: string;
  tier: GlossaryTier;
  regex: RegExp;
}

export interface TermMatch {
  key: string;
  index: number;
  length: number;
}

/** Patterns a page at the given level links. */
export function patternsFor(level: GlossaryLevel = 'all'): GlossaryPattern[] {
  return level === 'advanced' ? GLOSSARY_PATTERNS.filter((p) => p.tier === 'advanced') : GLOSSARY_PATTERNS;
}

/** True when the glossary entry with this key is an advanced term. */
export function isAdvancedTerm(key: string): boolean {
  return GLOSSARY_PATTERNS.some((p) => p.key === key && p.tier === 'advanced');
}

/**
 * Earliest match in `text` across the patterns of `level` whose key is not in
 * `seen`. Ties on index go to the earlier pattern, which is what makes the
 * longer-phrases-first ordering below binding.
 */
export function firstMatch(text: string, seen?: ReadonlySet<string>, level: GlossaryLevel = 'all'): TermMatch | undefined {
  let best: TermMatch | undefined;
  for (const { key, tier, regex } of GLOSSARY_PATTERNS) {
    if (seen?.has(key) || (level === 'advanced' && tier !== 'advanced')) continue;
    const m = regex.exec(text);
    if (m && (!best || m.index < best.index)) best = { key, index: m.index, length: m[0].length };
  }
  return best;
}

export const GLOSSARY_PATTERNS: GlossaryPattern[] = [
  // Multi-word phrases first so they win over their substrings.
  { key: 'update-constitutional-committee', tier: 'advanced', regex: /\bupdate (?:the |of )?constitutional committee\b/i },
  { key: 'motion-of-no-confidence', tier: 'advanced', regex: /\bmotions? of no[ -]confidence\b|\bno[ -]confidence\b/i },
  { key: 'constitutional-committee', tier: 'basic', regex: /\bconstitutional committee\b/i },
  { key: 'protocol-parameter-change', tier: 'basic', regex: /\b(?:protocol )?parameter changes?\b/i },
  { key: 'hard-fork-initiation', tier: 'advanced', regex: /\bhard[ -]fork(?: initiation)?s?\b/i },
  { key: 'treasury-withdrawal', tier: 'basic', regex: /\btreasury withdrawals?\b/i },
  { key: 'governance-action', tier: 'basic', regex: /\bgovernance actions?\b/i },
  { key: 'new-constitution', tier: 'advanced', regex: /\bnew constitution\b|\bguardrails(?: script)?\b/i },
  { key: 'info-action', tier: 'advanced', regex: /\binfo actions?\b/i },
  { key: 'voting-power', tier: 'basic', regex: /\bvoting power\b/i },
  { key: 'vote-rationale', tier: 'basic', regex: /\b(?:vote )?rationales?\b/i },
  { key: 'spo', tier: 'basic', regex: /\bSPOs?\b|\bstake pool operators?\b/i },
  // Deliberately not case-insensitive: a bech32 id like "drep1..." must not
  // match, and the spelled-out form appears in title or sentence case only.
  { key: 'drep', tier: 'basic', regex: /\b[Dd]Reps?\b|\b[Dd]elegated [Rr]epresentatives?\b/ },
  { key: 'delegation', tier: 'basic', regex: /\bdelegations?\b/i },
  { key: 'abstain', tier: 'basic', regex: /\babstain(?:ed|s|ing)?\b/i },
  { key: 'proposer', tier: 'basic', regex: /\bproposers?\b/i },
];
