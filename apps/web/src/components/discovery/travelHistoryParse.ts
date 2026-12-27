/**
 * Travel import — TripIt / Airbnb / airline receipt paste or export files
 * become trips as chapters.
 *
 * Privacy contract:
 * - Payment/card data, prices, confirmation/reservation codes, ticket
 *   numbers, seat assignments, passenger names, host/guest names, exact
 *   street addresses, and phone/email are never read into lore. The parser
 *   extracts only: destination/place (city-level where possible), dates,
 *   and broad kind (flight/stay/trip).
 * - Future trips are filed as planned, never as attended. Past trips are
 *   filed as trips taken from the user's own receipts/exports; preview
 *   first lets the user drop anything that was cancelled.
 * - Impossible dates are rejected, not guessed. Undated fragments are
 *   excluded and counted, never dated by invention.
 * - Parsed in the browser (paste or file); duplicates merge and the Memory
 *   Review Queue guards canon. Provenance import:tripit / import:airbnb /
 *   import:travel.
 *
 * HONESTY: receipt formats vary wildly; built from documented export
 * shapes + synthetic fixtures, not yet tested against real receipts from
 * every provider. Preview-before-import is the safety net.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { parseCsvRows } from './mediaHistoryParse';

export type TravelParseResult = {
  entries: ImportLoreEntry[];
  trips: number;
  planned: number;
  excludedUndated: number;
  provenance: string;
};

type Trip = {
  destination: string;
  start: Date;
  end: Date | null;
  kind: 'flight' | 'stay' | 'trip';
  detail: string;
};

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function validDate(d: Date | null): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  return y >= 1990 && y <= 2100 ? d : null;
}

/** Parse one date in the shapes receipts use; reject impossible dates. */
export function parseTravelDate(value: string): Date | null {
  const text = clean(value);
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])
      ? validDate(d)
      : null;
  }
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(y, Number(m[1]) - 1, Number(m[2]));
    return d.getMonth() === Number(m[1]) - 1 && d.getDate() === Number(m[2])
      ? validDate(d)
      : null;
  }
  m = text.match(/^(?:\w{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (month === undefined) return null;
    const d = new Date(Number(m[3]), month, Number(m[2]));
    return d.getMonth() === month && d.getDate() === Number(m[2]) ? validDate(d) : null;
  }
  m = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (month === undefined) return null;
    const d = new Date(Number(m[3]), month, Number(m[1]));
    return d.getMonth() === month && d.getDate() === Number(m[1]) ? validDate(d) : null;
  }
  return null;
}

const DATE_TOKEN =
  '(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{4})';

/** City-level destination: drop street addresses, keep "City, Region". */
function generalizePlace(value: string): string {
  let place = clean(value).replace(/[.;]+$/, '');
  // Street address lead-ins ("123 Main St, Austin, TX") -> keep from city.
  place = place.replace(/^\d+\s+[^,]+,\s*/, '');
  place = place.replace(/\b\d{5}(?:-\d{4})?\b/g, '').trim().replace(/,\s*$/, '');
  if (place.length > 60) place = place.slice(0, 60).trim();
  return place;
}

function looksLikePlace(value: string): boolean {
  const place = clean(value);
  return (
    place.length >= 2 &&
    place.length <= 60 &&
    /[A-Za-z]/.test(place) &&
    !/\b(confirmation|reservation code|total|price|payment|card|guest|host|check-in instructions)\b/i.test(place)
  );
}

