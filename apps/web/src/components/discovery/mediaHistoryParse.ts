/**
 * YouTube / music import — watch & listening history become taste chapters.
 *
 * Sources (export files only, parsed in the browser, preview first):
 * - YouTube Takeout watch-history.json / .html (search history is dropped
 *   unread into lore — queries are never quoted or themed).
 * - Apple Music play-history CSV / iTunes Library.xml.
 * - Last.fm scrobble CSV/JSON export.
 * - SoundCloud likes/history CSV/JSON.
 * - Bandcamp collection/purchase CSV (price/payment columns never read).
 *
 * Taste chapters, not a play log: items cluster by year into one dated
 * story naming the creators/artists that defined that year, with a few
 * example titles. Undated items (subscriptions, library play counts)
 * cluster into one undated story — no invented dates. Secrets/codes drop.
 * Provenance import:youtube / import:apple-music / import:lastfm /
 * import:soundcloud / import:bandcamp. Duplicates merge; the Memory
 * Review Queue guards canon.
 *
 * HONESTY: built from documented export shapes + synthetic fixtures, not
 * yet tested against real exports from each service. Preview is the gate.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { looksLikeSecret } from './chatgptHistoryParse';

export type MediaSource = 'youtube' | 'apple-music' | 'lastfm' | 'soundcloud' | 'bandcamp';

export type MediaParseResult = {
  entries: ImportLoreEntry[];
  source: MediaSource;
  items: number;
  provenance: string;
};

type MediaItem = { date: Date | null; title: string; creator: string };

const SOURCE_LABEL: Record<MediaSource, string> = {
  youtube: 'YouTube watch history',
  'apple-music': 'Apple Music history',
  lastfm: 'Last.fm listening history',
  soundcloud: 'SoundCloud history',
  bandcamp: 'Bandcamp collection',
};

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function validDate(d: Date | null): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  return y >= 1990 && y <= 2100 ? d : null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/** Minimal CSV reader (quoted fields, commas/newlines inside quotes). */
export function parseCsvRows(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function columnIndex(headers: string[], patterns: RegExp[]): number {
  for (const pattern of patterns) {
    const idx = headers.findIndex((h) => pattern.test(h.trim().toLowerCase()));
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseYouTubeJson(raw: string): MediaItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: MediaItem[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawTitle = typeof obj.title === 'string' ? clean(obj.title) : '';
    // Search history is never lore; only watched videos count.
    if (!/^Watched\s+/i.test(rawTitle)) continue;
    const title = clean(rawTitle.replace(/^Watched\s+/i, ''));
    if (!title || /^a video that has been removed$/i.test(title)) continue;
    const subtitles = Array.isArray(obj.subtitles) ? obj.subtitles : [];
    const first = subtitles[0] as Record<string, unknown> | undefined;
    const creator = typeof first?.name === 'string' ? clean(first.name) : '';
    const date = validDate(typeof obj.time === 'string' ? new Date(obj.time) : null);
    items.push({ date, title, creator });
  }
  return items;
}

function parseYouTubeHtml(raw: string): MediaItem[] {
  const items: MediaItem[] = [];
  // Takeout watch-history.html: blocks with "Watched <a …>title</a>" then a
  // channel link and a date line. Best-effort; preview is the gate.
  const blockPattern =
    /Watched\s*<a[^>]*>([^<]+)<\/a>(?:[\s\S]{0,400}?<a[^>]*>([^<]+)<\/a>)?[\s\S]{0,200}?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+\d{4})/g;
  for (const m of raw.matchAll(blockPattern)) {
    const title = clean(decodeEntities(m[1]));
    if (!title) continue;
    items.push({
      title,
      creator: m[2] ? clean(decodeEntities(m[2])) : '',
      date: validDate(new Date(m[3])),
    });
  }
  return items;
}

function parseMediaCsv(raw: string): MediaItem[] {
  const rows = parseCsvRows(raw);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const titleIdx = columnIndex(headers, [
    /^(song name|track name|track|title|item title|song|name)$/,
    /song|track|title/,
  ]);
  const creatorIdx = columnIndex(headers, [
    /^(artist name|artist|channel title|channel|creator|band)$/,
    /artist|channel|creator/,
  ]);
  const dateIdx = columnIndex(headers, [
    /^(date played|play date|date|timestamp|time|purchase date|added|scrobbled at)$/,
    /date|timestamp/,
  ]);
  if (titleIdx < 0) return [];
  const items: MediaItem[] = [];
  for (const row of rows.slice(1)) {
    const title = clean(row[titleIdx] ?? '');
    if (!title) continue;
    const dateRaw = dateIdx >= 0 ? clean(row[dateIdx] ?? '') : '';
    const numeric = /^\d{10,13}$/.test(dateRaw) ? Number(dateRaw) : null;
    const date = validDate(
      numeric !== null
        ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
        : dateRaw
          ? new Date(dateRaw)
          : null,
    );
    items.push({ date, title, creator: creatorIdx >= 0 ? clean(row[creatorIdx] ?? '') : '' });
  }
  return items;
}

function parseLastFmJson(raw: string): MediaItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as Record<string, unknown> | null)?.recenttracks)
      ? []
      : Array.isArray(
            ((parsed as Record<string, unknown> | null)?.recenttracks as
              | Record<string, unknown>
              | undefined)?.track,
          )
        ? (((parsed as Record<string, unknown>).recenttracks as Record<string, unknown>)
            .track as unknown[])
        : [];
  const items: MediaItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const title = clean(String(obj.track ?? obj.name ?? obj.title ?? ''));
    if (!title) continue;
    const artistRaw = obj.artist;
    const creator =
      typeof artistRaw === 'string'
        ? clean(artistRaw)
        : artistRaw && typeof artistRaw === 'object'
          ? clean(String((artistRaw as Record<string, unknown>)['#text'] ?? (artistRaw as Record<string, unknown>).name ?? ''))
          : '';
    const dateObj = obj.date as Record<string, unknown> | undefined;
    const uts = obj.uts ?? dateObj?.uts;
    const date = validDate(
      typeof uts === 'number' || (typeof uts === 'string' && /^\d+$/.test(uts))
        ? new Date(Number(uts) * 1000)
        : typeof obj.date === 'string'
          ? new Date(obj.date)
          : typeof obj.timestamp === 'string'
            ? new Date(obj.timestamp)
            : null,
    );
    items.push({ date, title, creator });
  }
  return items;
}

