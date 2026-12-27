/**
 * Own-content import (slice E) — X / TikTok / YouTube content the user
 * themselves created, as dated lore and as a future digital-self corpus.
 *
 * Routes: platform data-export files dropped into Import Lore and parsed
 * in the browser (raw exports never leave the device), guided export
 * steps, and an agent prompt. Preview first (by year + theme), then the
 * approved dated stories import through /api/import/lore with provenance
 * import:x / import:tiktok / import:youtube-own. Duplicates merge and
 * the Memory Review Queue guards canon.
 *
 * Privacy — own content ONLY:
 * - X: own tweets/posts/threads from the archive (data/tweets.js,
 *   note-tweet.js). Retweets of other people are dropped. DMs
 *   (direct-messages*.js), followers/following, likers, and other
 *   people's comments are never read — zip members are allowlisted.
 * - TikTok: own videos/captions from the data download. Liked/favorite
 *   videos, following/followers, DMs, and comments are never read.
 * - YouTube: own channel videos (titles/descriptions/dates, captions/
 *   transcripts where the export carries them) from Takeout / channel
 *   export. Watch/search history is a different importer and is never
 *   read here; comments by others, subscribers, and liked videos are
 *   never read.
 * - Named places only (e.g. an X place name); coordinates and precise
 *   locations are never read. Codes/secrets are dropped.
 *
 * Digital-self rules: see docs/digital-self-corpus-rules.md. Importing
 * here is lore storage only — it does NOT grant training/replication
 * consent (per-source opt-in, default OFF, separate from storage).
 * Training/replication is not live today; this is corpus collection +
 * consent foundation only.
 *
 * HONESTY: built from the documented/observed export shapes below and
 * synthetic fixtures; not yet tested against real X/TikTok/YouTube
 * exports. Preview-before-import is the safety net.
 */

import { looksLikeSecret } from './chatgptHistoryParse';
import type { ImportLoreEntry } from './importLoreParse';
import { classifySocialTheme, type SocialTheme } from './socialHistoryParse';

export type OwnPlatform = 'x' | 'tiktok' | 'youtube-own';

export const OWN_PROVENANCE: Record<OwnPlatform, string> = {
  x: 'import:x',
  tiktok: 'import:tiktok',
  'youtube-own': 'import:youtube-own',
};

export type OwnItem = {
  platform: OwnPlatform;
  text: string;
  date: Date | null;
  theme: SocialTheme;
  place?: string;
};

export type OwnParseResult = {
  items: OwnItem[];
  entries: ImportLoreEntry[];
  byPlatform: Record<OwnPlatform, number>;
  droppedSecrets: number;
  undated: number;
};

// Subtrees that hold other people / private content — never lore.
const PRIVATE_KEY =
  /^(direct_?messages?|dms?|inbox|conversations?|comments?|followers?|following|likers?|likes?|liked|favorites?|favourite|subscribers?|subscriptions?|watch_?history|search_?history|saved)$/i;

const THEME_LABEL: Record<SocialTheme, string> = {
  music: 'music I shared',
  making: 'things I was building',
  school: 'school life',
  work: 'work life',
  travel: 'travel',
  fitness: 'training',
  life: 'life moments',
};