function tripsFromText(raw: string): { trips: Trip[]; undated: number } {
  const trips: Trip[] = [];
  let undated = 0;
  const text = raw.replace(/\r/g, '');

  // Airbnb-style: "Reservation confirmed … in Austin" + check-in/out dates,
  // or "You're going to Austin!" style subjects.
  const airbnbPlace =
    text.match(/(?:reservation (?:confirmed|in)|you'?re going to|trip to|stay in|home in)\s+([A-Z][A-Za-z .'-]+(?:,\s*[A-Z][A-Za-z .'-]+)?)/i) ??
    text.match(/\bin\s+([A-Z][A-Za-z .'-]+,\s*(?:[A-Z]{2}|[A-Z][A-Za-z .'-]+))\b/);
  const checkIn = text.match(new RegExp(`check[- ]?in[^\\n]{0,40}?(${DATE_TOKEN})`, 'i'));
  const checkOut = text.match(new RegExp(`check[- ]?out[^\\n]{0,40}?(${DATE_TOKEN})`, 'i'));
  if (airbnbPlace && looksLikePlace(airbnbPlace[1])) {
    const start = checkIn ? parseTravelDate(checkIn[1]) : null;
    if (start) {
      trips.push({
        destination: generalizePlace(airbnbPlace[1]),
        start,
        end: checkOut ? parseTravelDate(checkOut[1]) : null,
        kind: /airbnb|stay|home in/i.test(text) ? 'stay' : 'trip',
        detail: '',
      });
    } else undated += 1;
  }

  // Flight segments: "SFO → JFK" / "SFO to JFK" near a date, or
  // "Depart … Arrive …" with airport codes. Codes only — no flight
  // numbers, seats, or ticket numbers are kept.
  const segmentPattern = new RegExp(
    `\\b([A-Z]{3})\\s*(?:→|->|–|-|to)\\s*([A-Z]{3})\\b[^\\n]{0,80}?(${DATE_TOKEN})`,
    'g',
  );
  for (const m of text.matchAll(segmentPattern)) {
    const start = parseTravelDate(m[3]);
    if (!start) {
      undated += 1;
      continue;
    }
    trips.push({
      destination: `${m[1]} → ${m[2]}`,
      start,
      end: null,
      kind: 'flight',
      detail: `flight ${m[1]} to ${m[2]}`,
    });
  }
  // Date-first segment lines: "Mar 4, 2024 SFO-JFK"
  const dateFirst = new RegExp(`(${DATE_TOKEN})[^\\n]{0,40}?\\b([A-Z]{3})\\s*(?:→|->|–|-)\\s*([A-Z]{3})\\b`, 'g');
  for (const m of text.matchAll(dateFirst)) {
    const start = parseTravelDate(m[1]);
    if (!start) continue;
    trips.push({
      destination: `${m[2]} → ${m[3]}`,
      start,
      end: null,
      kind: 'flight',
      detail: `flight ${m[2]} to ${m[3]}`,
    });
  }

  // Generic dated trip lines: "Trip to Kyoto — Apr 2, 2024 to Apr 9, 2024"
  const generic = new RegExp(
    `(?:trip to|travel(?:ing)? to|visiting|vacation in|holiday in)\\s+([A-Z][A-Za-z .'-]+(?:,\\s*[A-Z][A-Za-z .'-]+)?)\\s*(?:—|–|-|:|\\()\\s*(${DATE_TOKEN})(?:\\s*(?:to|–|-|through)\\s*(${DATE_TOKEN}))?`,
    'gi',
  );
  for (const m of text.matchAll(generic)) {
    const start = parseTravelDate(m[2]);
    if (!start || !looksLikePlace(m[1])) {
      undated += 1;
      continue;
    }
    trips.push({
      destination: generalizePlace(m[1]),
      start,
      end: m[3] ? parseTravelDate(m[3]) : null,
      kind: 'trip',
      detail: '',
    });
  }

  return { trips, undated };
}

function tripsFromJson(raw: string): { trips: Trip[]; undated: number } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const root = parsed as Record<string, unknown> | unknown[] | null;
  const list: unknown[] = Array.isArray(root)
    ? root
    : Array.isArray(root?.trips)
      ? (root.trips as unknown[])
      : Array.isArray(root?.items)
        ? (root.items as unknown[])
        : Array.isArray(root?.itinerary)
          ? (root.itinerary as unknown[])
          : [];
  if (list.length === 0) return null;
  const trips: Trip[] = [];
  let undated = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    // Only place/date/kind fields are read; confirmation, price, payment,
    // passenger, and address fields in the same object are never touched.
    const destination = clean(
      String(obj.destination ?? obj.location ?? obj.city ?? obj.place ?? obj.summary ?? ''),
    );
    const startRaw = obj.startDate ?? obj.start_date ?? obj.start ?? obj.checkIn ?? obj.departureDate ?? obj.date;
    const endRaw = obj.endDate ?? obj.end_date ?? obj.end ?? obj.checkOut ?? obj.returnDate;
    const start =
      typeof startRaw === 'string' ? (parseTravelDate(startRaw) ?? (/^\d{4}-\d{2}-\d{2}/.test(startRaw.trim()) ? null : validDate(new Date(startRaw)))) : null;
    if (!destination || !looksLikePlace(destination)) continue;
    if (!start) {
      undated += 1;
      continue;
    }
    const type = String(obj.type ?? obj.kind ?? '').toLowerCase();
    trips.push({
      destination: generalizePlace(destination),
      start,
      end: typeof endRaw === 'string' ? (parseTravelDate(endRaw) ?? (/^\d{4}-\d{2}-\d{2}/.test(endRaw.trim()) ? null : validDate(new Date(endRaw)))) : null,
      kind: /flight|air/.test(type) ? 'flight' : /hotel|stay|lodging|airbnb/.test(type) ? 'stay' : 'trip',
      detail: '',
    });
  }
  return { trips, undated };
}

