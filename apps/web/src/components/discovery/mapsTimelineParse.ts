/**
 * Google Maps Timeline import — places that anchored each era.
 *
 * Privacy by design:
 * - Parsing happens in the browser; the raw Timeline export never leaves
 *   the device. Only previewed, approved stories are imported.
 * - No precise home, ever: visits Google labels Home (semanticType /
 *   "Home" / "home" place names) are dropped entirely, coordinates are
 *   never read into lore, and street addresses are generalized to
 *   city/region (house numbers stripped) before anything is previewed.
 * - No live tracking and no Google account connection: the user exports
 *   their own Timeline file (Takeout "Location History" semantic JSON, or
 *   the on-device Timeline.json) and drops it here.
 * - Places cluster by year into one dated era story ("places that
 *   anchored my 2024 era"), so they attach to the same eras/swimlanes as
 *   playlist chapters and other imports. Duplicates merge; the Memory
 *   Review Queue guards canon.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type MapsPlaceVisit = {
  /** Place name as Google labeled it, or generalized area. Never coords. */
  place: string;
  date: Date;
};

const HOME_LABEL = /^(home|my home|house|apartment|residence)$/i;

/** Strip house numbers / unit detail: "12 Example Ave, Springfield, CA" -> "Springfield, CA". */
export function generalizeAddress(address: string): string {
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  // Drop the street segment (first part) when a city follows it.
  const kept = parts.length > 1 ? parts.slice(1) : parts;
  return kept
    .join(', ')
    .replace(/^\d+\s+/, '')
    .replace(/\b\d{5}(-\d{4})?\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/,\s*$/, '');
}

function toDate(value: unknown): Date | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isHome(semanticType: unknown, name: unknown): boolean {
  if (typeof semanticType === 'string' && /home/i.test(semanticType)) return true;
  if (typeof name === 'string' && HOME_LABEL.test(name.trim())) return true;
  return false;
}

/**
 * Collect place visits from either Timeline export shape:
 * 1. Takeout semantic: { timelineObjects: [{ placeVisit: { location:
 *    { name, address }, duration: { startTimestamp } } }] }
 * 2. On-device: { semanticSegments: [{ startTime, visit: { topCandidate:
 *    { semanticType, placeLocation } } }] } — unnamed candidates are
 *    skipped (no name = nothing safe to say; coordinates never used).
 * Raw Records.json points are intentionally not lore.
 */
export function collectMapsVisits(parsed: unknown): MapsPlaceVisit[] {
  const visits: MapsPlaceVisit[] = [];
  if (!parsed || typeof parsed !== 'object') return visits;
  const root = parsed as Record<string, unknown>;

  const objects = root.timelineObjects;
  if (Array.isArray(objects)) {
    for (const item of objects) {
      const visit = (item as Record<string, unknown>)?.placeVisit as
        | Record<string, unknown>
        | undefined;
      if (!visit) continue;
      const location = (visit.location ?? {}) as Record<string, unknown>;
      const duration = (visit.duration ?? {}) as Record<string, unknown>;
      const date = toDate(duration.startTimestamp ?? duration.startTimestampMs);
      if (!date || isHome(location.semanticType, location.name)) continue;
      const name = typeof location.name === 'string' ? location.name.trim() : '';
      const area =
        typeof location.address === 'string' ? generalizeAddress(location.address) : '';
      const place = name && !/^\d+\s/.test(name) ? name : area;
      if (place) visits.push({ place, date });
    }
  }

  const segments = root.semanticSegments;
  if (Array.isArray(segments)) {
    for (const item of segments) {
      const segment = item as Record<string, unknown>;
      const visit = segment?.visit as Record<string, unknown> | undefined;
      const candidate = visit?.topCandidate as Record<string, unknown> | undefined;
      if (!candidate) continue;
      const date = toDate(segment.startTime);
      if (!date || isHome(candidate.semanticType, candidate.name)) continue;
      const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
      // Work is an era anchor, not a precise address.
      const place = name || (candidate.semanticType === 'Work' ? 'Work' : '');
      if (place) visits.push({ place, date });
    }
  }
  return visits;
}

/** One dated era story per year: top places by visit count. */
export function mapsVisitsToStories(
  visits: MapsPlaceVisit[],
  source = 'import:google-maps-timeline',
): ImportLoreEntry[] {
  const byYear = new Map<number, MapsPlaceVisit[]>();
  for (const visit of visits) {
    const year = visit.date.getFullYear();
    byYear.set(year, [...(byYear.get(year) ?? []), visit]);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, items]) => {
      const counts = new Map<string, number>();
      for (const item of items) counts.set(item.place, (counts.get(item.place) ?? 0) + 1);
      const top = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([place, n]) => `${place} (${n} ${n === 1 ? 'visit' : 'visits'})`)
        .join(', ');
      const earliest = items.reduce((a, b) => (a.date < b.date ? a : b));
      return {
        text: `Places that anchored my ${year} era, from my Google Maps Timeline: ${top}.`,
        occurredAt: earliest.date.toISOString().slice(0, 10),
        source,
      };
    });
}

export function parseMapsTimeline(raw: string): {
  visits: MapsPlaceVisit[];
  entries: ImportLoreEntry[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { visits: [], entries: [] };
  }
  const visits = collectMapsVisits(parsed);
  return { visits, entries: mapsVisitsToStories(visits) };
}

export function isMapsTimelineFile(name: string, raw: string): boolean {
  if (!/\.json$/i.test(name)) return false;
  if (/timeline|location.?history|semantic/i.test(name)) return true;
  return /"(timelineObjects|semanticSegments)"/.test(raw.slice(0, 20000));
}
