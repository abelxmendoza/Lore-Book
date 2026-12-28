import { describe, expect, it } from 'vitest';
import { INTEGRATION_COUNT, INTEGRATION_GROUPS } from './integrationsCatalog';

describe('integrationsCatalog', () => {
  it('covers every group Abel asked to show', () => {
    expect(INTEGRATION_GROUPS.map((g) => g.id)).toEqual([
      'connected-ais', 'chat-imports', 'email', 'social', 'music',
      'career', 'life', 'events', 'rescue',
    ]);
  });

  it('every integration has a why, a how, and an honest status', () => {
    for (const group of INTEGRATION_GROUPS) {
      expect(group.why.length).toBeGreaterThan(20);
      expect(group.guardrail.length).toBeGreaterThan(20);
      for (const item of group.items) {
        expect(item.why.length).toBeGreaterThan(10);
        expect(item.how.length).toBeGreaterThan(10);
        expect(['Built', 'Built · new', 'Guided export', 'Building', 'Planned']).toContain(item.status);
        // No fake one-click claims for export-based sources.
        if (item.status === 'Guided export') expect(item.how.toLowerCase()).not.toContain('one-click');
      }
    }
  });

  it('names the headline connections', () => {
    const names = INTEGRATION_GROUPS.flatMap((g) => g.items.map((i) => i.name)).join(' | ');
    for (const needle of ['Muse', 'ChatGPT', 'Gemini', 'Muse', 'Spotify', 'LinkedIn',
      'Instagram', 'Ticketmaster', 'Luma', 'Fandango', 'Gmail', 'Mem']) {
      expect(names).toContain(needle);
    }
    expect(INTEGRATION_COUNT).toBeGreaterThanOrEqual(40);
  });
});
