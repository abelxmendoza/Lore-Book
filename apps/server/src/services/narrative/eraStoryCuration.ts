/**
 * User curation for Life Eras and Story Chapters: review / correct / reorder,
 * plus attaching the user's own Spotify playlists to an era or story.
 *
 * Storage is deliberately boring: everything lives in the existing
 * `metadata.curation` jsonb on `narrative_life_eras` /
 * `narrative_story_chapters` — no migration. The assemblers' upserts call
 * `preserveCuration` so a rebuild never wipes playlists, corrections, or
 * the user's chosen order.
 *
 * Playlist ownership rule: only playlists the user created may attach.
 * Followed / editorial playlists are excluded. A pasted URL alone cannot
 * prove ownership, so attach requires an explicit "I created this"
 * attestation (stored on the link) and rejects known editorial owners.
 * `isUserCreatedPlaylist` is the same rule for a future Spotify-API
 * import, where owner ids are known.
 */

import { logger } from '../../logger';
import { supabaseAdmin } from '../supabaseClient';

export type CurationKind = 'era' | 'story';

export type SpotifyPlaylistLink = {
  /** Spotify playlist id (22-char base62). */
  id: string;
  /** Canonical https://open.spotify.com/playlist/<id> */
  url: string;
  /** User-given label, e.g. "2024 — 404". Falls back to the id in UI. */
  title: string;
  /** Display name of the playlist owner as entered by the user. */
  ownerDisplayName: string;
  /** Attestation that the user created this playlist (not followed/editorial). */
  createdByUser: true;
  addedAt: string;
  sortOrder: number;
};

export type EraStoryCuration = {
  playlists: SpotifyPlaylistLink[];
  /** Position in the user's chosen order; null = chronological default. */
  sortOrder: number | null;
  correctedTitle: string | null;
  correctedSummary: string | null;
  /** Names the user confirmed are NOT theirs (e.g. a followed playlist);
   * stripped from canonical era/chapter titles and summaries. */
  excludedTitles: string[];
  updatedAt: string | null;
};

export const EMPTY_CURATION: EraStoryCuration = {
  playlists: [],
  sortOrder: null,
  correctedTitle: null,
  correctedSummary: null,
  excludedTitles: [],
  updatedAt: null,
};

const PLAYLIST_ID = /^[A-Za-z0-9]{22}$/;
/** Owners that are never "a playlist I created". */
const EDITORIAL_OWNERS = new Set([
  'spotify',
  'spotify editorial',
  'spotifycharts',
  'spotify charts',
  'spotify singles',
  'spotify studios',
]);

export type ParsedPlaylistUrl = { id: string; url: string };

/**
 * Accept open.spotify.com/playlist/<id> (optional intl-xx prefix, query
 * stripped) and spotify:playlist:<id>. Reject tracks/albums/users,
 * lookalike hosts, credentials, and malformed ids.
 */
export function parseSpotifyPlaylistUrl(raw: unknown): ParsedPlaylistUrl | null {
  if (typeof raw !== 'string') return null;
  const input = raw.trim();
  if (!input || input.length > 512) return null;

  const uri = /^spotify:playlist:([A-Za-z0-9]{22})$/.exec(input);
  if (uri) return { id: uri[1], url: `https://open.spotify.com/playlist/${uri[1]}` };

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.hostname !== 'open.spotify.com') return null;
  if (parsed.username || parsed.password) return null;
  const parts = parsed.pathname.split('/').filter(Boolean);
  const rest = parts[0]?.startsWith('intl-') ? parts.slice(1) : parts;
  if (rest.length !== 2 || rest[0] !== 'playlist' || !PLAYLIST_ID.test(rest[1])) return null;
  return { id: rest[1], url: `https://open.spotify.com/playlist/${rest[1]}` };
}

export function isEditorialOwner(ownerDisplayName: unknown): boolean {
  return (
    typeof ownerDisplayName === 'string' &&
    EDITORIAL_OWNERS.has(ownerDisplayName.trim().toLowerCase())
  );
}

/**
 * The user-created-only rule for API-shaped candidates (future import):
 * owner must be the user; followed/editorial/collaborative-not-owned
 * playlists are excluded.
 */
export function isUserCreatedPlaylist(
  candidate: { ownerId?: unknown; ownerDisplayName?: unknown } | null | undefined,
  spotifyUserId: string,
): boolean {
  if (!candidate || !spotifyUserId) return false;
  if (candidate.ownerId !== spotifyUserId) return false;
  if (isEditorialOwner(candidate.ownerDisplayName)) return false;
  return true;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Validate + normalize a playlist list from the client. Throws on bad input. */
export function normalizePlaylists(
  raw: unknown,
  now: string = new Date().toISOString(),
): SpotifyPlaylistLink[] {
  if (!Array.isArray(raw)) throw new Error('playlists must be an array');
  if (raw.length > 24) throw new Error('at most 24 playlists per era/story');
  const seen = new Set<string>();
  const out: SpotifyPlaylistLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new Error('playlist entry must be an object');
    const entry = item as Record<string, unknown>;
    const parsed = parseSpotifyPlaylistUrl(entry.url ?? entry.id);
    if (!parsed) throw new Error('not a valid Spotify playlist link');
    if (seen.has(parsed.id)) continue; // duplicates merge, first wins
    seen.add(parsed.id);
    if (entry.createdByUser !== true) {
      throw new Error('only playlists you created can be attached — confirm it is yours');
    }
    const ownerDisplayName = cleanText(entry.ownerDisplayName, 80);
    if (isEditorialOwner(ownerDisplayName)) {
      throw new Error('Spotify editorial playlists cannot be attached — only your own');
    }
    out.push({
      id: parsed.id,
      url: parsed.url,
      title: cleanText(entry.title, 120),
      ownerDisplayName,
      createdByUser: true,
      addedAt: cleanText(entry.addedAt, 40) || now,
      sortOrder: out.length,
    });
  }
  return out;
}

