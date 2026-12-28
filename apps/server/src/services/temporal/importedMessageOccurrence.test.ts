import { describe, expect, it } from 'vitest';

import { importedMessageOccurrence } from './importedMessageOccurrence';

const now = new Date('2026-12-28T00:00:00Z');

describe('importedMessageOccurrence', () => {
  it.each([
    ['We hiked. It rained. (This happened on 2024-05-17.)', '2024-05-17', 'day'],
    ['Job at Acme, 2017-03 to 2017-05. (This happened on 2017-03-01.)', '2017-03-01', 'month'],
    ['Signed the lease on March 1, 2017. (This happened on 2017-03-01.)', '2017-03-01', 'day'],
    ['Signed the lease on 1 March 2017. (This happened on 2017-03-01.)', '2017-03-01', 'day'],
    ['Tracks added 2021-07-01. (This happened on 2021-07-01.)', '2021-07-01', 'day'],
    ['In 2023, my email history shows travel. (This happened on 2023-01-01.)', '2023-01-01', 'year'],
    ['Installer at Acme, 2022-01 to 2022-05. (This happened on 2022-01-01.)', '2022-01-01', 'month'],
  ])('reads %s', (content, date, precision) => {
    expect(importedMessageOccurrence(content, now)).toEqual({
      occurredAt: `${date}T00:00:00.000Z`,
      precision,
    });
  });

  it.each([
    ['no stated date', 'We hiked yesterday.'],
    ['two different dates', 'A. (This happened on 2024-05-17.) B. (This happened on 2023-02-03.)'],
    ['a future date', 'Launch. (This happened on 2031-05-17.)'],
    ['an invalid date', 'Odd. (This happened on 2024-13-45.)'],
    ['nothing', null],
  ])('returns null for %s', (_label, content) => {
    expect(importedMessageOccurrence(content, now)).toBeNull();
  });
});