function parseITunesLibraryXml(raw: string): MediaItem[] {
  // Library.xml plist: <dict> per track with Name/Artist/Play Count.
  // Undated by nature — becomes one undated taste story, top-played first.
  const tracks: Array<MediaItem & { plays: number }> = [];
  for (const dict of raw.matchAll(/<dict>([\s\S]*?)<\/dict>/g)) {
    const body = dict[1];
    const name = body.match(/<key>Name<\/key>\s*<string>([^<]+)<\/string>/);
    if (!name) continue;
    const artist = body.match(/<key>Artist<\/key>\s*<string>([^<]+)<\/string>/);
    const plays = body.match(/<key>Play Count<\/key>\s*<integer>(\d+)<\/integer>/);
    tracks.push({
      title: clean(decodeEntities(name[1])),
      creator: artist ? clean(decodeEntities(artist[1])) : '',
      date: null,
      plays: plays ? Number(plays[1]) : 0,
    });
  }
  return tracks.sort((a, b) => b.plays - a.plays).slice(0, 500);
}

export function detectMediaSource(name: string, raw: string): MediaSource | null {
  const head = raw.slice(0, 30_000);
  if (/watch-history\.(json|html)$/i.test(name)) return 'youtube';
  if (/"title"\s*:\s*"Watched\s/.test(head) && /"titleUrl"\s*:/.test(head)) return 'youtube';
  if (/last\.?fm/i.test(name)) return 'lastfm';
  if (/soundcloud/i.test(name)) return 'soundcloud';
  if (/bandcamp/i.test(name)) return 'bandcamp';
  if (/apple music|itunes|library\.xml/i.test(name)) return 'apple-music';
  if (/subscriptions\.csv$/i.test(name) && /channel/i.test(head)) return 'youtube';
  return null;
}

export function isMediaFile(name: string, raw: string): boolean {
  if (detectMediaSource(name, raw)) return true;
  const head = raw.slice(0, 5_000);
  // Generic music CSV: artist + track/song columns.
  return /\.csv$/i.test(name) && /artist/i.test(head) && /(track|song)/i.test(head);
}

/** Zip members worth extracting from a Takeout/music export zip. */
export function isMediaZipMember(name: string): boolean {
  return /(watch-history\.(json|html)|subscriptions\.csv)$/i.test(name);
}

function itemsToEntries(items: MediaItem[], source: MediaSource): ImportLoreEntry[] {
  const provenance = `import:${source}`;
  const seen = new Set<string>();
  const kept: MediaItem[] = [];
  for (const item of items) {
    if (looksLikeSecret(item.title) || looksLikeSecret(item.creator)) continue;
    const key = `${item.date?.toISOString() ?? 'undated'}|${item.creator.toLowerCase()}|${item.title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
  }

  const byYear = new Map<number, MediaItem[]>();
  const undated: MediaItem[] = [];
  for (const item of kept) {
    if (item.date) {
      const year = item.date.getFullYear();
      byYear.set(year, [...(byYear.get(year) ?? []), item]);
    } else undated.push(item);
  }

  const summarize = (list: MediaItem[]): { creators: string; examples: string } => {
    const counts = new Map<string, number>();
    for (const item of list) {
      if (item.creator) counts.set(item.creator, (counts.get(item.creator) ?? 0) + 1);
    }
    const creators = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name]) => name)
      .join(', ');
    const examples = [...new Set(list.map((i) => i.title))].slice(0, 4).join('", "');
    return { creators, examples };
  };

  const entries: ImportLoreEntry[] = [...byYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, list]) => {
      const { creators, examples } = summarize(list);
      const earliest = list.reduce((a, b) => ((a.date as Date) < (b.date as Date) ? a : b));
      return {
        text:
          `In ${year}, my ${SOURCE_LABEL[source]} shows a taste chapter of ${list.length} ` +
          `${source === 'youtube' ? 'videos watched' : 'tracks'}` +
          (creators ? `, defined by ${creators}` : '') +
          (examples ? ` — e.g. "${examples}"` : '') +
          '.',
        occurredAt: (earliest.date as Date).toISOString().slice(0, 10),
        source: provenance,
      };
    });

  if (undated.length > 0) {
    const { creators, examples } = summarize(undated);
    entries.push({
      text:
        `My ${SOURCE_LABEL[source]} also holds ${undated.length} undated ` +
        `${source === 'youtube' ? 'subscriptions/videos' : 'tracks'}` +
        (creators ? ` from ${creators}` : '') +
        (examples ? ` — e.g. "${examples}"` : '') +
        ' (no dates in the export, so none were invented).',
      source: provenance,
    });
  }
  return entries;
}

export function parseMediaHistory(
  files: Array<{ name: string; text: string }>,
): MediaParseResult {
  let source: MediaSource = 'youtube';
  const items: MediaItem[] = [];
  for (const file of files) {
    const detected = detectMediaSource(file.name, file.text);
    if (detected) source = detected;
    if (/watch-history\.html$/i.test(file.name)) items.push(...parseYouTubeHtml(file.text));
    else if (/library\.xml$/i.test(file.name) || /<key>Play Count<\/key>/.test(file.text.slice(0, 50_000))) {
      source = 'apple-music';
      items.push(...parseITunesLibraryXml(file.text));
    } else if (/\.json$/i.test(file.name) || file.text.trimStart().startsWith('[') || file.text.trimStart().startsWith('{')) {
      const youtube = parseYouTubeJson(file.text);
      if (youtube.length > 0) {
        source = 'youtube';
        items.push(...youtube);
      } else items.push(...parseLastFmJson(file.text));
    } else {
      items.push(...parseMediaCsv(file.text));
    }
  }
  const entries = itemsToEntries(items, source);
  return { entries, source, items: items.length, provenance: `import:${source}` };
}
