import { describe, expect, it } from 'vitest';

import {
  EVENT_PLATFORMS,
  EVENT_SYNC_SCHEDULE,
  eventPlatformForFile,
  parseEventHistory,
} from './eventHistoryParse';

// Synthetic fixtures only — no real account, order, token, or guest data.
const TODAY = '2026-12-26';

describe('EVENT_PLATFORMS', () => {
  it('prioritises Ticketmaster, Eventbrite, Meetup, then Luma/DICE/Partiful/Posh/Plots', () => {
    expect(EVENT_PLATFORMS.map((p) => p.id)).toEqual([
      'ticketmaster',
      'eventbrite',
      'meetup',
      'luma',
      'dice',
      'partiful',
      'posh',
      'plots',
    ]);
    for (const platform of EVENT_PLATFORMS) {
      expect(platform.source).toBe(`import:${platform.id}`);
      expect(platform.apiNote.length).toBeGreaterThan(20);
    }
  });

  it('has a sync schedule: daily ICS snapshot, weekly discovery, on-purchase, day-after, monthly', () => {
    expect(EVENT_SYNC_SCHEDULE.map((s) => s.cadence)).toEqual([
      'daily',
      'weekly',
      'on purchase/RSVP',
      'day after event',
      'monthly',
    ]);
    const text = EVENT_SYNC_SCHEDULE.map((s) => s.step).join(' ');
    expect(text).toMatch(/Instagram flyers and Facebook Events/);
    expect(text).toMatch(/attended-confirmed becomes a past story/);
    expect(text).toMatch(/dedupe across platforms/);
    expect(text).toMatch(/snapshot permanently/);
    expect(text).toMatch(/Secret feed URLs are credentials/);
  });
});

describe('parseEventHistory — Eventbrite', () => {
  it('reads own-orders JSON, drops order/barcode/price, sets provenance', () => {
    const json = JSON.stringify({
      orders: [
        {
          id: 'ORDER-SHOULD-NEVER-BECOME-LORE',
          event: {
            name: { text: 'Synthetic Dev Summit' },
            start: { local: '2025-09-10T09:00:00' },
            venue: { name: 'Example Convention Center', address: { city: 'Austin', region: 'TX' } },
          },
          attendees: [{ profile: { email: 'fan@example.com' }, barcodes: [{ barcode: '123456789012' }] }],
        },
        {
          event: {
            name: { text: 'Future Makers Fair' },
            start: { utc: '2027-04-01T17:00:00Z' },
          },
        },
      ],
    });
    const result = parseEventHistory(json, 'eventbrite', TODAY);
    expect(result.events.map((e) => e.name)).toEqual(['Synthetic Dev Summit', 'Future Makers Fair']);
    expect(result.pastCount).toBe(1);
    expect(result.upcomingCount).toBe(1);
    expect(result.entries[0].source).toBe('import:eventbrite');
    const text = result.entries.map((e) => e.text).join(' ');
    expect(text).not.toContain('ORDER-SHOULD');
    expect(text).not.toContain('123456789012');
    expect(text).not.toContain('example.com');
    expect(text).toContain('Example Convention Center, Austin, TX');
  });
});

describe('parseEventHistory — Meetup', () => {
  it('reads GraphQL RSVP edges with group, RSVP wording, dedupe', () => {
    const json = JSON.stringify({
      data: {
        self: {
          rsvps: {
            edges: [
              {
                node: {
                  event: {
                    title: 'Rust Study Night',
                    dateTime: '2025-11-17T18:00:00-08:00',
                    venue: { name: 'Example HQ', city: 'Torrance', state: 'CA' },
                    group: { name: 'Rust Example City' },
                  },
                },
              },
              {
                node: {
                  event: {
                    title: 'Rust Study Night',
                    dateTime: '2025-11-17T18:00:00-08:00',
                    venue: { name: 'Example HQ', city: 'Torrance', state: 'CA' },
                    group: { name: 'Rust Example City' },
                  },
                },
              },
              {
                node: {
                  event: {
                    title: 'Robotics Social',
                    dateTime: '2027-01-27T17:30:00-08:00',
                    group: { name: 'LA Example Robotics' },
                  },
                },
              },
            ],
          },
        },
      },
    });
    const result = parseEventHistory(json, 'meetup', TODAY);
    // Past RSVP is not attended-confirmed, so it is excluded from lore;
    // only the upcoming RSVP becomes a plan story.
    expect(result.events).toHaveLength(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.excludedCount).toBe(1);
    expect(result.entries[0].source).toBe('import:meetup');
    expect(result.entries[0].text).toContain("RSVP'd to Robotics Social");
    expect(result.entries[0].text).toContain('upcoming');
  });
});

