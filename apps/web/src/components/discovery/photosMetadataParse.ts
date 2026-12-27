/**
 * Photos metadata import — Apple / Google Takeout photo metadata JSON
 * becomes dated life stories, parsed entirely in the browser.
 *
 * - Metadata ONLY: image/video files are never read, uploaded, or looked
 *   at. In a Takeout .zip only the metadata .json sidecars are extracted;
 *   the media members are skipped unread.
 * - No face recognition, ever: `people` labels in the metadata are dropped,
 *   not imported. Precise coordinates are dropped too — a photo's date,
 *   title, and the user's own description are the lore.
 * - Photos cluster by month ("Photos — March 2024: 42 photos…") so a
 *   10,000-photo library becomes chapters, not 10,000 entries.
 * - Provenance import:photos (client source 'photos').
 *
 * HONESTY: built from the documented Google Takeout sidecar shape
 * ({ title, description, photoTakenTime: { timestamp }, geoData, people })
 * plus a generic { title/filename, dateTaken } shape, and synthetic
 * fixtures. It has NOT yet been tested against a real Apple/Google export.
 * Preview-before-import is the safety net; the UI says so.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { looksLikeSecret } from './chatgptHistoryParse';

export const PHOTOS_IMPORT_SOURCE = 'photos';

export type PhotosMetadataFile = { name: string; text: string };

export type PhotoMeta = {
  title: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  description?: string;
};

export type PhotosParseResult = {
  entries: ImportLoreEntry[];
  photos: PhotoMeta[];
  droppedSecrets: number;
  undated: number;
};

/**
 * A photo-metadata sidecar inside an export zip. Google Takeout names them
 * `<photo>.supplemental-metadata.json` (older exports: `<photo>.json`
 * beside the image); media members never match.
 */
export function isPhotosMetadataMember(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  if (base.startsWith('._') || name.includes('__MACOSX/')) return false;
  return (
    /\.supplemental-metadata\.json$/i.test(base) ||
    /metadata.*\.json$/i.test(base) ||
    /\.(jpe?g|png|heic|heif|gif|webp|mp4|mov)\.json$/i.test(base)
  );
}

/** Zip-level sniff: does this archive look like a photos export? */
export function looksLikePhotosZip(memberNames: string[]): boolean {
  return memberNames.some((name) => isPhotosMetadataMember(name));
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function toIsoDate(value: unknown): string | undefined {
  let date: Date | null = null;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    date = new Date(value < 1e12 ? value * 1000 : value);
  } else if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value);
    date = Number.isFinite(numeric) && numeric > 0 && /^\d+$/.test(value.trim())
      ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
      : new Date(value);
  }
  if (!date || Number.isNaN(date.getTime())) return undefined;
  const year = date.getUTCFullYear();
  if (year < 1900 || year > 2100) return undefined;
  return date.toISOString().slice(0, 10);
}

function photoFromObject(obj: Record<string, unknown>): PhotoMeta | 'undated' | 'secret' | null {
  const taken = obj.photoTakenTime as Record<string, unknown> | undefined;
  const created = obj.creationTime as Record<string, unknown> | undefined;
  const date =
    toIsoDate(taken?.timestamp) ??
    toIsoDate(created?.timestamp) ??
    toIsoDate(obj.dateTaken ?? obj.date_taken ?? obj.takenAt ?? obj.created_at ?? obj.date);
  const rawTitle =
    typeof obj.title === 'string'
      ? obj.title
      : typeof obj.filename === 'string'
        ? obj.filename
        : typeof obj.fileName === 'string'
          ? obj.fileName
          : '';
  const title = cleanText(rawTitle).slice(0, 120);
  if (!title && !date) return null;
  if (title && looksLikeSecret(title)) return 'secret';
  if (!date) return 'undated';
  const rawDescription = typeof obj.description === 'string' ? cleanText(obj.description) : '';
  const description =
    rawDescription && !looksLikeSecret(rawDescription) ? rawDescription.slice(0, 300) : undefined;
  // Deliberately never read: obj.people (face labels), obj.geoData /
  // latitude / longitude (precise location), obj.url / image bytes.
  return { title: title || 'Untitled photo', date, description };
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function photosToStories(photos: PhotoMeta[]): ImportLoreEntry[] {
  const byMonth = new Map<string, PhotoMeta[]>();
  for (const photo of photos) {
    const key = photo.date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), photo]);
  }
  const entries: ImportLoreEntry[] = [];
  for (const [month, monthPhotos] of [...byMonth.entries()].sort()) {
    const [year, monthNumber] = month.split('-').map(Number);
    const described = monthPhotos.filter((p) => p.description);
    let text =
      `Photos — ${MONTH_NAMES[monthNumber - 1]} ${year}: ${monthPhotos.length} photo${monthPhotos.length === 1 ? '' : 's'} ` +
      `from ${monthPhotos[0].date} to ${monthPhotos[monthPhotos.length - 1].date}.`;
    if (described.length > 0) {
      text += `\n${described
        .slice(0, 20)
        .map((p) => `${p.date} — ${p.description}`)
        .join('\n')}`;
    }
    entries.push({ text, occurredAt: monthPhotos[0].date, source: PHOTOS_IMPORT_SOURCE });
  }
  return entries;
}

/** Content sniff for a single metadata JSON file dropped directly. */
export function isPhotosMetadataFile(name: string, text: string): boolean {
  if (/\.supplemental-metadata\.json$/i.test(name)) return true;
  if (!/\.json$/i.test(name)) return false;
  const head = text.slice(0, 20_000);
  return /"photoTakenTime"\s*:/.test(head) && /"title"\s*:/.test(head);
}

export function parsePhotosMetadata(files: PhotosMetadataFile[]): PhotosParseResult {
  const photos: PhotoMeta[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let undated = 0;

  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.text);
    } catch {
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const result = photoFromObject(item as Record<string, unknown>);
      if (result === 'secret') {
        droppedSecrets += 1;
        continue;
      }
      if (result === 'undated') {
        undated += 1;
        continue;
      }
      if (!result) continue;
      const key = `${result.date}|${result.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      photos.push(result);
    }
  }

  photos.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return { entries: photosToStories(photos), photos, droppedSecrets, undated };
}
