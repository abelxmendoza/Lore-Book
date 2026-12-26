import { describe, expect, it } from 'vitest';

import {
  isEditorialOwner,
  movedOrder,
  parseSpotifyPlaylistUrl,
  readCuration,
  sortCurated,
} from './spotifyPlaylist';

// Synthetic fixtures only — Marcus / Jamie, invented playlist ids.
const OWN_ID = '37i9dQZF1DXcBWIGoYBM5M'.slice(0, 22).padEnd(22, 'x');

describe('spotifyPlaylist', () => {
  it('validates playlist links and rejects other Spotify links', () => {
    expect(
      parseSpotifyPlaylistUrl(`https://open.spotify.com/playlist/${OWN_ID}?si=x`)?.url,
    ).toBe(`https://open.spotify.com/playlist/${OWN_ID}`);
    expect(parseSpotifyPlaylistUrl(`https://open.spotify.com/track/${OWN_ID}`)).toBeNull();
    expect(parseSpotifyPlaylistUrl('https://example.com/playlist/' + OWN_ID)).toBeNull();
  });

  it('editorial owners are excluded', () => {
    expect(isEditorialOwner('Spotify')).toBe(true);
    expect(isEditorialOwner('Marcus')).toBe(false);
  });

  it('readCuration drops unattested/followed links, keeps own ones', () => {
    const curation = readCuration({
      curation: {
        playlists: [
          { url: `https://open.spotify.com/playlist/${OWN_ID}`, title: '2023 — Blue Screen', ownerDisplayName: 'Marcus', createdByUser: true },
          { url: `https://open.spotify.com/playlist/${'a'.repeat(22)}`, title: 'Followed', createdByUser: false },
        ],
        sortOrder: 1,
      },
    });
    expect(curation.playlists).toHaveLength(1);
    expect(curation.playlists[0].title).toBe('2023 — Blue Screen');
    expect(curation.sortOrder).toBe(1);
  });

  it('sortCurated + movedOrder drive easy reordering', () => {
    const rows = [
      { id: 'a', time_start: '2022-01-01', metadata: {} },
      { id: 'b', time_start: '2026-01-01', metadata: {} },
    ];
    expect(sortCurated(rows).map((r) => r.id)).toEqual(['b', 'a']);
    expect(movedOrder(['b', 'a'], 'a', -1)).toEqual(['a', 'b']);
    expect(movedOrder(['b', 'a'], 'b', -1)).toEqual(['b', 'a']);
  });
});
