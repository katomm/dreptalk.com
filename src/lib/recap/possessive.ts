/** The name as a possessive: "YUTA's", but "Krypto Labs'" for a name ending in s. */
export function possessive(name: string): string {
  return /s$/i.test(name.trim()) ? `${name}'` : `${name}'s`;
}
