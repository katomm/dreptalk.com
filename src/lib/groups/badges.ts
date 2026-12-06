import type { DrepGroupChip } from '@/lib/db/drepGroups.js';
import { shortGroupId } from './view.js';

/** How many group badges a list row shows before the rest collapse into "+N". */
export const BADGE_MAX = 2;

export type GroupBadge = DrepGroupChip & { label: string };

/** Split a DRep's groups into the badges shown, the count hidden and the hidden labels. */
export function badgeSplit(
  groups: DrepGroupChip[],
  max = BADGE_MAX,
): { shown: GroupBadge[]; more: number; rest: string[] } {
  const labelled = groups.map((g) => ({ ...g, label: g.name ?? shortGroupId(g.groupId) }));
  const rest = labelled.slice(max).map((g) => g.label);
  return { shown: labelled.slice(0, max), more: rest.length, rest };
}