const PLATFORM_LABEL: Record<OwnPlatform, string> = {
  x: 'X posts',
  tiktok: 'TikTok videos',
  'youtube-own': 'YouTube videos I uploaded',
};

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function toDate(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string' && value.trim()) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Strip an X archive `window.YTD.<name>.part0 = [...]` wrapper. */
export function stripYtdWrapper(raw: string): string {
  const eq = raw.indexOf('=');
  if (/^\s*window\.YTD\./.test(raw) && eq > -1) return raw.slice(eq + 1).trim();
  return raw;
}

function parseJsonLoose(raw: string): unknown {
  try {
    return JSON.parse(stripYtdWrapper(raw));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- X ----

type XState = { items: OwnItem[]; droppedSecrets: number };

function collectX(node: unknown, state: XState, depth = 0): void {
  if (depth > 6 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) collectX(item, state, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const tweet =
    obj.tweet && typeof obj.tweet === 'object'
      ? (obj.tweet as Record<string, unknown>)
      : obj;
  const text = typeof tweet.full_text === 'string' ? clean(tweet.full_text) : '';
  const date = toDate(tweet.created_at);
  if (text && date) {
    // Retweets are other people's words, not own content.
    if (!/^RT @/.test(text)) {
      if (looksLikeSecret(text)) state.droppedSecrets += 1;
      else {
        // Named place only; geo/coordinates are never read.
        const place =
          tweet.place && typeof tweet.place === 'object'
            ? (tweet.place as Record<string, unknown>)
            : null;
        const placeName =
          place && typeof place.full_name === 'string'
            ? clean(place.full_name)
            : place && typeof place.name === 'string'
              ? clean(place.name)
              : undefined;
        state.items.push({
          platform: 'x',
          text: text.slice(0, 500),
          date,
          theme: classifySocialTheme(text),
          place: placeName || undefined,
        });
      }
    }
    return; // do not descend into a tweet (entities/mentions are others)
  }
  for (const [key, value] of Object.entries(obj)) {
    if (PRIVATE_KEY.test(key)) continue;
    if (value && typeof value === 'object') collectX(value, state, depth + 1);
  }
}

// ------------------------------------------------------------ TikTok ----

function collectTikTok(node: unknown, state: XState, depth = 0): void {
  if (depth > 8 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) collectTikTok(item, state, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  // Own-video shapes: { Date, Link, caption?/description?/title? } under
  // Video.Videos.VideoList, or { createTime, desc } in newer exports.
  const captionRaw = obj.caption ?? obj.description ?? obj.desc ?? obj.title;
  const link = typeof obj.Link === 'string' ? obj.Link : typeof obj.link === 'string' ? obj.link : '';
  const date = toDate(obj.Date ?? obj.date ?? obj.createTime ?? obj.create_time);
  const isVideoItem = date != null && (link.includes('tiktok') || typeof captionRaw === 'string');
  if (isVideoItem && (link || typeof captionRaw === 'string')) {
    const caption = typeof captionRaw === 'string' ? clean(captionRaw) : '';
    const text = caption || 'A TikTok video I posted.';
    if (looksLikeSecret(text)) state.droppedSecrets += 1;
    else
      state.items.push({
        platform: 'tiktok',
        text: text.slice(0, 500),
        date,
        theme: classifySocialTheme(text),
      });
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (PRIVATE_KEY.test(key)) continue;
    // TikTok export section names holding other people / liked content.
    if (/^(liked|favorite|follower|following|direct|comment)/i.test(key)) continue;
    if (value && typeof value === 'object') collectTikTok(value, state, depth + 1);
  }
}

// ----------------------------------------------------------- YouTube ----

/** Minimal RFC-4180 CSV reader (quoted, multiline fields). */
export function parseCsv(raw: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quoted) {
      if (ch === '"' && raw[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cells) =>
    Object.fromEntries(header.map((h, i) => [h, (cells[i] ?? '').trim()])),
  );
}

function youtubeItem(title: string, description: string, transcript: string, date: Date | null, state: XState): void {
  const parts = [clean(title), clean(description), clean(transcript)].filter(Boolean);
  if (parts.length === 0) return;
  const text = parts.join(' — ').slice(0, 900);
  if (looksLikeSecret(text)) { state.droppedSecrets += 1; return; }
  state.items.push({
    platform: 'youtube-own',
    text,
    date,
    theme: classifySocialTheme(text),
  });
}

function collectYouTubeJson(node: unknown, state: XState, depth = 0): void {
  if (depth > 8 || node == null) return;
  if (Array.isArray(node)) {
    for (const item of node) collectYouTubeJson(item, state, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const snippet =
    obj.snippet && typeof obj.snippet === 'object'
      ? (obj.snippet as Record<string, unknown>)
      : obj;
  const title = typeof snippet.title === 'string' ? snippet.title : '';
  const date = toDate(snippet.publishedAt ?? obj.publishedAt ?? obj.date ?? obj.created_at);
  // Watch/search history entries carry titleUrl + time; own uploads do
  // not. History belongs to the history importer — never read it here.
  const isHistory = typeof obj.titleUrl === 'string' || typeof obj.header === 'string';
  if (title && !isHistory && (date || typeof snippet.description === 'string')) {
    const transcript =
      typeof obj.transcript === 'string'
        ? obj.transcript
        : typeof obj.captions === 'string'
          ? obj.captions
          : '';
    youtubeItem(
      title,
      typeof snippet.description === 'string' ? snippet.description : '',
      transcript,
      date,
      state,
    );
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    if (PRIVATE_KEY.test(key)) continue;
    if (value && typeof value === 'object') collectYouTubeJson(value, state, depth + 1);
  }
}

function parseYouTubeCsv(raw: string, state: XState): boolean {
  const rows = parseCsv(raw);
  if (rows.length === 0) return false;
  const keys = Object.keys(rows[0]);
  const titleKey = keys.find((k) => /title/.test(k));
  if (!titleKey) return false;
  const descKey = keys.find((k) => /description/.test(k));
  const dateKey = keys.find((k) => /(date|published|created|uploaded)/.test(k));
  const transcriptKey = keys.find((k) => /(transcript|caption)/.test(k));
  for (const row of rows) {
    youtubeItem(
      row[titleKey] ?? '',
      descKey ? row[descKey] : '',
      transcriptKey ? row[transcriptKey] : '',
      dateKey ? toDate(row[dateKey]) : null,
      state,
    );
  }
  return true;
}

/** Standalone caption file (.srt/.vtt): own words, honestly undated. */
function parseCaptions(raw: string, state: XState): void {
  const text = clean(
    raw
      .replace(/^WEBVTT.*$/m, '')
      .replace(/^\d+\s*$/gm, '')
      .replace(/[\d:.,]+\s*-->\s*[\d:.,]+.*$/gm, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
  if (text) youtubeItem('Captions from a video I uploaded', '', text, null, state);
}

// ------------------------------------------------------------- public ----

/**
 * Zip members that may be read. Everything else — DMs, followers,
 * likers, comments, watch history, media — is skipped unread.
 */
export function isOwnContentZipMember(name: string): boolean {
  const base = (name.split('/').pop() ?? name).toLowerCase();
  const path = name.toLowerCase();
  if (/direct-messages|followers|following|like|comment|subscriber|watch-history|search-history/.test(path)) return false;
  if (/^(tweets|note-tweet|tweets-headers)\.js$/.test(base)) return true; // X archive
  if (/tiktok.*\.json$/.test(base) || base === 'user_data.json' || base === 'user_data_tiktok.json') return true;
  if (/^(videos|my-videos|channel-videos)\.csv$/.test(base)) return true; // YouTube Takeout
  if (/(youtube|channel).*\.json$/.test(base) && !/history/.test(base)) return true;
  if (/\.(srt|vtt)$/.test(base)) return true; // own captions in export
  return false;
}

export function isOwnContentFile(name: string, raw: string): boolean {
  const base = name.toLowerCase();
  if (/\.(srt|vtt)$/.test(base)) return true;
  if (/(tweets|note-tweet).*\.js$/.test(base)) return true;
  if (/tiktok/.test(base) && /\.json$/.test(base)) return true;
  if (/^(videos|my-videos|channel-videos).*\.csv$/.test(base)) return true;
  const head = raw.slice(0, 20000);
  if (/^\s*window\.YTD\.(tweets|note_tweet)/.test(head)) return true;
  if (/"VideoList"\s*:/.test(head)) return true; // TikTok export
  if (/"full_text"\s*:/.test(head) && /"created_at"\s*:/.test(head)) return true; // X
  return false;
}

function detectPlatform(name: string, raw: string): OwnPlatform | null {
  const base = name.toLowerCase();
  if (/\.(srt|vtt)$/.test(base) || /(videos|youtube|channel)/.test(base)) return 'youtube-own';
  if (/tiktok|user_data/.test(base)) return 'tiktok';
  if (/(tweets|note-tweet|twitter)/.test(base) || /window\.YTD\./.test(raw.slice(0, 200))) return 'x';
  const head = raw.slice(0, 20000);
  if (/"VideoList"\s*:/.test(head)) return 'tiktok';
  if (/"full_text"\s*:/.test(head)) return 'x';
  if (/"publishedAt"\s*:/.test(head)) return 'youtube-own';
  return null;
}

/** Cluster own items into one dated story per year + platform + theme. */
export function ownItemsToStories(items: OwnItem[]): ImportLoreEntry[] {
  const clusters = new Map<string, OwnItem[]>();
  const undated: OwnItem[] = [];
  for (const item of items) {
    if (!item.date) { undated.push(item); continue; }
    const key = `${item.date.getFullYear()}:${item.platform}:${item.theme}`;
    clusters.set(key, [...(clusters.get(key) ?? []), item]);
  }
  const entries: ImportLoreEntry[] = [...clusters.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => {
      const [year, platform, theme] = key.split(':') as [string, OwnPlatform, SocialTheme];
      const examples = group.slice(0, 3).map((i) => `"${i.text}"`).join(', ');
      const places = [...new Set(group.map((i) => i.place).filter(Boolean))];
      const earliest = group.reduce((a, b) => ((a.date as Date) < (b.date as Date) ? a : b));
      return {
        text:
          `In ${year}, my ${PLATFORM_LABEL[platform]} show ${THEME_LABEL[theme]} ` +
          `(${group.length} ${group.length === 1 ? 'item' : 'items'}, e.g. ${examples})` +
          `${places.length ? ` — places I named: ${places.join(', ')}` : ''}.`,
        occurredAt: (earliest.date as Date).toISOString().slice(0, 10),
        source: OWN_PROVENANCE[platform],
      };
    });
  // Undated own items (e.g. a standalone caption file) stay undated —
  // no date is invented for them.
  for (const item of undated) {
    entries.push({ text: item.text, source: OWN_PROVENANCE[item.platform] });
  }
  return entries;
}

export function ownYearSummary(
  items: OwnItem[],
): Array<{ year: number; platform: OwnPlatform; items: number }> {
  const byKey = new Map<string, { year: number; platform: OwnPlatform; items: number }>();
  for (const item of items) {
    if (!item.date) continue;
    const year = item.date.getFullYear();
    const key = `${year}:${item.platform}`;
    const bucket = byKey.get(key) ?? { year, platform: item.platform, items: 0 };
    bucket.items += 1;
    byKey.set(key, bucket);
  }
  return [...byKey.values()].sort((a, b) => a.year - b.year || a.platform.localeCompare(b.platform));
}

/** Parse one or more own-content export files, deduping across them. */
export function parseOwnContent(
  files: Array<{ name: string; text: string }>,
): OwnParseResult {
  const state: XState = { items: [], droppedSecrets: 0 };
  for (const file of files) {
    const platform = detectPlatform(file.name, file.text);
    if (!platform) continue;
    if (platform === 'youtube-own' && /\.csv$/i.test(file.name)) {
      parseYouTubeCsv(file.text, state);
    } else if (platform === 'youtube-own' && /\.(srt|vtt)$/i.test(file.name)) {
      parseCaptions(file.text, state);
    } else {
      const parsed = parseJsonLoose(file.text);
      if (parsed == null) continue;
      if (platform === 'x') collectX(parsed, state);
      else if (platform === 'tiktok') collectTikTok(parsed, state);
      else collectYouTubeJson(parsed, state);
    }
  }
  const seen = new Set<string>();
  const items = state.items
    .filter((item) => {
      const key = `${item.platform}|${item.date?.toISOString() ?? 'undated'}|${item.text.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity));
  const byPlatform: Record<OwnPlatform, number> = { x: 0, tiktok: 0, 'youtube-own': 0 };
  for (const item of items) byPlatform[item.platform] += 1;
  return {
    items,
    entries: ownItemsToStories(items),
    byPlatform,
    droppedSecrets: state.droppedSecrets,
    undated: items.filter((i) => !i.date).length,
  };
}
