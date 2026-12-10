/**
 * Removes invisible formatting characters (zero-width spaces, bidi controls, BOM), collapses
 * every whitespace run — including line breaks — into a single space and trims the result.
 * Task titles are single-line by design.
 */
export function normalizeSingleLine(value: string): string {
  return value
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
