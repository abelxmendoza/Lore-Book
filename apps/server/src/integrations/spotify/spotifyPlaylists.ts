/**
 * Spotify own-playlists logic — pure, testable, no network.
 *
 * Own-only rule (the whole point): a playlist becomes lore only when
 * `owner.id === currentUser.id`. Followed playlists, collaborative
 * playlists owned by someone else, and Spotify editorial playlists
 * (owner.id === 'spotify', e.g. Discover Weekly / RED BERYL-type
 * followed lists) are excluded server-side, never just hidden in UI.
 *
 * Date ranges come from track `added_at` values (earliest = chapter
 * start, latest = chapter end), not from titles or guesses.
 *
 * Spotify's Feb 2026 Web API changes renamed playlist `tracks` to
 * `items` (summary `items.total`, entries `items[].item`) and removed
 * GET /playlists/{id}/tracks in favour of /items for new apps. Both
 * shapes are mapped here so older apps keep working too.
 */

export type SpotifyPlaylistSummary = {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  ownerDisplayName: string;
  collaborative: boolean;
  isPublic: boolean | null;
  trackTotal: number;
  url: string;
  imageUrl: string | null;
};

export type SpotifyTrackAdd = {
  addedAt: string | null;
  trackName: string;
  artistNames: string[];
};

export type OwnPlaylistsResult = {
  own: SpotifyPlaylistSummary[];
  /** Count of followed/editorial/other-owned playlists that were excluded. */
  excludedCount: number;
};

export type PlaylistPreview = {
  playlist: SpotifyPlaylistSummary;
  trackCount: number;
  /** ISO date (YYYY-MM-DD) of earliest track added_at, null when unknown. */
  start: string | null;
  /** ISO date (YYYY-MM-DD) of latest track added_at, null when unknown. */
  end: string | null;
  rangeLabel: string;
  sampleTracks: Array<{ name: string; artists: string; addedAt: string | null }>;
  /**
   * Set when Spotify would not return the track list: the preview is
   * built from playlist metadata only and the date range is unavailable.
   * Never silently dropped — the UI shows it next to the chapter.
   */
  trackFetchWarning: string | null;
  /** Deterministic lore entry text; invents nothing beyond Spotify data. */
  entryText: string;
  /** ISO timestamp for import occurredAt (earliest added_at). */
  occurredAt: string | undefined;
};

const EDITORIAL_OWNER_IDS = new Set(['spotify']);

export function isOwnPlaylist(
  playlist: Pick<SpotifyPlaylistSummary, 'ownerId'>,
  currentUserId: string,
): boolean {
  if (!currentUserId || !playlist.ownerId) return false;
  if (EDITORIAL_OWNER_IDS.has(playlist.ownerId.toLowerCase())) return false;
  return playlist.ownerId === currentUserId;
}

export function filterOwnPlaylists(
  playlists: SpotifyPlaylistSummary[],
  currentUserId: string,
): OwnPlaylistsResult {
  const own: SpotifyPlaylistSummary[] = [];
  let excludedCount = 0;
  const seen = new Set<string>();
  for (const playlist of playlists) {
    if (!playlist.id || seen.has(playlist.id)) continue;
    seen.add(playlist.id);
    if (isOwnPlaylist(playlist, currentUserId)) own.push(playlist);
    else excludedCount += 1;
  }
  return { own, excludedCount };
}

/** Apply a saved user order; unknown ids drop, new playlists append in list order. */
export function applySavedOrder(
  playlists: SpotifyPlaylistSummary[],
  savedOrder: string[] | null | undefined,
): SpotifyPlaylistSummary[] {
  if (!savedOrder?.length) return [...playlists];
  const byId = new Map(playlists.map((p) => [p.id, p]));
  const ordered: SpotifyPlaylistSummary[] = [];
  for (const id of savedOrder) {
    const found = byId.get(id);
    if (found) {
      ordered.push(found);
      byId.delete(id);
    }
  }
  for (const playlist of playlists) {
    if (byId.has(playlist.id)) ordered.push(playlist);
  }
  return ordered;
}

/** Validate a reorder request is an exact permutation of the own-playlist ids. */
export function validateReorder(ownIds: string[], orderedIds: unknown): string[] {
  if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== 'string')) {
    throw new Error('orderedIds must be an array of playlist id strings');
  }
  const own = new Set(ownIds);
  const seen = new Set<string>();
  for (const id of orderedIds as string[]) {
    if (!own.has(id)) throw new Error(`Playlist ${id} is not one of your own playlists`);
    if (seen.has(id)) throw new Error(`Playlist ${id} appears twice in the order`);
    seen.add(id);
  }
  if (seen.size !== own.size) {
    throw new Error('orderedIds must list every one of your own playlists exactly once');
  }
  return orderedIds as string[];
}

function validAddedAt(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  // Spotify uses 1970-01-01T00:00:00Z for some legacy/local adds; treat as unknown.
  if (!Number.isFinite(t) || t <= Date.parse('1971-01-01T00:00:00Z')) return null;
  if (t > Date.now() + 24 * 60 * 60 * 1000) return null;
  return t;
}

export function dateRangeFromAddedAt(tracks: SpotifyTrackAdd[]): {
  start: string | null;
  end: string | null;
  earliestIso: string | undefined;
} {
  let min: number | null = null;
  let max: number | null = null;
  for (const track of tracks) {
    const t = validAddedAt(track.addedAt);
    if (t === null) continue;
    if (min === null || t < min) min = t;
    if (max === null || t > max) max = t;
  }
  if (min === null || max === null) return { start: null, end: null, earliestIso: undefined };
  return {
    start: new Date(min).toISOString().slice(0, 10),
    end: new Date(max).toISOString().slice(0, 10),
    earliestIso: new Date(min).toISOString(),
  };
}

