/**
 * The contiguous run of epoch rows that follows `after` (any first epoch when
 * `after` is negative), or null when the answer is malformed: a row whose epoch is
 * not an integer, or epochs not ascending. A gap is not malformed, the run just
 * ends before it, so the missing epoch is asked for again on the next sync.
 */
export function contiguousRun<T>(rows: readonly T[], after: number, epochOf: (r: T) => unknown): { epoch: number; row: T }[] | null {
  const run: { epoch: number; row: T }[] = [];
  let prev = -Infinity;
  let expected = after >= 0 ? after + 1 : null;
  let ended = false;
  for (const row of rows) {
    const epoch = epochOf(row);
    if (typeof epoch !== 'number' || !Number.isInteger(epoch) || epoch <= prev) return null;
    prev = epoch;
    if (!ended && (expected === null || epoch === expected)) {
      run.push({ epoch, row });
      expected = epoch + 1;
    } else {
      ended = true;
    }
  }
  return run;
}
