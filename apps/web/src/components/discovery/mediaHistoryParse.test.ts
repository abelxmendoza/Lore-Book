import { describe, expect, it } from 'vitest';
import { isMediaFile, parseMediaHistory } from './mediaHistoryParse';

describe('parseMediaHistory (YouTube)', () => {
  it('builds taste chapters; search history never becomes lore', () => {
    const raw = JSON.stringify([
      { header: 'YouTube', title: 'Watched Building a Robot Arm', titleUrl: 'https://youtube.com/watch?v=x', subtitles: [{ name: 'Maker Channel' }], time: '2024-03-01T12:00:00Z' },
      { header: 'YouTube', title: 'Watched Soldering Basics', titleUrl: 'https://youtube.com/watch?v=y', subtitles: [{ name: 'Maker Channel' }], time: '2024-03-05T12:00:00Z' },
      { header: 'YouTube', title: 'Searched for private query words', time: '2024-03-06T12:00:00Z' },
    ]);
    expect(isMediaFile('watch-history.json', raw)).toBe(true);
    const r = parseMediaHistory([{ name: 'watch-history.json', text: raw }]);
    expect(r.provenance).toBe('import:youtube');
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].text).toContain('Maker Channel');
    expect(r.entries[0].text).not.toContain('private query');
  });
});

describe('parseMediaHistory (music CSVs)', () => {
  it('Last.fm CSV clusters by year with top artists', () => {
    const csv = 'artist,track,album,date\nBand Alpha,Song One,Album,2023-05-01\nBand Alpha,Song Two,Album,2023-05-02\nBand Beta,Song Three,Album,2023-06-01';
    const r = parseMediaHistory([{ name: 'lastfm-export.csv', text: csv }]);
    expect(r.provenance).toBe('import:lastfm');
    expect(r.entries[0].text).toContain('Band Alpha');
    expect(r.entries[0].occurredAt).toBe('2023-05-01');
  });
  it('Bandcamp CSV never reads price/payment columns', () => {
    const csv = 'item title,artist,purchase date,price,card\nSynth Waves,Wave Artist,2022-01-15,12.00,4111';
    const r = parseMediaHistory([{ name: 'bandcamp-collection.csv', text: csv }]);
    expect(r.provenance).toBe('import:bandcamp');
    expect(r.entries[0].text).toContain('Wave Artist');
    expect(r.entries[0].text).not.toContain('12.00');
    expect(r.entries[0].text).not.toContain('4111');
  });
  it('undated library items stay undated', () => {
    const csv = 'Song Name,Artist Name\nNight Drive,Synth Artist';
    const r = parseMediaHistory([{ name: 'apple-music-library.csv', text: csv }]);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].occurredAt).toBeUndefined();
  });
});