function tripsFromCsv(raw: string): { trips: Trip[]; undated: number } | null {
  const rows = parseCsvRows(raw);
  if (rows.length < 2) return null;
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const destIdx = headers.findIndex((h) => /destination|location|city|place/.test(h));
  const startIdx = headers.findIndex((h) => /start|check[- ]?in|depart|date/.test(h));
  if (destIdx < 0 || startIdx < 0) return null;
  const endIdx = headers.findIndex((h) => /end|check[- ]?out|return/.test(h));
  const trips: Trip[] = [];
  let undated = 0;
  for (const row of rows.slice(1)) {
    const destination = clean(row[destIdx] ?? '');
    const start = parseTravelDate(row[startIdx] ?? '');
    if (!destination || !looksLikePlace(destination)) continue;
    if (!start) {
      undated += 1;
      continue;
    }
    trips.push({
      destination: generalizePlace(destination),
      start,
      end: endIdx >= 0 ? parseTravelDate(row[endIdx] ?? '') : null,
      kind: 'trip',
      detail: '',
    });
  }
  return { trips, undated };
}

export function isTravelFile(name: string, raw: string): boolean {
  const head = raw.slice(0, 20_000);
  if (/tripit|airbnb|itinerary/i.test(name)) return true;
  if (/\.csv$/i.test(name) && /destination/i.test(head) && /(start|check[- ]?in|depart)/i.test(head)) return true;
  if (/\.json$/i.test(name) && /"(destination|trips|itinerary)"\s*:/.test(head)) return true;
  return (
    /\b(airbnb|tripit)\b/i.test(head) &&
    /\b(check[- ]?in|reservation|trip to)\b/i.test(head)
  );
}

export function parseTravelHistory(
  files: Array<{ name: string; text: string }>,
  now: Date = new Date(),
): TravelParseResult {
  const all: Trip[] = [];
  let excludedUndated = 0;
  let provenance = 'import:travel';
  for (const file of files) {
    if (/tripit/i.test(file.name) || /\btripit\b/i.test(file.text.slice(0, 5_000))) {
      provenance = 'import:tripit';
    } else if (/airbnb/i.test(file.name) || /\bairbnb\b/i.test(file.text.slice(0, 5_000))) {
      provenance = 'import:airbnb';
    }
    const fromJson = file.text.trimStart().startsWith('{') || file.text.trimStart().startsWith('[')
      ? tripsFromJson(file.text)
      : null;
    const fromCsv = !fromJson && /\.csv$/i.test(file.name) ? tripsFromCsv(file.text) : null;
    const result = fromJson ?? fromCsv ?? tripsFromText(file.text);
    all.push(...result.trips);
    excludedUndated += result.undated;
  }

  // Dedupe same destination + start (receipt + TripIt often overlap);
  // keep the longest end date seen.
  const byKey = new Map<string, Trip>();
  for (const trip of all) {
    const key = `${trip.destination.toLowerCase()}|${trip.start.toISOString().slice(0, 10)}`;
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, trip);
    else if (trip.end && (!existing.end || trip.end > existing.end)) existing.end = trip.end;
  }
  const trips = [...byKey.values()].sort((a, b) => a.start.getTime() - b.start.getTime());

  let planned = 0;
  const entries: ImportLoreEntry[] = trips.map((trip) => {
    const isPlanned = trip.start.getTime() > now.getTime();
    if (isPlanned) planned += 1;
    const range = trip.end
      ? ` (${trip.start.toISOString().slice(0, 10)} to ${trip.end.toISOString().slice(0, 10)})`
      : ` (${trip.start.toISOString().slice(0, 10)})`;
    const noun = trip.kind === 'flight' ? 'Flight' : trip.kind === 'stay' ? 'Stay' : 'Trip';
    return {
      text: isPlanned
        ? `Planned ${noun.toLowerCase()} chapter: ${trip.destination}${range} — booked/planned, not yet taken.`
        : `${noun} chapter: ${trip.destination}${range}${trip.detail ? ` — ${trip.detail}` : ''}.`,
      occurredAt: trip.start.toISOString().slice(0, 10),
      source: provenance,
    };
  });

  return { entries, trips: trips.length, planned, excludedUndated, provenance };
}
