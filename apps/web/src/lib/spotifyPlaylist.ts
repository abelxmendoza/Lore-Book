/**
 * Spotify playlist links for eras/stories — client mirror of the server
 * rules in apps/server/src/services/narrative/eraStoryCuration.ts.
 * Only playlists the user created attach; followed/editorial are excluded.
 */

export type SpotifyPlaylistLink = {
  id: string;
  url: string;
  title: string;
  ownerDisplayName: string;
  createdByUser: true;
  addedAt: string;
  sortOrder: number;
};

export type EraStoryCuration = {
  playlists: SpotifyPlaylistLink[];
  sortOrder: number | null;
  correctedTitle: string | null;
  correctedSummary: string | null;
  updatedAt: string | null;
};

const PLAYLIST_ID = /^[A-Za-z0-9]{22}$/;
const EDITORIAL_OWNERS = new Set([
  'spotify',
  'spotify editorial',
  'spotifycharts',
  'spotify charts',
  'spotify singles',
  'spotify studios',
]);

export function parseSpotifyPlaylistUrl(
  raw: unknown,
): { id: string; url: string } | null {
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
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'open.spotify.com') return null;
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

export function readCuration(
  metadata: Record<string, unknown> | null | undefined,
): EraStoryCuration {
  const raw = metadata?.curation;
  const empty: EraStoryCuration = {
    playlists: [],
    sortOrder: null,
    correctedTitle: null,
    correctedSummary: null,
    updatedAt: null,
  };
  if (!raw || typeof raw !== 'object') return empty;
  const c = raw as Record<string, unknown>;
  const playlists: SpotifyPlaylistLink[] = [];
  if (Array.isArray(c.playlists)) {
    for (const item of c.playlists) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const parsed = parseSpotifyPlaylistUrl(entry.url ?? entry.id);
      if (!parsed || entry.createdByUser !== true) continue;
      if (playlists.some((p) => p.id === parsed.id)) continue;
      playlists.push({
        id: parsed.id,
        url: parsed.url,
        title: typeof entry.title === 'string' ? entry.title : '',
        ownerDisplayName:
          typeof entry.ownerDisplayName === 'string' ? entry.ownerDisplayName : '',
        createdByUser: true,
        addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : '',
        sortOrder: playlists.length,
      });
    }
  }
  return {
    playlists,
    sortOrder:
      typeof c.sortOrder === 'number' && Number.isFinite(c.sortOrder) ? c.sortOrder : null,
    correctedTitle: typeof c.correctedTitle === 'string' ? c.correctedTitle : null,
    correctedSummary: typeof c.correctedSummary === 'string' ? c.correctedSummary : null,
    updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : null,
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

/** Move one item up/down in a displayed list; returns the new id order. */
export function movedOrder(ids: string[], id: string, direction: -1 | 1): string[] {
  const index = ids.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= ids.length) return ids;
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
