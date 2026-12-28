import { parseHappenedOnSuffix, type JournalDbTimePrecision } from './journalOccurrenceWrite';

/**
 * Occurrence date for a sentence that came out of an imported message.
 *
 * Import paths append "(This happened on YYYY-MM-DD.)" once, at the end of
 * the message. Ingestion then splits the message into sentences, so only the
 * last one still carries the date. Each sentence has to read it back from the
 * whole source message or it lands on import day.
 */
export type ImportedMessageOccurrence = {
  occurredAt: string;
  precision: Extract<JournalDbTimePrecision, 'day' | 'month' | 'year'>;
};

const SUFFIX_GLOBAL_RE = /\(This happened on [^)]*\)/gi;
const FUTURE_GRACE_MS = 24 * 60 * 60 * 1000;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Importers write a month as its first day and a year as January 1. Only call
 * that a real day (or month) when the message itself says so.
 */
function statedPrecision(iso: string, body: string): ImportedMessageOccurrence['precision'] {
  const day = iso.slice(0, 10);
  const [year, month, dayOfMonth] = day.split('-');
  if (dayOfMonth !== '01' || body.includes(day)) return 'day';

  const name = MONTHS[Number(month) - 1];
  const monthPattern = `\\b(?:${name}|${name.slice(0, 3)})\\.?`;
  const firstOfMonth = `${monthPattern} (?:1|1st|first)\\b|\\b(?:1|1st|first)(?: of)? ${monthPattern}(?!\\w)`;
  if (new RegExp(firstOfMonth, 'i').test(body)) return 'day';
  if (month !== '01') return 'month';

  const namesJanuary =
    body.includes(`${year}-01`) || new RegExp(`${monthPattern},? ${year}\\b`, 'i').test(body);
  return namesJanuary ? 'month' : 'year';
}

/** Null when the message states no date, several different dates, or a future one. */
export function importedMessageOccurrence(
  messageContent: string | null | undefined,
  now: Date = new Date(),
): ImportedMessageOccurrence | null {
  const content = messageContent ?? '';
  const stated = new Set(
    (content.match(SUFFIX_GLOBAL_RE) ?? [])
      .map((suffix) => parseHappenedOnSuffix(suffix))
      .filter((date): date is string => date !== null),
  );
  if (stated.size !== 1) return null;

  const [occurredAt] = stated;
  if (Date.parse(occurredAt) > now.getTime() + FUTURE_GRACE_MS) return null;
  return {
    occurredAt,
    precision: statedPrecision(occurredAt, content.replace(SUFFIX_GLOBAL_RE, '')),
  };
}
