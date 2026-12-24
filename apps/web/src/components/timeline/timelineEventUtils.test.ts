import { describe, expect, it } from 'vitest';
import { formatEventDateCompact, formatEventDateShort, groupEntriesByDate } from './timelineEventUtils';

describe('precision-aware event date display', () => {
  it('shows month precision as month + year, never a placeholder day', () => {
    expect(formatEventDateShort('2025-06-01T00:00:00.000Z', 'month', 0.8)).toBe('Jun 2025');
    expect(formatEventDateCompact('2025-06-01T00:00:00.000Z', 'month', 0.8)).toBe('Jun 2025');
  });

  it('shows year precision as the year only', () => {
    expect(formatEventDateShort('2025-01-01T00:00:00.000Z', 'year', 0.8)).toBe('2025');
    expect(formatEventDateCompact('2025-01-01T00:00:00.000Z', 'year', 0.8)).toBe('2025');
  });

  it('marks approximate and very-low-confidence dates as around', () => {
    expect(formatEventDateShort('2025-06-15T12:00:00.000Z', 'approximate', 0.5)).toBe(
      'around Jun 2025',
    );
    expect(formatEventDateShort('2025-06-15T12:00:00.000Z', 'day', 0.1)).toBe('around Jun 2025');
    expect(formatEventDateCompact('2025-06-15T12:00:00.000Z', 'approximate', 0.5)).toBe(
      '~Jun 2025',
    );
  });

  it('keeps the full date for day precision and legacy callers', () => {
    expect(formatEventDateShort('2025-06-15T12:00:00.000Z', 'day', 0.9)).toContain('2025');
    expect(formatEventDateShort('2025-06-15T12:00:00.000Z')).toContain('15');
    expect(formatEventDateCompact('2025-06-15T12:00:00.000Z')).toContain('15');
  });

  it('labels invalid dates as undated instead of Invalid Date', () => {
    expect(formatEventDateShort('not-a-date', 'month')).toBe('Undated');
    expect(formatEventDateCompact('not-a-date')).toBe('Undated');
  });
});

describe('calendar-date timezone stability (round 3)', () => {
  it('never shifts a UTC-midnight calendar date to the previous day', () => {
    // Pacific viewers previously saw Mar 2 / May 31 for these.
    expect(formatEventDateShort('2025-03-03T00:00:00.000Z', 'date', 0.95)).toBe('Mar 3, 2025');
    expect(formatEventDateCompact('2025-03-03T00:00:00.000Z', 'date', 0.95)).toBe('Mar 3');
    expect(formatEventDateCompact('2025-03-03T00:00:00+00:00', 'exact', 0.95)).toBe('Mar 3');
    expect(formatEventDateShort('2025-03-03T00:00:00+00:00', 'exact', 0.95)).toBe('Mar 3, 2025');
    expect(formatEventDateShort('2025-06-01', 'month', 0.9)).toBe('Jun 2025');
  });

  it('groups month-precision moments under the month, not a placeholder day', () => {
    const groups = groupEntriesByDate([
      {
        id: 'a', user_id: 'u', journal_entry_id: 'a',
        start_time: '2025-06-01T00:00:00.000Z', time_precision: 'month',
        time_confidence: 0.9, content: 'Met Rosa', timeline_memberships: [],
      } as any,
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.dateKey).toBe('2025-06');
    expect(groups[0]!.label).toBe('June 2025');
    expect(groups[0]!.weekday).toBe('');
  });
});
