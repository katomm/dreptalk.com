import { ARCHETYPE_IDS } from './archetype.js';
import type { ArchetypeId } from './types.js';

/** How many recaps got each governance type, most common first. The fixed archetype order breaks ties, types nobody got are left out. */
export function recapTypeCounts(archetypes: readonly ArchetypeId[]): { id: ArchetypeId; count: number }[] {
  const counts = new Map<ArchetypeId, number>();
  for (const a of archetypes) counts.set(a, (counts.get(a) ?? 0) + 1);
  return ARCHETYPE_IDS.filter((id) => counts.has(id))
    .map((id) => ({ id, count: counts.get(id) ?? 0 }))
    .sort((a, b) => b.count - a.count);
}
