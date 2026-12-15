// URLs of the constitution viewer. The version in force lives at the bare
// path, an older one under the epoch that enacted it.
export function constitutionPath(enactedEpoch: number | null): string {
  return enactedEpoch == null ? '/constitution/' : `/constitution/epoch-${enactedEpoch}/`;
}

/** The enactment epoch in a version segment ("epoch-542"), or null. */
export function parseVersionSegment(segment: string | undefined): number | null {
  const m = segment?.match(/^epoch-(\d{1,6})$/);
  return m ? Number(m[1]) : null;
}
