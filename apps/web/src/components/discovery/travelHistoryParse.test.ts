import { describe, expect, it } from 'vitest';
import { isTravelFile, parseTravelDate, parseTravelHistory } from './travelHistoryParse';

const now = new Date('2026-12-26T12:00:00Z');

describe('parseTravelHistory', () => {
  it('Airbnb receipt: place+dates only, codes/payment/host dropped', () => {
    const receipt = `Airbnb reservation confirmed in Austin, Texas
Check-in: Mar 4, 2024
Check-out: Mar 9, 2024
Confirmation code: HMXYZ12345
Host: Private Person
Total paid: $812.44 card ending 4111
123 Private Street, Austin, TX 78701`;
    expect(isTravelFile('receipt.txt', receipt)).toBe(true);
    const r = parseTravelHistory([{ name: 'receipt.txt', text: receipt }], now);
    expect(r.provenance).toBe('import:airbnb');
    expect(r.trips).toBe(1);
    const text = r.entries[0].text;
    expect(text).toContain('Austin');
    for (const leak of ['HMXYZ', '812', '4111', 'Private Person', 'Private Street', '78701']) {
      expect(text).not.toContain(leak);
    }
  });
  it('flight segment + future trip is planned, never attended', () => {
    const r = parseTravelHistory(
      [{ name: 'trip.txt', text: 'SFO \u2192 JFK Mar 4, 2024\nTrip to Kyoto \u2014 Apr 2, 2027 to Apr 9, 2027' }],
      now,
    );
    expect(r.trips).toBe(2);
    expect(r.planned).toBe(1);
    expect(r.entries[1].text).toContain('Planned');
    expect(r.entries[1].text).toContain('not yet taken');
  });
  it('TripIt JSON reads place/dates only; impossible dates rejected', () => {
    const raw = JSON.stringify({ trips: [
      { destination: 'Denver, Colorado', startDate: '2023-10-01', endDate: '2023-10-05', confirmation: 'SECRET1', price: 400 },
      { destination: 'Nowhere', startDate: '2023-02-30' },
    ]});
    const r = parseTravelHistory([{ name: 'tripit.json', text: raw }], now);
    expect(r.provenance).toBe('import:tripit');
    expect(r.trips).toBe(1);
    expect(r.entries[0].text).not.toContain('SECRET1');
    expect(parseTravelDate('2023-02-30')).toBeNull();
  });
  it('dedupes overlapping receipt + export', () => {
    const a = 'Trip to Kyoto \u2014 Apr 2, 2024 to Apr 9, 2024';
    const r = parseTravelHistory([{ name: 'a.txt', text: a }, { name: 'b.txt', text: a }], now);
    expect(r.trips).toBe(1);
  });
});
