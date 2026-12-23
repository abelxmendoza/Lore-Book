import { describe, expect, it } from 'vitest';
import { formatEventDateCompact, formatEventDateShort } from './timelineEventUtils';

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
