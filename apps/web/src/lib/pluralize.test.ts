import { describe, expect, it } from 'vitest';
import { dayCountLabel, pluralize } from './pluralize';

describe('pluralize', () => {
  it('uses the singular noun for exactly 1', () => {
    expect(pluralize(1, 'day')).toBe('1 day');
    expect(pluralize(1, 'moment')).toBe('1 moment');
    expect(pluralize(1, 'word')).toBe('1 word');
  });

  it('uses the plural noun for 0 and counts above 1', () => {
    expect(pluralize(0, 'day')).toBe('0 days');
    expect(pluralize(2, 'day')).toBe('2 days');
    expect(pluralize(4, 'moment')).toBe('4 moments');
  });

  it('supports irregular plurals', () => {
    expect(pluralize(1, 'memory', 'memories')).toBe('1 memory');
    expect(pluralize(3, 'memory', 'memories')).toBe('3 memories');
  });

  it('dayCountLabel never renders "1 days"', () => {
    expect(dayCountLabel(1)).toBe('1 day');
    expect(dayCountLabel(0)).toBe('0 days');
    expect(dayCountLabel(7)).toBe('7 days');
  });
});
