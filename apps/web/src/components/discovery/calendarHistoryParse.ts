/**
 * Calendar import — Google Calendar / Apple Calendar .ics exports become
 * dated life stories, parsed entirely in the browser like every other
 * Import Lore importer.
 *
 * - User drops an .ics file, or a Google Takeout Calendar .zip (only .ics
 *   members are read; everything else is skipped unread).
 * - Events cluster by month into previewable stories (a work calendar can
 *   hold thousands of events; one story per event would flood the graph).
 * - Own data only: attendee/organizer names and emails are never read into
 *   lore (only an attendee count), meeting links / dial-ins / passcodes are
 *   scrubbed, cancelled events are skipped, and secret-shaped text is
 *   dropped with the same rules as ChatGPT import.
 * - Recurring events are filed once at their first occurrence with the
 *   recurrence named — occurrences are never expanded or invented.
 * - Provenance import:calendar (client source 'calendar'; the server adds
 *   the `import:` prefix, same convention as mem / spotify-playlist).
 *
 * HONESTY: built from the iCalendar (RFC 5545) format and synthetic
 * fixtures. It has NOT yet been tested against a real Google/Apple export.
 * Preview-before-import is the safety net; the UI says so.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { looksLikeSecret } from './chatgptHistoryParse';

export const CALENDAR_IMPORT_SOURCE = 'calendar';

export type CalendarFile = { name: string; text: string };

export type CalendarEvent = {
  title: string;
  /** ISO date (YYYY-MM-DD) as written in the export. */
  date: string;
  location?: string;
  recurring?: string;
  attendeeCount: number;
};

export type CalendarParseResult = {
  entries: ImportLoreEntry[];
  events: CalendarEvent[];
  droppedSecrets: number;
  skippedCancelled: number;
};

/** An .ics member inside an export zip (skips macOS resource forks). */
export function isCalendarZipMember(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  if (base.startsWith('._') || name.includes('__MACOSX/')) return false;
  return /\.ics$/i.test(base);
}

export function isCalendarFile(name: string, text: string): boolean {
  return /\.ics$/i.test(name) || /BEGIN:VCALENDAR/.test(text.slice(0, 2000));
}

function unescapeIcs(value: string): string {
  return value
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Scrub meeting links, dial-ins, and passcodes out of kept text. */
function scrubMeetingDetails(value: string): string {
  return value
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b(zoom|google meet|microsoft teams|webex|join by phone|dial[- ]?in|meeting id|passcode|pin)\b[^.;]*/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .trim();
}

function validIsoDate(year: number, month: number, day: number): string | undefined {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * DTSTART value -> ISO date as written (20240115, 20240115T093000,
 * 20240115T093000Z). The written calendar date is kept rather than
 * converting timezones — the day the user saw on their calendar is the
 * day the story belongs to.
 */
function icsDate(value: string): string | undefined {
  const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!match) return undefined;
  return validIsoDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

const RECURRENCE_LABEL: Record<string, string> = {
  DAILY: 'daily',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

function recurrenceLabel(rrule: string): string | undefined {
  const freq = rrule.match(/FREQ=([A-Z]+)/i)?.[1]?.toUpperCase();
  return freq ? `recurring ${RECURRENCE_LABEL[freq] ?? freq.toLowerCase()}` : 'recurring';
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Cluster events by month into dated stories, chunked under a sane size. */
function eventsToStories(events: CalendarEvent[]): ImportLoreEntry[] {
  const byMonth = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = event.date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), event]);
  }
  const entries: ImportLoreEntry[] = [];
  for (const [month, monthEvents] of [...byMonth.entries()].sort()) {
    const [year, monthNumber] = month.split('-').map(Number);
    const heading = `Calendar — ${MONTH_NAMES[monthNumber - 1]} ${year}: ${monthEvents.length} event${monthEvents.length === 1 ? '' : 's'} on my calendar.`;
    const lines = monthEvents.map((event) => {
      const parts = [`${event.date} — ${event.title}`];
      if (event.location) parts.push(`at ${event.location}`);
      if (event.attendeeCount > 0) parts.push(`with ${event.attendeeCount} other${event.attendeeCount === 1 ? '' : 's'}`);
      if (event.recurring) parts.push(`(${event.recurring})`);
      return parts.join(' ');
    });
    let current = heading;
    let firstDate = monthEvents[0].date;
    for (const [index, line] of lines.entries()) {
      if (current.length + line.length + 1 > 6000 && current !== heading) {
        entries.push({ text: current, occurredAt: firstDate, source: CALENDAR_IMPORT_SOURCE });
        current = `${heading} (continued)`;
        firstDate = monthEvents[index].date;
      }
      current += `\n${line}`;
    }
    entries.push({ text: current, occurredAt: firstDate, source: CALENDAR_IMPORT_SOURCE });
  }
  return entries;
}

export function parseCalendarHistory(files: CalendarFile[]): CalendarParseResult {
  const events: CalendarEvent[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let skippedCancelled = 0;

  for (const file of files) {
    // Unfold continuation lines (RFC 5545: CRLF + single space/tab).
    const unfolded = file.text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
    for (const block of unfolded.split(/BEGIN:VEVENT/i).slice(1)) {
      const body = block.split(/END:VEVENT/i)[0];
      const fields = new Map<string, string>();
      let attendeeCount = 0;
      for (const line of body.split(/\r?\n/)) {
        const match = line.match(/^([A-Za-z-]+)(?:;[^:]*)?:(.*)$/);
        if (!match) continue;
        const key = match[1].toUpperCase();
        if (key === 'ATTENDEE') attendeeCount += 1;
        else if (!fields.has(key)) fields.set(key, match[2]);
      }
      if ((fields.get('STATUS') ?? '').trim().toUpperCase() === 'CANCELLED') {
        skippedCancelled += 1;
        continue;
      }
      const date = fields.get('DTSTART') ? icsDate(fields.get('DTSTART') as string) : undefined;
      if (!date) continue;
      const rawTitle = unescapeIcs(fields.get('SUMMARY') ?? '');
      if (!rawTitle) continue;
      if (looksLikeSecret(rawTitle)) {
        droppedSecrets += 1;
        continue;
      }
      const title = scrubMeetingDetails(rawTitle).slice(0, 160);
      if (!title) continue;
      const rawLocation = fields.get('LOCATION') ? unescapeIcs(fields.get('LOCATION') as string) : '';
      const location =
        rawLocation && !looksLikeSecret(rawLocation)
          ? scrubMeetingDetails(rawLocation).slice(0, 120) || undefined
          : undefined;
      const uid = (fields.get('UID') ?? '').trim();
      const dedupeKey = `${uid || title.toLowerCase()}|${date}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      events.push({
        title,
        date,
        location,
        recurring: fields.get('RRULE') ? recurrenceLabel(fields.get('RRULE') as string) : undefined,
        attendeeCount,
      });
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { entries: eventsToStories(events), events, droppedSecrets, skippedCancelled };
}
