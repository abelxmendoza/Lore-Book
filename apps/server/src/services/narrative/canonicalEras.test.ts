import { describe, expect, it } from 'vitest';

import { buildCanonicalEraList, stripExcludedNames } from './canonicalEras';

// Synthetic fixtures only.
const OWN_ID = '37i9dQZF1DXcBWIGoYBM5M'.slice(0, 22).padEnd(22, 'x');

function ownPlaylist(title: string) {
  return {
    id: OWN_ID,
    url: `https://open.spotify.com/playlist/${OWN_ID}`,
    title,
    ownerDisplayName: 'Jamie',
    createdByUser: true,
    addedAt: '2026-01-01T00:00:00.000Z',
    sortOrder: 0,
  };
}

describe('buildCanonicalEraList', () => {
  it('orders chronologically with positions, regardless of input order', () => {
    const list = buildCanonicalEraList([
      { id: 'c', title: 'Exile Into Orbit', time_start: '2026-01-01', time_end: null, is_current: true },
      { id: 'a', title: 'AWAKEN', time_start: '2019-01-01', time_end: '2019-12-31' },
      { id: 'b', title: 'Corona', time_start: '2020-01-01', time_end: '2020-12-31' },
    ]);
    expect(list.ordering).toBe('chronological');
    expect(list.eras.map((e) => [e.position, e.title])).toEqual([
      [1, 'AWAKEN'],
      [2, 'Corona'],
      [3, 'Exile Into Orbit'],
    ]);
    expect(list.eras[2].is_current).toBe(true);
  });

  it('strips Red Beryl (not user-created) from chapter and era titles', () => {
    const list = buildCanonicalEraList(
      [{ id: 'e1', title: '2025 — Red Beryl Ledger', time_start: '2025-01-01', time_end: null, chapter_ids: ['ch1'] }],
      [{ id: 'ch1', title: 'Red Beryl Ledger', time_start: '2025-03-01', time_end: null, era_id: 'e1' }],
    );
    expect(list.eras[0].title).toBe('2025 — Ledger');
    expect(list.eras[0].chapters[0].title).toBe('Ledger');
    expect(JSON.stringify(list)).not.toMatch(/red beryl/i);
  });

  it('keeps an excluded name when the user attested an own playlist with that title', () => {
    const list = buildCanonicalEraList([
      {
        id: 'e1',
        title: 'Red Beryl Era',
        time_start: '2025-01-01',
        time_end: null,
        metadata: { curation: { playlists: [ownPlaylist('Red Beryl')] } },
      },
    ]);
    expect(list.eras[0].title).toBe('Red Beryl Era');
    expect(list.eras[0].playlists).toHaveLength(1);
  });

  it('honors per-user excludedTitles from curation', () => {
    const list = buildCanonicalEraList([
      {
        id: 'e1',
        title: 'Followed Mix Years',
        summary: 'Soundtracked by Followed Mix.',
        time_start: '2024-01-01',
        time_end: null,
        metadata: { curation: { excludedTitles: ['Followed Mix'] } },
      },
    ]);
    expect(list.eras[0].title).toBe('Years');
    expect(list.eras[0].summary).toBe('Soundtracked by .');
  });

  it('dedupes same-month same-title eras, merging chapters and playlists', () => {
    const list = buildCanonicalEraList(
      [
        { id: 'weak', title: 'Corona', time_start: '2020-03-01', time_end: null, confidence: 0.4, chapter_ids: ['ch1'] },
        {
          id: 'strong',
          title: 'Corona',
          time_start: '2020-03-15',
          time_end: null,
          confidence: 0.9,
          metadata: { curation: { playlists: [ownPlaylist('Corona Summer')] } },
        },
      ],
      [{ id: 'ch1', title: 'Quarantine', time_start: '2020-04-01', time_end: null }],
    );
    expect(list.era_count).toBe(1);
    expect(list.eras[0].id).toBe('strong');
    expect(list.eras[0].merged_duplicate_ids).toEqual(['weak']);
    expect(list.eras[0].chapters.map((c) => c.id)).toEqual(['ch1']);
    expect(list.eras[0].playlists).toHaveLength(1);
  });

  it('uses corrected titles and reports unassigned chapters', () => {
    const list = buildCanonicalEraList(
      [{
        id: 'e1',
        title: 'Untitled era',
        time_start: '2022-01-01',
        time_end: null,
        metadata: { curation: { correctedTitle: 'First Transmission' } },
      }],
      [{ id: 'orphan', title: 'Loose Chapter', time_start: '2023-01-01', time_end: null }],
    );
    expect(list.eras[0].title).toBe('First Transmission');
    expect(list.unassigned_chapters.map((c) => c.title)).toEqual(['Loose Chapter']);
  });
});

describe('stripExcludedNames', () => {
  it('tidies separators and never returns separator-only text', () => {
    expect(stripExcludedNames('Red Beryl — Ledger', ['Red Beryl'])).toBe('Ledger');
    expect(stripExcludedNames('Red Beryl', ['Red Beryl'])).toBe('');
  });
});
