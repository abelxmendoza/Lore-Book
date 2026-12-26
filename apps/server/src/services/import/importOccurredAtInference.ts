/**
 * Pure occurrence-date inference for imported lore.
 *
 * Two shapes carry a trustworthy date:
 * 1. The explicit suffix imports append: "(This happened on YYYY-MM-DD.)"
 * 2. Year-prefixed import stories whose year is only in the text, e.g.
 *    "In 2009, my email history shows purchases involving …" or
 *    "In 2022, my ChatGPT conversations show …". These are produced by the
 *    email / ChatGPT / social history importers (and by agents ingesting
 *    those stories via MCP without an occurredAt), so the year in the
 *    prefix IS the story's year. They re-date to Jan 1 of that year.
 *
 * False-positive guard: a bare "In YYYY, …" opening is only trusted when
 * it matches a known importer pattern, or when the entry's provenance
 * metadata names an email/ChatGPT/social import. Ordinary chat that
 * happens to start "In 2019, I moved…" is never re-dated.
 */

export const IMPORT_OCCURRED_SUFFIX = /\(This happened on (\d{4}-\d{2}-\d{2})\.\)\s*$/;

/** Known importer story openings; capture group 1 is the story year. */
const KNOWN_IMPORT_YEAR_PATTERNS: RegExp[] = [
  /^In (\d{4}), my email history shows\b/,
  /^In (\d{4}), my ChatGPT (?:conversations show|history shows)\b/,
  /^In (\d{4}), my [\w' -]+ posts show\b/,
];

const GENERIC_YEAR_PREFIX = /^In (\d{4}),/;

/** Provenance values that mark an entry as an email/ChatGPT/social import. */
const IMPORT_PROVENANCE = /(?:^|[:_-])(email|gmail|yahoo|chatgpt|social)(?:$|[:_-])/i;

function isPlausibleYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1950 && year <= new Date().getUTCFullYear();
}

function provenanceOf(metadata: Record<string, unknown> | null | undefined): string {
  if (!metadata) return '';
  for (const key of ['source', 'provenance', 'importSource']) {
    const value = metadata[key];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}

/**
 * Infer an ISO occurredAt for an imported entry, or undefined when the
 * text/provenance does not carry a trustworthy date.
 */
export function inferImportOccurredAt(
  content: string | null | undefined,
  metadata?: Record<string, unknown> | null,
): string | undefined {
  const text = (content ?? '').trim();
  if (!text) return undefined;

  const suffix = IMPORT_OCCURRED_SUFFIX.exec(text);
  if (suffix) {
    const [y, m, d] = suffix[1].split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m - 1 &&
      check.getUTCDate() === d &&
      isPlausibleYear(y)
    ) {
      return `${suffix[1]}T00:00:00.000Z`;
    }
    return undefined;
  }

  for (const pattern of KNOWN_IMPORT_YEAR_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      const year = Number(match[1]);
      return isPlausibleYear(year) ? `${year}-01-01T00:00:00.000Z` : undefined;
    }
  }

  // Generic year prefix: only with explicit import provenance.
  if (IMPORT_PROVENANCE.test(provenanceOf(metadata))) {
    const match = GENERIC_YEAR_PREFIX.exec(text);
    if (match) {
      const year = Number(match[1]);
      return isPlausibleYear(year) ? `${year}-01-01T00:00:00.000Z` : undefined;
    }
  }

  return undefined;
}
