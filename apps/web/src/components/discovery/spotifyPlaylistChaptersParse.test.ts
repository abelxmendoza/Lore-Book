import { describe, expect, it } from 'vitest';

import {
  parseSpotifyPlaylistChapters,
  playlistChaptersToEntries,
} from './spotifyPlaylistChaptersParse';

// Synthetic fixtures only — Marcus, invented playlist ids.
const id = (ch: string) => ch.repeat(22);
const link = (ch: string) => `https://open.spotify.com/playlist/${id(ch)}`;

describe('parseSpotifyPlaylistChapters', () => {
  it('parses title + date range per line and previews chronologically', () => {
    const { chapters, rejected } = parseSpotifyPlaylistChapters(
      [
        `2023 | Blue Screen | ${link('b')}`,
        `2019–2021 | Night drives | ${link('a')}?si=share`,
        `Mar 2020 – Jun 2021 | Vanguard Robotics commute | ${link('c')}`,
      ].join('\n'),
    );
    expect(rejected).toEqual([]);
    expect(chapters.map((c) => c.title)).toEqual([
      'Night drives',
      'Vanguard Robotics commute',
      'Blue Screen',
    ]);
    expect(chapters[0]).toMatchObject({
      start: '2019-01-01',
      end: '2021-01-01',
      rangeLabel: '2019–2021',
      url: link('a'),
    });
    expect(chapters[1]).toMatchObject({ start: '2020-03-01', end: '2021-06-01' });
    expect(chapters[2]).toMatchObject({ start: '2023-01-01', end: null });
  });

  it('accepts bare links, URIs, ongoing ranges; undated chapters sort last', () => {
    const { chapters } = parseSpotifyPlaylistChapters(
      [
        link('d'),
        `2024–present | Current era | spotify:playlist:${id('e')}`,
        `- 2018 | First apartment | ${link('f')}`,
      ].join('\n'),
    );
    expect(chapters.map((c) => c.title)).toEqual([
      'First apartment',
      'Current era',
      'Untitled playlist chapter',
    ]);
    expect(chapters[1]).toMatchObject({ ongoing: true, rangeLabel: '2024–present' });
    expect(chapters[2]).toMatchObject({ start: null, rangeLabel: 'Date unknown' });
  });

  it('dedupes by playlist id and rejects non-playlist / bad lines', () => {
    const { chapters, rejected, duplicateCount } = parseSpotifyPlaylistChapters(
      [
        `2019 | Night drives | ${link('a')}`,
        `2019 | Same playlist again | ${link('a')}?si=other`,
        `A track, not a chapter | https://open.spotify.com/track/${id('g')}`,
        'just some notes with no link',
        `2025–2022 | Backwards | ${link('h')}`,
      ].join('\n'),
    );
    expect(chapters).toHaveLength(1);
    expect(duplicateCount).toBe(1);
    expect(rejected).toHaveLength(3);
    expect(rejected[0].reason).toMatch(/not a playlist/);
    expect(rejected[2].reason).toMatch(/ends before it starts/);
  });
});

describe('playlistChaptersToEntries', () => {
  const { chapters } = parseSpotifyPlaylistChapters(
    `2019–2021 | Night drives | ${link('a')}\n${link('d')}`,
  );

  it('produces no entries without the created-by-me attestation', () => {
    expect(playlistChaptersToEntries(chapters, { createdByUser: false })).toEqual([]);
  });

  it('makes deterministic dated stories with spotify-playlist provenance', () => {
    const entries = playlistChaptersToEntries(chapters, { createdByUser: true });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      text:
        'From 2019 to 2021, one chapter of my life is marked by my Spotify ' +
        `playlist "Night drives" — a playlist I created for that era. Playlist: ${link('a')}`,
      occurredAt: '2019-01-01',
      // Server stamps provenance import:spotify-playlist.
      source: 'spotify-playlist',
    });
    // Undated chapter still imports, just without a date.
    expect(entries[1].occurredAt).toBeUndefined();
    expect(entries[1].source).toBe('spotify-playlist');
    // Re-running yields identical text, so server-side duplicates merge.
    expect(playlistChaptersToEntries(chapters, { createdByUser: true })).toEqual(entries);
  });
});

describe('impossible calendar dates (synthetic fresh-user finding)', () => {
  it('rejects Feb 31 / Apr 31 instead of rolling over to Mar 3', () => {
    const { chapters, rejected } = parseSpotifyPlaylistChapters(
      [
        `Feb 31, 2021 | Impossible | ${link('a')}`,
        `2021-02-31 | Also impossible | ${link('b')}`,
        `Feb 29, 2020 | Leap day | ${link('c')}`,
      ].join('\n'),
    );
    expect(chapters.map((c) => c.start)).toEqual(['2020-02-29']);
    expect(rejected).toHaveLength(2);
  });
});