export function normalizeExcludedTitles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const title = cleanText(item, 120);
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    out.push(title);
    if (out.length >= 24) break;
  }
  return out;
}

export function readCuration(metadata: Record<string, unknown> | null | undefined): EraStoryCuration {
  const raw = metadata?.curation;
  if (!raw || typeof raw !== 'object') return { ...EMPTY_CURATION, playlists: [] };
  const c = raw as Record<string, unknown>;
  let playlists: SpotifyPlaylistLink[] = [];
  try {
    playlists = normalizePlaylists(Array.isArray(c.playlists) ? c.playlists : []);
  } catch {
    playlists = [];
  }
  return {
    playlists,
    sortOrder: typeof c.sortOrder === 'number' && Number.isFinite(c.sortOrder) ? c.sortOrder : null,
    correctedTitle: cleanText(c.correctedTitle, 200) || null,
    correctedSummary: cleanText(c.correctedSummary, 4000) || null,
    excludedTitles: normalizeExcludedTitles(c.excludedTitles),
    updatedAt: cleanText(c.updatedAt, 40) || null,
  };
}

/**
 * Carry user curation across an assembler rebuild: keep metadata.curation
 * from the existing row, and let corrected title/summary win over the
 * freshly assembled text.
 */
export function preserveCuration<T extends { title: string; summary: string; metadata: Record<string, unknown> }>(
  payload: T,
  existing: { metadata?: Record<string, unknown> | null } | null | undefined,
): T {
  const curation = readCuration(existing?.metadata ?? null);
  if (!curation.updatedAt && curation.playlists.length === 0 && curation.excludedTitles.length === 0) return payload;
  return {
    ...payload,
    title: curation.correctedTitle ?? payload.title,
    summary: curation.correctedSummary ?? payload.summary,
    metadata: { ...payload.metadata, curation },
  };
}

/** Display order: user's sortOrder when set, else newest first. */
export function sortCurated<T extends { metadata: Record<string, unknown>; time_start: string | null }>(
  rows: T[],
): T[] {
  const anyOrder = rows.some((r) => readCuration(r.metadata).sortOrder !== null);
  return [...rows].sort((a, b) => {
    if (anyOrder) {
      const ao = readCuration(a.metadata).sortOrder;
      const bo = readCuration(b.metadata).sortOrder;
      if (ao !== null && bo !== null && ao !== bo) return ao - bo;
      if (ao !== null && bo === null) return -1;
      if (ao === null && bo !== null) return 1;
    }
    return (b.time_start ?? '').localeCompare(a.time_start ?? '');
  });
}

const TABLE: Record<CurationKind, string> = {
  era: 'narrative_life_eras',
  story: 'narrative_story_chapters',
};

export type CurationPatch = {
  title?: string;
  summary?: string;
  playlists?: unknown;
  excludedTitles?: unknown;
};

async function loadRow(userId: string, kind: CurationKind, id: string) {
  const { data, error } = await supabaseAdmin
    .from(TABLE[kind])
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.warn({ error, userId, kind, id }, 'curation load failed');
    return null;
  }
  return data as Record<string, unknown> | null;
}

/** Apply a review/correct patch. Returns the updated row, or null if not the user's. */
export async function updateCuration(
  userId: string,
  kind: CurationKind,
  id: string,
  patch: CurationPatch,
): Promise<Record<string, unknown> | null> {
  const row = await loadRow(userId, kind, id);
  if (!row) return null;
  const metadata = (row.metadata ?? {}) as Record<string, unknown>;
  const curation = readCuration(metadata);
  const now = new Date().toISOString();

  if (patch.playlists !== undefined) curation.playlists = normalizePlaylists(patch.playlists, now);
  if (patch.excludedTitles !== undefined) {
    curation.excludedTitles = normalizeExcludedTitles(patch.excludedTitles);
  }
  const update: Record<string, unknown> = { updated_at: now };
  if (patch.title !== undefined) {
    const title = cleanText(patch.title, 200);
    if (!title) throw new Error('title cannot be empty');
    curation.correctedTitle = title;
    update.title = title;
  }
  if (patch.summary !== undefined) {
    curation.correctedSummary = cleanText(patch.summary, 4000) || null;
    update.summary = curation.correctedSummary ?? '';
  }
  curation.updatedAt = now;
  update.metadata = { ...metadata, curation };

  const { data, error } = await supabaseAdmin
    .from(TABLE[kind])
    .update(update)
    .eq('id', id)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) {
    logger.warn({ error, userId, kind, id }, 'curation update failed');
    throw new Error('could not save your changes');
  }
  return data as Record<string, unknown>;
}

/** Persist a full display order (ids in order). Only the user's rows move. */
export async function reorderCuration(
  userId: string,
  kind: CurationKind,
  orderedIds: unknown,
): Promise<number> {
  if (!Array.isArray(orderedIds) || orderedIds.length > 500) {
    throw new Error('orderedIds must be an array of at most 500 ids');
  }
  const ids = orderedIds.filter((x): x is string => typeof x === 'string' && x.length > 0);
  let moved = 0;
  for (let i = 0; i < ids.length; i += 1) {
    const row = await loadRow(userId, kind, ids[i]);
    if (!row) continue;
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const curation = readCuration(metadata);
    curation.sortOrder = i;
    curation.updatedAt = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from(TABLE[kind])
      .update({ metadata: { ...metadata, curation }, updated_at: curation.updatedAt })
      .eq('id', ids[i])
      .eq('user_id', userId);
    if (!error) moved += 1;
  }
  return moved;
}
