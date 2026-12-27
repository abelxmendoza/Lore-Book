/**
 * Spotify playlist chapters import — your own playlists are life chapters.
 *
 * Many people keep one self-made playlist per era (a year, a city, a job, a
 * relationship), often with the date range right in the playlist title or
 * description. This turns those into dated stories, mirroring the email /
 * social / ChatGPT cards in ImportLorePanel:
 *
 * Three fast paths in the card: (1) copy an agent prompt — a connected
 * AI/MCP or browser-login agent lists only playlists the user created,
 * reads public playlist metadata/descriptions/date ranges via scrape where
 * public, previews eras, and imports approved chapters via LoreBook MCP;
 * (2) paste links here; (3) manual, one chapter at a time.
 * - Paste one playlist link per line, with an optional title and date range:
 *     2019–2021 | Night drives | https://open.spotify.com/playlist/…
 *     Blue Screen (2023) https://open.spotify.com/playlist/…
 *     https://open.spotify.com/playlist/…   (undated — add a year if you can)
 *   `spotify:playlist:…` URIs and intl- links work too (shared validation in
 *   lib/spotifyPlaylist, same rules as era/story curation in PR #646).
 * - Only playlists the user created become lore. Followed and Spotify
 *   editorial playlists are excluded: the card requires an explicit
 *   "I created these playlists" attestation, and entries are only produced
 *   when it is given (see playlistChaptersToEntries). Nothing is fetched
 *   from Spotify and no Spotify password is ever asked for — links, titles,
 *   and dates the user pastes are the whole input, parsed in the browser.
 * - Preview is chronological (undated last). Import goes through the
 *   existing /api/import/lore pipeline; the server stamps provenance
 *   `import:spotify-playlist` (client source `spotify-playlist` — the server
 *   adds the `import:` prefix itself), duplicates merge, and the Memory
 *   Review Queue guards canon.
 * - Story text is deterministic and invents nothing: title, date range, and
 *   link only. No tracks or description content are claimed.
 */

import { parseSpotifyPlaylistUrl } from '../../lib/spotifyPlaylist';
import type { ImportLoreEntry } from './importLoreParse';

export type PlaylistChapter = {
  id: string;
  url: string;
  title: string;
  /** ISO date (YYYY-MM-DD) the chapter starts, when a date was given. */
  start: string | null;
  /** ISO date the chapter ends; null when single-point, ongoing, or undated. */
  end: string | null;
  ongoing: boolean;
  /** Human label for preview, e.g. "2019–2021", "Mar 2020 – Jun 2021", "2023". */
  rangeLabel: string;
  /** Original pasted line, for preview/debugging. */
  line: string;
};

export type RejectedPlaylistLine = { line: string; reason: string };

