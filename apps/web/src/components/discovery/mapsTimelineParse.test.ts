import { describe, expect, it } from 'vitest';

import {
  generalizeAddress,
  isMapsTimelineFile,
  parseMapsTimeline,
} from './mapsTimelineParse';

const semantic = JSON.stringify({
  timelineObjects: [
    {
      placeVisit: {
        location: { name: 'Home', address: '12 Example Ave, Springfield, CA 90000', latitudeE7: 340000000 },
        duration: { startTimestamp: '2024-03-01T08:00:00Z' },
      },
    },
    {
      placeVisit: {
        location: { name: 'Vanguard Robotics', address: '99 Industrial Way, Springfield, CA' },
        duration: { startTimestamp: '2024-03-02T08:00:00Z' },
      },
    },
    {
      placeVisit: {
        location: { name: 'Vanguard Robotics', address: '99 Industrial Way, Springfield, CA' },
        duration: { startTimestamp: '2024-06-02T08:00:00Z' },
      },
    },
    {
      placeVisit: {
        location: { address: '5 Ocean Blvd, Seaside, CA 90210' },
        duration: { startTimestamp: '2023-07-04T08:00:00Z' },
      },
    },
  ],
});

describe('mapsTimelineParse', () => {
  it('drops home, never emits coordinates or house numbers, clusters by era year', () => {
    const { visits, entries } = parseMapsTimeline(semantic);
    expect(visits).toHaveLength(3);
    expect(entries).toHaveLength(2);
    expect(entries[0].occurredAt).toBe('2023-07-04');
    expect(entries[0].text).toContain('Seaside, CA');
    expect(entries[1].text).toContain('anchored my 2024 era');
    expect(entries[1].text).toContain('Vanguard Robotics (2 visits)');
    expect(entries[1].source).toBe('import:google-maps-timeline');
    const all = JSON.stringify(entries);
    expect(all).not.toContain('Home');
    expect(all).not.toContain('Example Ave');
    expect(all).not.toContain('340000000');
    expect(all).not.toContain('90210');
  });

  it('handles on-device semanticSegments, skipping home and unnamed', () => {
    const raw = JSON.stringify({
      semanticSegments: [
        { startTime: '2025-01-05T08:00:00Z', visit: { topCandidate: { semanticType: 'Home', placeLocation: { latLng: '34°, -118°' } } } },
        { startTime: '2025-01-06T08:00:00Z', visit: { topCandidate: { semanticType: 'Work' } } },
        { startTime: '2025-01-07T08:00:00Z', visit: { topCandidate: { semanticType: 'Unknown' } } },
      ],
    });
    const { entries } = parseMapsTimeline(raw);
    expect(entries).toHaveLength(1);
    expect(entries[0].text).toContain('Work (1 visit)');
    expect(entries[0].text).not.toContain('34');
  });

  it('generalizes addresses and detects files', () => {
    expect(generalizeAddress('12 Example Ave, Springfield, CA 90000')).toBe('Springfield, CA');
    expect(isMapsTimelineFile('2024_JANUARY.json', semantic)).toBe(true);
    expect(isMapsTimelineFile('posts.json', '{"caption":"hi"}')).toBe(false);
  });
});
