import { describe, expect, it } from 'vitest';

import { inferImportOccurredAt } from './importOccurredAtInference';

// Synthetic fixtures only — Marcus / Vanguard Robotics.
describe('inferImportOccurredAt', () => {
  it('uses the explicit happened-on suffix when present', () => {
    expect(
      inferImportOccurredAt('Marcus joined Vanguard Robotics.\n\n(This happened on 2020-03-04.)'),
    ).toBe('2020-03-04T00:00:00.000Z');
  });

  it('rejects impossible suffix dates', () => {
    expect(inferImportOccurredAt('Story.\n\n(This happened on 2021-02-31.)')).toBeUndefined();
  });

  it('re-dates email-history year-prefix stories to Jan 1 of that year', () => {
    expect(
      inferImportOccurredAt('In 2009, my email history shows purchases involving a game store.'),
    ).toBe('2009-01-01T00:00:00.000Z');
    expect(
      inferImportOccurredAt('In 2015, my email history shows work involving Vanguard Robotics.'),
    ).toBe('2015-01-01T00:00:00.000Z');
  });

  it('re-dates ChatGPT and social year-prefix stories', () => {
    expect(
      inferImportOccurredAt('In 2022, my ChatGPT conversations show health and training.'),
    ).toBe('2022-01-01T00:00:00.000Z');
    expect(inferImportOccurredAt('In 2019, my Instagram posts show travel.')).toBe(
      '2019-01-01T00:00:00.000Z',
    );
  });

  it('trusts a generic year prefix only with import provenance metadata', () => {
    const text = 'In 2011, Marcus was applying to colleges.';
    expect(inferImportOccurredAt(text)).toBeUndefined();
    expect(inferImportOccurredAt(text, { source: 'import:import_email' })).toBe(
      '2011-01-01T00:00:00.000Z',
    );
    expect(inferImportOccurredAt(text, { source: 'import:chatgpt' })).toBe(
      '2011-01-01T00:00:00.000Z',
    );
    expect(inferImportOccurredAt(text, { source: 'standalone' })).toBeUndefined();
  });

  it('never re-dates ordinary chat or implausible years', () => {
    expect(inferImportOccurredAt('In 2019, I moved to Austin.')).toBeUndefined();
    expect(inferImportOccurredAt('In 1800, my email history shows letters.')).toBeUndefined();
    expect(inferImportOccurredAt('No date here at all.')).toBeUndefined();
    expect(inferImportOccurredAt('')).toBeUndefined();
    expect(inferImportOccurredAt(null)).toBeUndefined();
  });
});
