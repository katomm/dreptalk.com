// Shared CSV field escaping (RFC 4180), used by every CSV export route so the
// quoting rules cannot drift between them.

/**
 * A text field for CSV. A value a spreadsheet would read as a formula (leading
 * =, +, -, @, tab or carriage return) gets a leading single quote, then it is
 * wrapped in double quotes if it may contain a comma, quote, or newline.
 */
export function csvField(raw: string): string {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