export type ParsePlaylistChaptersResult = {
  chapters: PlaylistChapter[];
  rejected: RejectedPlaylistLine[];
  /** Lines dropped because the same playlist id was already listed. */
  duplicateCount: number;
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const MONTH_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// A date atom: 2019 | 2019-03 | 2019-03-14 | Mar 2019 | March 14, 2019
const ATOM =
  String.raw`(?:\d{4}(?:-\d{2}(?:-\d{2})?)?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:\d{1,2},?\s+)?\d{4})`;
const RANGE_RE = new RegExp(
  String.raw`(${ATOM})\s*(?:–|—|-|to|through|until)\s*(${ATOM}|present|now|ongoing)`,
  'i',
);
const SINGLE_RE = new RegExp(String.raw`(${ATOM})`, 'i');
// Playlist link/URI token anywhere in the line; validated by the shared parser.
const LINK_RE = /(?:https:\/\/open\.spotify\.com\/[^\s|]+|spotify:playlist:[A-Za-z0-9]+)/i;

type DateAtom = { iso: string; label: string; precision: 'year' | 'month' | 'day' };

/** Real calendar day? Feb 31 / Apr 31 must reject, not roll over to Mar 3. */
function isCalendarDay(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function parseAtom(raw: string): DateAtom | null {
  const text = raw.trim().toLowerCase().replace(/\./g, '');
  const iso = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = iso[2] ? Number(iso[2]) : 1;
    const day = iso[3] ? Number(iso[3]) : 1;
    if (year < 1950 || year > 2100 || month < 1 || month > 12 || !isCalendarDay(year, month, day)) return null;
    const precision = iso[3] ? 'day' : iso[2] ? 'month' : 'year';
    const label =
      precision === 'year' ? `${year}` : precision === 'month' ? `${MONTH_LABEL[month - 1]} ${year}` : `${MONTH_LABEL[month - 1]} ${day}, ${year}`;
    return { iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, label, precision };
  }
  const named = /^([a-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})$/.exec(text);
  if (named && MONTHS[named[1]]) {
    const month = MONTHS[named[1]];
    const day = named[2] ? Number(named[2]) : 1;
    const year = Number(named[3]);
    if (year < 1950 || year > 2100 || !isCalendarDay(year, month, day)) return null;
    const precision = named[2] ? 'day' : 'month';
    const label = precision === 'day' ? `${MONTH_LABEL[month - 1]} ${day}, ${year}` : `${MONTH_LABEL[month - 1]} ${year}`;
    return { iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`, label, precision };
  }
  return null;
}

function cleanTitle(text: string): string {
  return text
    .replace(/[|•·]+/g, ' ')
    .replace(/^[\s\-–—:,;()[\]"']+|[\s\-–—:,;()[\]"']+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/** Parse pasted lines into chronological playlist chapters. */
export function parseSpotifyPlaylistChapters(raw: string): ParsePlaylistChaptersResult {
  const chapters: PlaylistChapter[] = [];
  const rejected: RejectedPlaylistLine[] = [];
  const seen = new Set<string>();
  let duplicateCount = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
    if (!line) continue;

    const linkMatch = LINK_RE.exec(line);
    if (!linkMatch) {
      rejected.push({
        line,
        reason: /spotify/i.test(line)
          ? 'That Spotify link is not a playlist link — paste an open.spotify.com/playlist/… link.'
          : 'No Spotify playlist link on this line.',
      });
      continue;
    }
    const parsed = parseSpotifyPlaylistUrl(linkMatch[0].replace(/[),.;]+$/, ''));
    if (!parsed) {
      rejected.push({
        line,
        reason: 'That Spotify link is not a playlist link — tracks, albums, and followed/editorial playlists stay out.',
      });
      continue;
    }
    if (seen.has(parsed.id)) {
      duplicateCount += 1;
      continue;
    }

    let rest = `${line.slice(0, linkMatch.index)} ${line.slice(linkMatch.index + linkMatch[0].length)}`;
    let start: DateAtom | null = null;
    let end: DateAtom | null = null;
    let ongoing = false;

    const range = RANGE_RE.exec(rest);
    if (range) {
      start = parseAtom(range[1]);
      if (/^(present|now|ongoing)$/i.test(range[2].trim())) ongoing = true;
      else end = parseAtom(range[2]);
      if (!start || (!ongoing && !end)) {
        rejected.push({ line, reason: 'That date range did not parse — try 2019–2021 or Mar 2020 – Jun 2021.' });
        continue;
      }
      if (end && end.iso < start.iso) {
        rejected.push({ line, reason: 'That date range ends before it starts.' });
        continue;
      }
      rest = `${rest.slice(0, range.index)} ${rest.slice(range.index + range[0].length)}`;
    } else {
      const single = SINGLE_RE.exec(rest);
      if (single) {
        start = parseAtom(single[1]);
        if (!start && /\d{4}-\d{2}-\d{2}|[a-z]+\.?\s+\d{1,2},?\s+\d{4}/i.test(single[1])) {
          // Day-precision date that is not a real calendar day (Feb 31).
          // A bare out-of-range year in a title just stays undated.
          rejected.push({ line, reason: 'That date is not a real calendar date — check the day and month.' });
          continue;
        }
        if (!start) start = null;
        rest = `${rest.slice(0, single.index)} ${rest.slice(single.index + single[0].length)}`;
      }
    }

    seen.add(parsed.id);
    const rangeLabel = !start
      ? 'Date unknown'
      : ongoing
        ? `${start.label}–present`
        : end
          ? `${start.label}–${end.label}`
          : start.label;
    chapters.push({
      id: parsed.id,
      url: parsed.url,
      title: cleanTitle(rest) || 'Untitled playlist chapter',
      start: start?.iso ?? null,
      end: end?.iso ?? null,
      ongoing,
      rangeLabel,
      line,
    });
  }

  // Chronological preview; undated chapters last, input order kept within ties.
  const ordered = chapters
    .map((chapter, index) => ({ chapter, index }))
    .sort((a, b) => {
      if (a.chapter.start && b.chapter.start) {
        return a.chapter.start.localeCompare(b.chapter.start) || a.index - b.index;
      }
      if (a.chapter.start) return -1;
      if (b.chapter.start) return 1;
      return a.index - b.index;
    })
    .map(({ chapter }) => chapter);

  return { chapters: ordered, rejected, duplicateCount };
}

/**
 * Chapters → dated import entries. Returns [] unless the user attested the
 * playlists are their own creation — followed/editorial never become lore.
 */
export function playlistChaptersToEntries(
  chapters: PlaylistChapter[],
  opts: { createdByUser: boolean },
): ImportLoreEntry[] {
  if (!opts.createdByUser) return [];
  return chapters.map((chapter) => {
    const when = !chapter.start
      ? 'One chapter of my life'
      : chapter.ongoing
        ? `From ${chapter.rangeLabel.replace('–present', '')} to the present, one chapter of my life`
        : chapter.end
          ? `From ${chapter.rangeLabel.replace('–', ' to ')}, one chapter of my life`
          : `In ${chapter.rangeLabel}, one chapter of my life`;
    return {
      text:
        `${when} is marked by my Spotify playlist "${chapter.title}" — ` +
        `a playlist I created for that era. Playlist: ${chapter.url}`,
      ...(chapter.start ? { occurredAt: chapter.start } : {}),
      // Server stamps this as provenance `import:spotify-playlist`.
      source: 'spotify-playlist',
    };
  });
}
