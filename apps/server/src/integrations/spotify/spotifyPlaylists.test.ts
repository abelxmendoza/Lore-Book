import { describe, expect, it } from 'vitest';

import {
  applySavedOrder,
  buildPlaylistPreview,
  dateRangeFromAddedAt,
  filterOwnPlaylists,
  isOwnPlaylist,
  playlistTrackTotal,
  toPlaylistSummary,
  toTrackAdd,
  validateReorder,
  type SpotifyPlaylistSummary,
} from './spotifyPlaylists';

// Synthetic fixtures only — Marcus / Jamie, invented ids.
const MARCUS = 'marcus-user-id';
const JAMIE = 'jamie-user-id';

function playlist(overrides: Partial<SpotifyPlaylistSummary>): SpotifyPlaylistSummary {
  return {
    id: 'pl-1',
    name: 'Blue Screen',
    description: '',
    ownerId: MARCUS,
    ownerDisplayName: 'Marcus',
    collaborative: false,
    isPublic: true,
    trackTotal: 3,
    url: 'https://open.spotify.com/playlist/pl-1',
    imageUrl: null,
    ...overrides,
  };
}

describe('own-only filter', () => {
  it('keeps only playlists whose owner.id is the current user', () => {
    const result = filterOwnPlaylists(
      [
        playlist({ id: 'own-1' }),
        playlist({ id: 'followed', name: 'RED BERYL (2025)', ownerId: JAMIE, ownerDisplayName: 'Jamie' }),
        playlist({ id: 'editorial', name: 'Discover Weekly', ownerId: 'spotify', ownerDisplayName: 'Spotify' }),
        playlist({ id: 'collab-other', collaborative: true, ownerId: JAMIE }),
        playlist({ id: 'own-2', collaborative: true }),
      ],
      MARCUS,
    );
    expect(result.own.map((p) => p.id)).toEqual(['own-1', 'own-2']);
    expect(result.excludedCount).toBe(3);
  });

  it('never treats editorial or missing owners as own', () => {
    expect(isOwnPlaylist({ ownerId: 'spotify' }, 'spotify')).toBe(false);
    expect(isOwnPlaylist({ ownerId: '' }, MARCUS)).toBe(false);
    expect(isOwnPlaylist({ ownerId: MARCUS }, '')).toBe(false);
  });

  it('dedupes repeated playlist ids', () => {
    const result = filterOwnPlaylists([playlist({ id: 'a' }), playlist({ id: 'a' })], MARCUS);
    expect(result.own).toHaveLength(1);
  });
});

describe('date ranges from added_at', () => {
  it('uses earliest and latest added_at, ignoring epoch placeholders', () => {
    const range = dateRangeFromAddedAt([
      { addedAt: '2023-06-15T10:00:00Z', trackName: 'B', artistNames: [] },
      { addedAt: '1970-01-01T00:00:00Z', trackName: 'Legacy', artistNames: [] },
      { addedAt: '2021-02-01T10:00:00Z', trackName: 'A', artistNames: [] },
      { addedAt: null, trackName: 'Local', artistNames: [] },
    ]);
    expect(range.start).toBe('2021-02-01');
    expect(range.end).toBe('2023-06-15');
    expect(range.earliestIso).toBe('2021-02-01T10:00:00.000Z');
  });

  it('undated when no usable added_at', () => {
    expect(dateRangeFromAddedAt([])).toEqual({ start: null, end: null, earliestIso: undefined });
  });
});

describe('preview entry', () => {
  it('builds deterministic entry text from Spotify data only', () => {
    const preview = buildPlaylistPreview(
      playlist({ description: 'Night drives &amp; rain' }),
      [
        { addedAt: '2023-06-15T10:00:00Z', trackName: 'Later Song', artistNames: ['Jamie'] },
        { addedAt: '2021-02-01T10:00:00Z', trackName: 'First Song', artistNames: ['Marcus'] },
      ],
    );
    expect(preview.rangeLabel).toBe('Feb 2021 – Jun 2023');
    expect(preview.occurredAt).toBe('2021-02-01T10:00:00.000Z');
    expect(preview.entryText).toContain('"Blue Screen" (Feb 2021 – Jun 2023)');
    expect(preview.entryText).toContain('Night drives & rain');
    expect(preview.entryText).toContain('First Song by Marcus');
    expect(preview.sampleTracks[0].name).toBe('First Song');
  });

  it('honors a corrected title from review', () => {
    const preview = buildPlaylistPreview(playlist({}), [], { correctedTitle: 'Blue Screen Era' });
    expect(preview.entryText).toContain('"Blue Screen Era" (Undated)');
    expect(preview.occurredAt).toBeUndefined();
  });
});

