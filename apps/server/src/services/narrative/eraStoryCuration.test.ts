import { describe, expect, it } from 'vitest';

import {
  isUserCreatedPlaylist,
  normalizePlaylists,
  parseSpotifyPlaylistUrl,
  preserveCuration,
  readCuration,
  sortCurated,
} from './eraStoryCuration';

// Synthetic fixtures only — Marcus / Jamie, invented playlist ids.
const OWN_ID = '37i9dQZF1DXcBWIGoYBM5M'.slice(0, 22).padEnd(22, 'x');
const OWN_URL = `https://open.spotify.com/playlist/${OWN_ID}?si=synthetic`;

describe('parseSpotifyPlaylistUrl', () => {
  it('accepts playlist URLs, intl prefix, and spotify: URIs; strips query', () => {
    expect(parseSpotifyPlaylistUrl(OWN_URL)).toEqual({
      id: OWN_ID,
      url: `https://open.spotify.com/playlist/${OWN_ID}`,
    });
    expect(parseSpotifyPlaylistUrl(`https://open.spotify.com/intl-es/playlist/${OWN_ID}`)?.id).toBe(OWN_ID);
    expect(parseSpotifyPlaylistUrl(`spotify:playlist:${OWN_ID}`)?.id).toBe(OWN_ID);
  });

  it('rejects tracks, albums, lookalike hosts, http, and bad ids', () => {
    expect(parseSpotifyPlaylistUrl(`https://open.spotify.com/track/${OWN_ID}`)).toBeNull();
    expect(parseSpotifyPlaylistUrl(`https://open.spotify.com/album/${OWN_ID}`)).toBeNull();
    expect(parseSpotifyPlaylistUrl(`https://open.spotify.com.evil.example/playlist/${OWN_ID}`)).toBeNull();
    expect(parseSpotifyPlaylistUrl(`http://open.spotify.com/playlist/${OWN_ID}`)).toBeNull();
    expect(parseSpotifyPlaylistUrl('https://open.spotify.com/playlist/short')).toBeNull();
    expect(parseSpotifyPlaylistUrl('not a url')).toBeNull();
    expect(parseSpotifyPlaylistUrl(42)).toBeNull();
  });
});

describe('normalizePlaylists — user-created only', () => {
  it('keeps an attested own playlist with canonical metadata', () => {
    const [link] = normalizePlaylists(
      [{ url: OWN_URL, title: '2024 — 404', ownerDisplayName: 'Marcus', createdByUser: true }],
      '2026-01-01T00:00:00.000Z',
    );
    expect(link).toMatchObject({
      id: OWN_ID,
      url: `https://open.spotify.com/playlist/${OWN_ID}`,
      title: '2024 — 404',
      ownerDisplayName: 'Marcus',
      createdByUser: true,
      sortOrder: 0,
    });
  });

  it('rejects unattested (followed) and editorial playlists', () => {
    expect(() =>
      normalizePlaylists([{ url: OWN_URL, title: 'Followed mix', createdByUser: false }]),
    ).toThrow(/only playlists you created/);
    expect(() =>
      normalizePlaylists([
        { url: OWN_URL, title: 'Top Hits', ownerDisplayName: 'Spotify', createdByUser: true },
      ]),
    ).toThrow(/editorial/);
  });

  it('a followed playlist matching an era name still cannot attach', () => {
    // e.g. a same-named playlist owned by someone else: title match is not ownership.
    expect(() =>
      normalizePlaylists([
        { url: OWN_URL, title: '2025 era mix', ownerDisplayName: 'Jamie', createdByUser: false },
      ]),
    ).toThrow(/only playlists you created/);
  });

  it('dedupes by playlist id and renumbers order', () => {
    const links = normalizePlaylists([
      { url: OWN_URL, title: 'First', createdByUser: true },
      { url: `spotify:playlist:${OWN_ID}`, title: 'Dupe', createdByUser: true },
    ]);
    expect(links).toHaveLength(1);
    expect(links[0].title).toBe('First');
  });
});

describe('isUserCreatedPlaylist (API-shaped candidates)', () => {
  it('owner must be the user; followed/editorial excluded', () => {
    expect(isUserCreatedPlaylist({ ownerId: 'marcus-id', ownerDisplayName: 'Marcus' }, 'marcus-id')).toBe(true);
    expect(isUserCreatedPlaylist({ ownerId: 'jamie-id', ownerDisplayName: 'Jamie' }, 'marcus-id')).toBe(false);
    expect(isUserCreatedPlaylist({ ownerId: 'spotify', ownerDisplayName: 'Spotify' }, 'spotify')).toBe(false);
    expect(isUserCreatedPlaylist(null, 'marcus-id')).toBe(false);
  });
});

describe('preserveCuration across rebuilds', () => {
  it('corrected title/summary and playlists survive assembler upsert', () => {
    const existing = {
      metadata: {
        curation: {
          playlists: [{ url: OWN_URL, title: 'Marcus 2025 mix', ownerDisplayName: 'Marcus', createdByUser: true, addedAt: '2026-01-01T00:00:00.000Z', sortOrder: 0 }],
          sortOrder: 2,
          correctedTitle: '2025 — Exile season',
          correctedSummary: 'Corrected by Marcus.',
          updatedAt: '2026-01-02T00:00:00.000Z',
        },
      },
    };
    const payload = preserveCuration(
      { title: 'Assembled title', summary: 'Assembled summary', metadata: { fingerprint: 'x' } },
      existing,
    );
    expect(payload.title).toBe('2025 — Exile season');
    expect(payload.summary).toBe('Corrected by Marcus.');
    expect(readCuration(payload.metadata).playlists).toHaveLength(1);
    expect(readCuration(payload.metadata).sortOrder).toBe(2);
  });

  it('no curation = payload untouched', () => {
    const payload = { title: 'A', summary: 'B', metadata: {} };
    expect(preserveCuration(payload, { metadata: {} })).toBe(payload);
    expect(preserveCuration(payload, null)).toBe(payload);
  });
});

describe('sortCurated', () => {
  const row = (title: string, time: string, sortOrder: number | null) => ({
    title,
    time_start: time,
    metadata: sortOrder === null ? {} : { curation: { playlists: [], sortOrder, updatedAt: '2026-01-01T00:00:00.000Z' } },
  });

  it('defaults to newest first', () => {
    const rows = [row('2022', '2022-01-01', null), row('2026', '2026-01-01', null)];
    expect(sortCurated(rows).map((r) => r.title)).toEqual(['2026', '2022']);
  });

  it('user order wins once set', () => {
    const rows = [row('2026', '2026-01-01', 1), row('2022', '2022-01-01', 0)];
    expect(sortCurated(rows).map((r) => r.title)).toEqual(['2022', '2026']);
  });
});
