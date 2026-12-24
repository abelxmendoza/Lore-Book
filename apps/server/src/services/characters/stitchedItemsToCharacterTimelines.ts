import type { StitchedTimelineItem } from '../chronologyV2/stitchedTimelineService';

export type CharacterQueryTimelineEvent = {
  id: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  eventSummary?: string;
  eventType?: string;
  userWasPresent: boolean;
  sourceKind: StitchedTimelineItem['sourceKind'];
  sourceId: string;
  /** Round 11 traceability: alias union + stable canonical id. */
  sourceIds: string[];
  canonicalMomentId: string;
  entryId: string | null;
  userPresence: NonNullable<StitchedTimelineItem['userPresence']>;
};

export type CharacterQueryTimelines = {
  sharedExperiences: CharacterQueryTimelineEvent[];
  lore: CharacterQueryTimelineEvent[];
  summary: {
    sharedCount: number;
    loreCount: number;
    recent: CharacterQueryTimelineEvent[];
  };
};

function toEvent(item: StitchedTimelineItem): CharacterQueryTimelineEvent {
  const userPresence = item.userPresence ?? 'unknown';
  return {
    id: item.id,
    eventId: item.sourceId,
    eventTitle: item.title,
    eventDate: item.temporal?.occurred.start ?? item.sortTime,
    eventSummary: item.body || undefined,
    eventType: item.canonicalEventType,
    userWasPresent: userPresence === 'attended',
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    sourceIds: [...new Set([...(item.sourceIds ?? []), item.sourceId].filter(Boolean))],
    canonicalMomentId: item.sourceId,
    entryId: item.sourceKind === 'journal_entry' ? item.sourceId : null,
    userPresence,
  };
}

/**
 * Project character-scoped stitched chronology into the Character Query
 * timelines section. Empty stitched input stays empty — no fallback to
 * character_timeline_events.
 */
export function stitchedItemsToCharacterTimelines(
  items: StitchedTimelineItem[],
): CharacterQueryTimelines {
  const sharedExperiences: CharacterQueryTimelineEvent[] = [];
  const lore: CharacterQueryTimelineEvent[] = [];
  const seenAliases = new Set<string>();
  for (const item of items) {
    // Round 11: textless items are phantoms; journal/event twins share
    // a source alias and count once (Compile signals parity).
    if (!item.title?.trim() && !item.body?.trim()) continue;
    const aliases = [...new Set([...(item.sourceIds ?? []), item.sourceId].filter(Boolean))];
    if (aliases.some((alias) => seenAliases.has(alias))) continue;
    for (const alias of aliases) seenAliases.add(alias);
    const event = toEvent(item);
    if (event.userPresence === 'attended') sharedExperiences.push(event);
    else lore.push(event);
  }
  const recent = [...sharedExperiences, ...lore]
    .sort((a, b) => new Date(b.eventDate).getTime() - new Date(a.eventDate).getTime())
    .slice(0, 8);
  return {
    sharedExperiences,
    lore,
    summary: {
      sharedCount: sharedExperiences.length,
      loreCount: lore.length,
      recent,
    },
  };
}
