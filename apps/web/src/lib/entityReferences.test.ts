import { describe, expect, it } from 'vitest';

import {
  referenceGroups,
  referencesSummary,
  sortReferences,
  splitByTier,
  type EntityReferencesData,
} from './entityReferences';

const base: EntityReferencesData = {
  entity: { id: 'e1', name: 'Jamie', type: 'person' },
  references: [],
  mentionCount: 0,
  firstMentionedAt: null,
  lastMentionedAt: null,
  dateRangeLabel: 'No dated references yet',
  relatedEntities: [],
  emptyState: 'No references yet.',
};

describe('entityReferences helpers', () => {
  it('summary names count and date range', () => {
    expect(referencesSummary(base)).toBe('No references yet');
    expect(
      referencesSummary({
        ...base,
        mentionCount: 3,
        dateRangeLabel: '2012-09-01 → 2024-06-01',
      }),
    ).toBe('3 references · 2012-09-01 → 2024-06-01');
  });

  it('sorts chronologically with undated last', () => {
    const sorted = sortReferences([
      { citationId: 'c', title: 'Undated', excerpt: '', occurredAt: null, dateLabel: 'Undated', provenance: 'journal', provenanceLabel: 'Journal entry' },
      { citationId: 'b', title: 'Later', excerpt: '', occurredAt: '2024-06-01', dateLabel: '2024-06-01', provenance: 'import:chatgpt', provenanceLabel: 'ChatGPT import' },
      { citationId: 'a', title: 'Earlier', excerpt: '', occurredAt: '2012-09-01', dateLabel: '2012-09-01', provenance: 'journal', provenanceLabel: 'Journal entry' },
    ]);
    expect(sorted.map((r) => r.citationId)).toEqual(['a', 'b', 'c']);
  });

  it('groups by occurred month with undated last; splitByTier collapses mentions', () => {
    const item = (citationId: string, occurredAt: string | null, tier: 'about' | 'mentioned') => ({
      citationId, title: citationId, excerpt: '', occurredAt,
      dateLabel: occurredAt ?? 'Undated', provenance: 'chat', provenanceLabel: 'Chat', tier,
    });
    const data: EntityReferencesData = {
      ...base,
      mentionCount: 3,
      references: [item('u', null, 'about'), item('b', '2026-12-01', 'mentioned'), item('a', '2026-11-16', 'about')],
    };
    expect(referenceGroups(data).map((g) => g.key)).toEqual(['2026-11', '2026-12', 'undated']);
    const { about, mentioned } = splitByTier(data.references);
    expect(about.map((r) => r.citationId)).toEqual(['u', 'a']);
    expect(mentioned.map((r) => r.citationId)).toEqual(['b']);
  });
});
