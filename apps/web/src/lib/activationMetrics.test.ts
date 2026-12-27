import { describe, expect, it, vi } from 'vitest';

vi.mock('./monitoring', () => ({ analytics: { track: vi.fn() } }));

import { sanitizeActivationProps, trackActivation } from './activationMetrics';

describe('sanitizeActivationProps', () => {
  it('keeps allowlisted enums and counts', () => {
    expect(
      sanitizeActivationProps({ source: 'mem', target: 'founding', entryCount: 12.6 }),
    ).toEqual({ source: 'mem', target: 'founding', entryCount: 13 });
  });

  it('drops lore content, filenames, and unknown enums', () => {
    expect(
      sanitizeActivationProps({
        source: 'Marcus diary 2025.md',
        target: 'https://example.com/?q=secret',
        text: 'Marcus moved to a new apartment.',
        title: 'Private note',
        email: 'someone@example.com',
        entryCount: -3,
        createdCount: Number.NaN,
      }),
    ).toEqual({});
  });
});

describe('trackActivation', () => {
  it('sends only the sanitized payload to the sink', () => {
    const sink = vi.fn();
    trackActivation(
      'activation_import_completed',
      { source: 'chatgpt', createdCount: 4, mergedCount: 1 },
      sink,
    );
    expect(sink).toHaveBeenCalledWith('activation_import_completed', {
      source: 'chatgpt',
      createdCount: 4,
      mergedCount: 1,
    });
  });

  it('refuses events outside the closed funnel set', () => {
    const sink = vi.fn();
    // @ts-expect-error — deliberately off-list event name
    trackActivation('lore_text_uploaded', { source: 'mem' }, sink);
    expect(sink).not.toHaveBeenCalled();
  });
});
