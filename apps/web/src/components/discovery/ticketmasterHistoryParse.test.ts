import { describe, expect, it } from 'vitest';

import {
  isTicketmasterFile,
  parseTicketmasterHistory,
  scrubTicketFragment,
} from './ticketmasterHistoryParse';

// Synthetic fixtures only — no real account, order, or barcode data.
const TODAY = '2026-12-26';

describe('parseTicketmasterHistory (pasted lines)', () => {
  it('parses past + upcoming, dedupes, sorts chronologically', () => {
    const raw = [
      'Past Events',
      '2025-06-14 | Synthetic Waves — Example Arena, Los Angeles, CA',
      'June 14, 2025 Synthetic Waves at Example Arena, Los Angeles, CA',
      '2024-11-02 | Paper Moons — The Fictional Palladium, Hollywood, CA',
      'Upcoming Events',
      '2027-03-20 | Future Static — Sample Stadium, Inglewood, CA',
    ].join('\n');
    const result = parseTicketmasterHistory(raw, TODAY);
    expect(result.events.map((e) => e.name)).toEqual([
      'Paper Moons',
      'Synthetic Waves',
      'Future Static',
    ]);
    expect(result.pastCount).toBe(2);
    expect(result.upcomingCount).toBe(1);
    expect(result.duplicateCount).toBe(1);
    expect(result.entries[0].source).toBe('import:ticketmaster');
    expect(result.entries[0].occurredAt).toBe('2024-11-02');
    expect(result.entries[0].text).toContain('Went to Paper Moons');
    expect(result.entries[2].text).toContain('Has tickets to Future Static');
  });

  it('scrubs order numbers, barcodes, prices, seats, and emails', () => {
    const raw =
      '2025-06-14 | Synthetic Waves Order #ABC1234567 — Example Arena, Los Angeles, CA Section 112 Row 4 Seat 9 $189.50 barcode 998877665544 fan@example.com';
    const result = parseTicketmasterHistory(raw, TODAY);
    const text = result.entries.map((e) => e.text).join(' ');
    expect(text).not.toContain('ABC1234567');
    expect(text).not.toContain('998877665544');
    expect(text).not.toContain('189.50');
    expect(text).not.toContain('example.com');
    expect(text).not.toMatch(/section|row|seat/i);
    expect(result.events[0].name).toBe('Synthetic Waves');
  });

  it('rejects impossible dates and dateless lines instead of guessing', () => {
    const raw = [
      '2025-02-30 | Impossible Show — Example Arena',
      'Synthetic Waves sometime last summer',
      '2025-06-14',
    ].join('\n');
    const result = parseTicketmasterHistory(raw, TODAY);
    expect(result.events).toHaveLength(0);
    expect(result.rejected.length).toBeGreaterThanOrEqual(2);
  });
});

describe('parseTicketmasterHistory (csv / json)', () => {
  it('reads a ticket CSV and never reads order/barcode/price columns', () => {
    const csv = [
      'Event,Event Date,Venue,City,State,Order Number,Barcode,Price',
      '"Synthetic Waves, Live",2025-06-14,Example Arena,Los Angeles,CA,XYZ987654,123456789012,$120.00',
      'Future Static,03/20/2027,Sample Stadium,Inglewood,CA,XYZ987655,123456789013,$95.00',
    ].join('\n');
    const result = parseTicketmasterHistory(csv, TODAY);
    expect(result.events).toHaveLength(2);
    expect(result.events[0].name).toBe('Synthetic Waves, Live');
    expect(result.events[1].date).toBe('2027-03-20');
    const text = result.entries.map((e) => e.text).join(' ');
    expect(text).not.toContain('XYZ987654');
    expect(text).not.toContain('123456789012');
    expect(text).not.toContain('120');
  });

  it('reads JSON event lists incl. Discovery-API shape, dropping order fields', () => {
    const json = JSON.stringify({
      events: [
        {
          name: 'Paper Moons',
          dates: { start: { localDate: '2024-11-02' } },
          _embedded: {
            venues: [
              {
                name: 'The Fictional Palladium',
                city: { name: 'Hollywood' },
                state: { stateCode: 'CA' },
              },
            ],
          },
          orderId: 'SHOULD-NEVER-BECOME-LORE',
        },
        { eventName: 'Future Static', eventDate: '2027-03-20', venueName: 'Sample Stadium' },
      ],
    });
    const result = parseTicketmasterHistory(json, TODAY);
    expect(result.events).toHaveLength(2);
    expect(result.events[0].venue).toBe('The Fictional Palladium');
    expect(result.entries.map((e) => e.text).join(' ')).not.toContain('SHOULD-NEVER');
  });
});

describe('isTicketmasterFile / scrubTicketFragment', () => {
  it('sniffs filenames and ticket-list CSV headers, ignores generic files', () => {
    expect(isTicketmasterFile('ticketmaster-events.csv', '')).toBe(true);
    expect(isTicketmasterFile('live-nation.json', '{}')).toBe(true);
    expect(
      isTicketmasterFile('export.csv', 'Event,Event Date,Venue,Order Number\nX,2025-01-01,Y,Z'),
    ).toBe(true);
    expect(isTicketmasterFile('Positions.csv', 'Company Name,Title,Started On')).toBe(false);
    expect(isTicketmasterFile('notes.txt', 'dear diary')).toBe(false);
  });

  it('scrubs fragments without eating the event name', () => {
    expect(scrubTicketFragment('Synthetic Waves Order #ABC1234567')).toBe('Synthetic Waves');
  });
});
