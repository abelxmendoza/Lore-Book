import type { StitchedTimelineItem } from '../api/stitchedTimeline';
import type { ChronologyEntry, TimePrecision } from '../types/timelineV2';

function mapPrecision(precision?: string): TimePrecision {
  switch (precision) {
    case 'exact':
    case 'time_of_day':
      return 'exact';
    case 'date':
    case 'day':
      return 'day';
    case 'month':
    case 'season':
      return 'month';
    case 'year':
      return 'year';
    case 'approximate':
    case 'fuzzy':
    case 'relative':
    case 'era':
    case 'unknown':
      return 'approximate';
    default:
      return 'approximate';
  }
}

/**
 * Project the canonical stitched feed into the legacy chronology shape used by
 * Swimlanes, Story counts, and generated timeline search.
 *
 * Precision/confidence come from Chronology Authority — never invent exact/1.0.
 */
export function isPlannedEntry(
  entry: Pick<ChronologyEntry, 'start_time' | 'tags'>,
  now: Date = new Date(),
): boolean {
  if ((entry.tags ?? []).some((t) => /^(planned|decision|future_goal)$/i.test(t))) return true;
  const t = new Date(entry.start_time).getTime();
  return Number.isFinite(t) && t > now.getTime();
}

export function stitchedItemsToChronology(items: StitchedTimelineItem[], userId = ''): ChronologyEntry[] {
  // Display dedupe (defense in depth behind the server projector): the same
  // normalized text + grounded period is one moment, however many journal
  // rows refile/backfill produced for it.
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    const text = (item.body || item.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!text) return true;
    const day = (item.temporal?.occurred.start ?? item.sortTime ?? '').slice(0, 10);
    const precision = mapPrecision(item.timePrecision);
    const period =
      precision === 'month' ? day.slice(0, 7) : precision === 'year' ? day.slice(0, 4) : day;
    const key = `${text}|${period}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return deduped.map((item) => {
    const timeConfidence =
      typeof item.timeConfidence === 'number'
        ? item.timeConfidence
        : typeof item.confidence === 'number'
          ? item.confidence
          : 0.5;
    const timelineNames = [...new Set([item.timelineTrack, item.sourceType].filter(Boolean) as string[])];
    return {
      id: item.id,
      user_id: userId,
      journal_entry_id: item.sourceKind === 'journal_entry' ? item.sourceId : '',
      start_time: item.temporal?.occurred.start ?? item.sortTime,
      end_time: item.temporal?.occurred.end ?? null,
      time_precision: mapPrecision(item.timePrecision),
      time_confidence: timeConfidence,
      content: [item.title, item.body].filter((part) => typeof part === 'string' && part.trim()).join('\n'),
      timeline_memberships: [],
      timeline_names: timelineNames,
      source_kind: item.sourceKind,
      source_id: item.sourceId,
      source_ids: item.sourceIds,
      source_type: item.sourceType,
      timeline_track: item.timelineTrack,
      title: item.title,
      tags: item.tags ?? [],
      user_presence: item.userPresence,
      temporal_role: item.temporalRole,
    };
  });
}

export function filterChronologyByExactDate(entries: ChronologyEntry[], date: string): ChronologyEntry[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  return entries.filter((entry) => entry.start_time.slice(0, 10) === date);
}

export function sortStitchedItemsNewestFirst(items: StitchedTimelineItem[]): StitchedTimelineItem[] {
  return [...items].sort((a, b) => new Date(b.sortTime).getTime() - new Date(a.sortTime).getTime());
}
