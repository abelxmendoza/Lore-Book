import type { ChronologyEntry } from '../../types/timelineV2';

export function sortEntriesChronologically(entries: ChronologyEntry[]): ChronologyEntry[] {
  return [...entries].sort(
    (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
  );
}

export function sortEntriesNewestFirst(entries: ChronologyEntry[]): ChronologyEntry[] {
  return [...entries].sort(
    (a, b) => new Date(b.start_time).getTime() - new Date(a.start_time).getTime()
  );
}

export type DateGroup = {
  dateKey: string;
  label: string;
  weekday: string;
  precision?: string;
  confidence?: number;
  entries: ChronologyEntry[];
};

export function groupEntriesByDate(entries: ChronologyEntry[]): DateGroup[] {
  const sorted = sortEntriesChronologically(entries);
  const map = new Map<string, ChronologyEntry[]>();

  for (const entry of sorted) {
    // Period-precision moments group by their period, not a placeholder
    // day: "Jun 2025" must not become a June 1 (or May 31) day group.
    const day = entry.start_time.slice(0, 10);
    const dateKey =
      entry.time_precision === 'month'
        ? day.slice(0, 7)
        : entry.time_precision === 'year'
          ? day.slice(0, 4)
          : day;
    if (!map.has(dateKey)) map.set(dateKey, []);
    map.get(dateKey)!.push(entry);
  }

  return [...map.entries()].map(([dateKey, groupEntries]) => {
    const first = groupEntries[0]!;
    const d = new Date(first.start_time.slice(0, 10) + 'T12:00:00Z');
    const precision = first.time_precision;
    return {
      dateKey,
      label:
        precision === 'month'
          ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
          : precision === 'year'
            ? String(d.getUTCFullYear())
            : d.toLocaleDateString('en-US', {
                month: 'long',
                day: 'numeric',
                year: 'numeric',
                timeZone: 'UTC',
              }),
      weekday:
        precision === 'month' || precision === 'year'
          ? ''
          : d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }),
      precision,
      confidence: first.time_confidence,
      entries: groupEntries,
    };
  });
}

/**
 * Occurrence dates are calendar dates stored at UTC midnight. Formatting
 * them in the viewer's timezone shifts the day (Mar 3 UTC → Mar 2 in
 * Pacific) — the Mar3/Mar2, Jun1/May31 wobble. Midnight-UTC (and date-only)
 * values format in UTC; real timestamps keep local time.
 */
export function isCalendarDateIso(iso: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) || /T00:00:00(\.\d+)?(Z|\+00:00)$/.test(iso);
}

function calendarDateOptions(iso: string): { timeZone?: string } {
  return isCalendarDateIso(iso) ? { timeZone: 'UTC' } : {};
}

/**
 * Precision-aware date label. A month-precision moment is "Jun 2025", never
 * "Jun 15, 2025" — the stored day is a placeholder, not a fact. Year
 * precision is just "2025"; approximate (or very low confidence) is
 * "around Jun 2025". Exact/day precision keeps the full date.
 * Mirrors occurrenceUncertaintyLabel's honesty rules in TimelineDateDisplay
 * (kept here to avoid a circular import — that module imports from this one).
 */
export function formatEventDateShort(
  iso: string,
  precision?: string,
  confidence?: number,
): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'Undated';
  if (precision === 'year') return String(d.getUTCFullYear());
  if (precision === 'month') {
    return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  if (precision === 'approximate' || (typeof confidence === 'number' && confidence < 0.2)) {
    return `around ${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  }
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...calendarDateOptions(iso),
  });
}

export function formatEventDateCompact(
  iso: string,
  precision?: string,
  confidence?: number,
): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'Undated';
  if (precision === 'year') return String(d.getUTCFullYear());
  if (precision === 'month') {
    return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  if (precision === 'approximate' || (typeof confidence === 'number' && confidence < 0.2)) {
    return `~${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...calendarDateOptions(iso) });
}

export function formatEventTime(iso: string): string | null {
  const d = new Date(iso);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) return null;
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