describe('reorder', () => {
  const own = [playlist({ id: 'a' }), playlist({ id: 'b' }), playlist({ id: 'c' })];

  it('applySavedOrder puts saved ids first, appends new ones', () => {
    expect(applySavedOrder(own, ['c', 'a']).map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(applySavedOrder(own, ['gone']).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('validateReorder requires an exact permutation of own ids', () => {
    expect(validateReorder(['a', 'b'], ['b', 'a'])).toEqual(['b', 'a']);
    expect(() => validateReorder(['a', 'b'], ['a'])).toThrow(/exactly once/);
    expect(() => validateReorder(['a', 'b'], ['a', 'followed'])).toThrow(/not one of your own/);
    expect(() => validateReorder(['a', 'b'], ['a', 'a'])).toThrow(/twice/);
  });
});

describe('raw mapping', () => {
  it('maps Spotify API playlist objects', () => {
    const summary = toPlaylistSummary({
      id: 'abc',
      name: 'Mix',
      owner: { id: MARCUS, display_name: 'Marcus' },
      tracks: { total: 42 },
      external_urls: { spotify: 'https://open.spotify.com/playlist/abc' },
    });
    expect(summary?.ownerId).toBe(MARCUS);
    expect(summary?.trackTotal).toBe(42);
    expect(toPlaylistSummary({ name: 'no id' })).toBeNull();
  });

  it('reads track counts from the Feb 2026 items shape, not stale tracks', () => {
    // Live bug: every row showed "0 tracks" — new apps get items.total
    // while legacy tracks is null or a stale 0.
    expect(playlistTrackTotal({ items: { total: 37 }, tracks: null })).toBe(37);
    expect(playlistTrackTotal({ items: { total: 37 }, tracks: { total: 0 } })).toBe(37);
    expect(playlistTrackTotal({ tracks: { total: 42 } })).toBe(42);
    expect(playlistTrackTotal({ track_count: 9 })).toBe(9);
    expect(playlistTrackTotal({})).toBe(0);
    const summary = toPlaylistSummary({
      id: 'abc',
      name: 'Mix',
      owner: { id: MARCUS, display_name: 'Marcus' },
      items: { href: 'https://api.spotify.com/v1/playlists/abc/items', total: 37 },
      tracks: null,
    });
    expect(summary?.trackTotal).toBe(37);
  });

  it('maps playlist entries from both item and track inner keys', () => {
    expect(
      toTrackAdd({
        added_at: '2021-02-01T10:00:00Z',
        item: { name: 'First Song', artists: [{ name: 'Marcus' }] },
      }),
    ).toEqual({ addedAt: '2021-02-01T10:00:00Z', trackName: 'First Song', artistNames: ['Marcus'] });
    expect(
      toTrackAdd({
        added_at: '2021-02-01T10:00:00Z',
        track: { name: 'First Song', artists: [{ name: 'Jamie' }] },
      })?.artistNames,
    ).toEqual(['Jamie']);
    expect(toTrackAdd({ added_at: '2021-02-01T10:00:00Z', item: null })).toBeNull();
  });

  it('metadata-only preview keeps Spotify count and says the range is unavailable', () => {
    const preview = buildPlaylistPreview(playlist({ trackTotal: 37 }), [], {
      trackFetchWarning:
        'Spotify would not return the track list (Spotify API failed: 403). Previewing from playlist metadata only — date range unavailable.',
    });
    expect(preview.trackCount).toBe(37);
    expect(preview.start).toBeNull();
    expect(preview.occurredAt).toBeUndefined();
    expect(preview.trackFetchWarning).toContain('date range unavailable');
    expect(preview.entryText).toContain('date range is unavailable');
    expect(preview.entryText).toContain('Spotify lists 37 tracks');
    expect(preview.entryText).not.toContain('0 tracks');
  });
});
