// Rank helpers for the recap. midRank only selects cards and archetypes.
// strictShareBelow is the number printed to people, true for every DRep that
// shares the value. Both expect `values` to include the DRep itself.

/** Share in [0, 1] of values below v, counting half of the ties as below. */
export function midRank(values: number[], v: number): number {
  if (values.length === 0) return 0;
  let below = 0;
  let equal = 0;
  for (const x of values) {
    if (x < v) below++;
    else if (x === v) equal++;
  }
  return (below + equal / 2) / values.length;
}

/** Integer percent of values strictly below v, floored. */
export function strictShareBelow(values: number[], v: number): number {
  if (values.length === 0) return 0;
  const below = values.filter((x) => x < v).length;
  return Math.floor((below * 100) / values.length);
}
