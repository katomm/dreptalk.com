/** First character of a name for the avatar fallback, safe for emoji and CJK. */
export function initial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '';
}