const MONTH_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthLabel(isoDate: string): string {
  const [year, month] = isoDate.split('-').map(Number);
  return `${MONTH_LABEL[(month ?? 1) - 1]} ${year}`;
}

export function rangeLabel(start: string | null, end: string | null): string {
  if (!start) return 'Undated';
  if (!end || start.slice(0, 7) === end.slice(0, 7)) return monthLabel(start);
  if (start.slice(0, 4) === end.slice(0, 4)) {
    return `${MONTH_LABEL[Number(start.slice(5, 7)) - 1]}–${monthLabel(end)}`;
  }
  return `${monthLabel(start)} – ${monthLabel(end)}`;
}

function cleanDescription(raw: string): string {
  // Spotify descriptions can carry HTML entities; keep it plain and bounded.
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

export function buildPlaylistPreview(
  playlist: SpotifyPlaylistSummary,
  tracks: SpotifyTrackAdd[],
  options?: { correctedTitle?: string; trackFetchWarning?: string },
): PlaylistPreview {
  const { start, end, earliestIso } = dateRangeFromAddedAt(tracks);
  const label = rangeLabel(start, end);
  const title = (options?.correctedTitle?.trim() || playlist.name || 'Untitled playlist').slice(0, 200);
  const description = cleanDescription(playlist.description ?? '');

  const dated = tracks
    .filter((t) => validAddedAt(t.addedAt) !== null && t.trackName)
    .sort((a, b) => Date.parse(a.addedAt!) - Date.parse(b.addedAt!));
  const sampleSource = dated.length ? dated : tracks.filter((t) => t.trackName);
  const sampleTracks = sampleSource.slice(0, 5).map((t) => ({
    name: t.trackName,
    artists: t.artistNames.join(', '),
    addedAt: t.addedAt,
  }));

  const trackFetchWarning = options?.trackFetchWarning ?? null;
  // Metadata-only preview: Spotify's own count beats claiming 0 tracks.
  const trackCount = tracks.length > 0 ? tracks.length : playlist.trackTotal;
  const lines = [
    `Spotify playlist chapter: "${title}" (${label}).`,
    trackFetchWarning
      ? `I created this playlist on Spotify. Spotify would not return its track list, so the date range is unavailable.${
          trackCount > 0 ? ` Spotify lists ${trackCount} track${trackCount === 1 ? '' : 's'} in it.` : ''
        }`
      : `I created this playlist on Spotify${start ? ` and added tracks to it from ${start} to ${end}` : ''}. It has ${tracks.length} track${tracks.length === 1 ? '' : 's'}.`,
  ];
  if (description) lines.push(`Playlist description: ${description}`);
  if (sampleTracks.length) {
    lines.push(
      `Early tracks I added: ${sampleTracks
        .map((t) => (t.artists ? `${t.name} by ${t.artists}` : t.name))
        .join('; ')}.`,
    );
  }
  lines.push(`Playlist: ${playlist.url}`);

  return {
    playlist,
    trackCount,
    trackFetchWarning,
    start,
    end,
    rangeLabel: label,
    sampleTracks,
    entryText: lines.join('\n'),
    occurredAt: earliestIso,
  };
}

/**
 * Track count across API shapes. Feb 2026+: `items.total` is current and
 * legacy `tracks.total` may be null or stale (0); older apps only send
 * `tracks.total`. Prefer items, fall back to tracks / track_count.
 */
export function playlistTrackTotal(raw: any): number {
  if (typeof raw?.items?.total === 'number') return raw.items.total;
  if (typeof raw?.tracks?.total === 'number') return raw.tracks.total;
  if (typeof raw?.track_count === 'number') return raw.track_count;
  if (Array.isArray(raw?.items?.items)) return raw.items.items.length;
  if (Array.isArray(raw?.tracks?.items)) return raw.tracks.items.length;
  return 0;
}

/** Map a raw Spotify API playlist object to a summary; null when unusable. */
export function toPlaylistSummary(raw: any): SpotifyPlaylistSummary | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const ownerId = typeof raw.owner?.id === 'string' ? raw.owner.id : '';
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    ownerId,
    ownerDisplayName: typeof raw.owner?.display_name === 'string' ? raw.owner.display_name : '',
    collaborative: raw.collaborative === true,
    isPublic: typeof raw.public === 'boolean' ? raw.public : null,
    trackTotal: playlistTrackTotal(raw),
    url:
      typeof raw.external_urls?.spotify === 'string'
        ? raw.external_urls.spotify
        : `https://open.spotify.com/playlist/${raw.id}`,
    imageUrl: typeof raw.images?.[0]?.url === 'string' ? raw.images[0].url : null,
  };
}

export function toTrackAdd(raw: any): SpotifyTrackAdd | null {
  // Feb 2026+: entries carry `item`; older shape carries `track`.
  const track = raw?.item ?? raw?.track;
  if (!track || typeof track.name !== 'string') return null;
  return {
    addedAt: typeof raw.added_at === 'string' ? raw.added_at : null,
    trackName: track.name,
    artistNames: Array.isArray(track.artists)
      ? track.artists.map((a: any) => a?.name).filter((n: unknown): n is string => typeof n === 'string')
      : [],
  };
}
