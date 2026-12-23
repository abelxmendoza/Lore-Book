import type { StitchedTimelineItem } from '../api/stitchedTimeline';

/**
 * Count of the Timeline "Memories needing a date or review" tray, using the
 * exact dedupe key the swimlanes tray applies (same memory can arrive as
 * journal + resolved + timeline rows; count once) so the home review queue
 * and the Timeline tray always show the same number for this distinct
 * queue. Keep this key in sync with TimelineSwimlanes' dedupedUnresolved.
 */
export function countUnresolvedTimelineMemories(
  items: Array<Pick<StitchedTimelineItem, 'title' | 'body'>> | null | undefined,
): number {
  const seen = new Set<string>();
  let count = 0;
  for (const item of items ?? []) {
    const key = `${item.title} ${item.body ?? ''}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .slice(0, 160);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    count += 1;
  }
  return count;
}
