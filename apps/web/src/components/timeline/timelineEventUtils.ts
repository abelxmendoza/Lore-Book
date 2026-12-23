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
  entries: ChronologyEntry[];
};

export function groupEntriesByDate(entries: ChronologyEntry[]): DateGroup[] {
  const sorted = sortEntriesChronologically(entries);
  const map = new Map<string, ChronologyEntry[]>();

  for (const entry of sorted) {
    const dateKey = entry.start_time.slice(0, 10);
    if (!map.has(dateKey)) map.set(dateKey, []);
    map.get(dateKey)!.push(entry);
  }

  return [...map.entries()].map(([dateKey, groupEntries]) => {
    const d = new Date(dateKey + 'T12:00:00');
    return {
      dateKey,
      label: d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
      weekday: d.toLocaleDateString('en-US', { weekday: 'long' }),
      entries: groupEntries,
    };
  });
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
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatEventTime(iso: string): string | null {
  const d = new Date(iso);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) return null;
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}