describe('parseEventHistory — DICE / Partiful / Posh / Plots / Luma paste', () => {
  it('parses pasted lists per platform with its own provenance', () => {
    const cases = [
      ['dice', '2025-08-15 | Synthetic Waves — Example Club, Los Angeles, CA', 'import:dice', 'Went to'],
      ['partiful', '2025-10-31 | Rooftop Costume Party — Example Roof, Brooklyn, NY attended', 'import:partiful', 'Went to'],
      ['posh', '2026-01-09 | Warehouse Night — Example Warehouse, Chicago, IL', 'import:posh', 'Went to'],
      ['plots', '2026-02-14 | Gallery Opening — Example Gallery, Miami, FL attended', 'import:plots', 'Went to'],
      ['luma', '2026-03-05 | AI Builders Dinner — Example House, San Francisco, CA attended', 'import:luma', 'Went to'],
    ] as const;
    for (const [platform, line, source, verb] of cases) {
      const result = parseEventHistory(line, platform, TODAY);
      expect(result.events).toHaveLength(1);
      expect(result.entries[0].source).toBe(source);
      expect(result.entries[0].text).toContain(verb);
    }
  });

  it('reads Luma calendar JSON with host/calendar as the chapter', () => {
    const json = JSON.stringify([
      {
        name: 'AI Builders Dinner',
        start_at: '2026-03-05T19:00:00-08:00',
        status: 'attended',
        calendar: { name: 'Example AI Collective' },
        guest_email: 'guest@example.com',
      },
    ]);
    const result = parseEventHistory(json, 'luma', TODAY);
    expect(result.events).toHaveLength(1);
    expect(result.entries[0].text).toContain('(Example AI Collective)');
    expect(result.entries[0].text).not.toContain('example.com');
  });
});

describe('eventPlatformForFile', () => {
  it('routes filenames/content to platforms, ignores generic files', () => {
    expect(eventPlatformForFile('eventbrite-orders.json', '{}')).toBe('eventbrite');
    expect(eventPlatformForFile('meetup-rsvps.csv', '')).toBe('meetup');
    expect(eventPlatformForFile('dice-tickets.txt', '')).toBe('dice');
    expect(eventPlatformForFile('partiful-events.csv', '')).toBe('partiful');
    expect(eventPlatformForFile('posh-orders.csv', '')).toBe('posh');
    expect(eventPlatformForFile('plots-events.json', '{}')).toBe('plots');
    expect(eventPlatformForFile('luma-events.json', '{}')).toBe('luma');
    expect(eventPlatformForFile('ticketmaster.csv', '')).toBe('ticketmaster');
    expect(eventPlatformForFile('Positions.csv', 'Company Name,Title,Started On')).toBeNull();
  });
});

describe('event lifecycle model', () => {
  it('only attended-confirmed past events become stories; others excluded', () => {
    const raw = [
      '2025-06-14 | Alpha Show — Example Arena, Los Angeles, CA attended',
      '2025-06-14 | Beta Same-Day Show — Example Club, Los Angeles, CA attended',
      '2025-06-15 | Gamma Show — Example Arena skipped',
      '2025-06-16 | Delta Show — Example Arena missed',
      '2025-06-17 | Epsilon Show — Example Arena interested',
      '2025-06-18 | Zeta Show — Example Arena discovered',
      '2027-06-14 | Future Show — Example Arena planned',
      '2027-06-14 | Future Beta Show — Example Club ticketed',
    ].join('\n');
    const result = parseEventHistory(raw, 'ticketmaster', TODAY);
    // Multiple same-day events are all kept.
    expect(result.events.map((e) => e.name)).toEqual([
      'Alpha Show',
      'Beta Same-Day Show',
      'Future Beta Show',
      'Future Show',
    ]);
    expect(result.excludedCount).toBe(4);
    expect(result.excluded.map((e) => e.status)).toEqual([
      'skipped',
      'missed',
      'option',
      'discovered',
    ]);
    expect(result.entries.map((e) => e.text).join(' ')).not.toContain('Gamma Show');
    expect(result.entries[3].text).toContain('Planning to go to Future Show');
  });

  it('past RSVP without attended confirmation is excluded, attended RSVP files', () => {
    const raw = [
      '2025-11-17 | Rust Study Night — Example HQ, Torrance, CA',
      '2025-11-24 | Robotics Social — Example HQ, Torrance, CA attended',
    ].join('\n');
    const result = parseEventHistory(raw, 'meetup', TODAY);
    expect(result.events.map((e) => e.name)).toEqual(['Robotics Social']);
    expect(result.excluded).toEqual([
      { name: 'Rust Study Night', date: '2025-11-17', status: 'rsvp' },
    ]);
    expect(result.entries[0].text).toContain('Went to Robotics Social');
  });
});
