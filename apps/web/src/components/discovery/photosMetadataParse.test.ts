import { describe, expect, it } from 'vitest';

import {
  isPhotosMetadataFile,
  isPhotosMetadataMember,
  looksLikePhotosZip,
  parsePhotosMetadata,
} from './photosMetadataParse';

const sidecar = (title: string, ts: string, description = '') =>
  JSON.stringify({
    title,
    description,
    photoTakenTime: { timestamp: ts, formatted: 'Mar 4, 2024' },
    geoData: { latitude: 33.8366, longitude: -117.9143, altitude: 50 },
    people: [{ name: 'Jamie Example' }],
  });

describe('photos metadata detection', () => {
  it('matches sidecars only, never media', () => {
    expect(isPhotosMetadataMember('Google Photos/2024/IMG_1.jpg.supplemental-metadata.json')).toBe(true);
    expect(isPhotosMetadataMember('Google Photos/2024/IMG_1.jpg')).toBe(false);
    expect(looksLikePhotosZip(['a/IMG_1.jpg', 'a/IMG_1.jpg.supplemental-metadata.json'])).toBe(true);
    expect(looksLikePhotosZip(['conversations.json'])).toBe(false);
    expect(isPhotosMetadataFile('IMG_1.jpg.supplemental-metadata.json', '{}')).toBe(true);
    expect(isPhotosMetadataFile('data.json', sidecar('IMG_1.jpg', '1709510400'))).toBe(true);
    expect(isPhotosMetadataFile('data.json', '{"hello":1}')).toBe(false);
  });
});

describe('parsePhotosMetadata', () => {
  it('clusters by month; people labels and coordinates never become lore', () => {
    const { entries, photos } = parsePhotosMetadata([
      { name: 'IMG_1.jpg.supplemental-metadata.json', text: sidecar('IMG_1.jpg', '1709510400', 'First day at the new job') },
      { name: 'IMG_2.jpg.supplemental-metadata.json', text: sidecar('IMG_2.jpg', '1709683200') },
      { name: 'IMG_1-dup.json', text: sidecar('IMG_1.jpg', '1709510400', 'First day at the new job') },
      { name: 'undated.json', text: JSON.stringify({ title: 'IMG_3.jpg' }) },
      { name: 'broken.json', text: 'not json' },
    ]);
    expect(photos).toHaveLength(2);
    expect(entries).toHaveLength(1);
    expect(entries[0].source).toBe('photos');
    expect(entries[0].occurredAt).toBe('2024-03-04');
    expect(entries[0].text).toContain('Photos — March 2024: 2 photos');
    expect(entries[0].text).toContain('First day at the new job');
    expect(entries[0].text).not.toContain('Jamie');
    expect(entries[0].text).not.toContain('33.8366');
    expect(entries[0].text).not.toContain('-117.9143');
  });
});
