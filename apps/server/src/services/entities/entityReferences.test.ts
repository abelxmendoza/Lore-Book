import { describe, expect, it } from 'vitest';

import {
  buildEntityReferences,
  matchesNameBoundary,
  provenanceLabel,
  referencesVisibleToConnectedAi,
} from './entityReferences';

const entity = { id: 'e1', name: 'Jamie', type: 'person', aliases: ['J'] };

describe('buildEntityReferences', () => {
  it('orders by occurred date, never import day, undated last', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [
        {
          id: 'b',
          content: 'Jamie moved to Austin',
          date: '2024-06-01',
          source: 'import:chatgpt',
          created_at: '2026-12-27T00:00:00Z',
        },
        {
          id: 'a',
          content: 'Met Jamie at school',
          date: '2012-09-01',
          source: 'journal',
          created_at: '2026-12-27T00:00:00Z',
        },
        { id: 'c', content: 'Jamie, undated note', date: null, created_at: '2026-12-27T00:00:00Z' },
      ],
    });
    expect(result.references.map((r) => r.citationId)).toEqual(['a', 'b', 'c']);
    expect(result.references[2].dateLabel).toBe('Undated');
    expect(result.firstMentionedAt).toBe('2012-09-01');
    expect(result.lastMentionedAt).toBe('2024-06-01');
    expect(result.dateRangeLabel).toBe('2012-09-01 → 2024-06-01');
    expect(result.mentionCount).toBe(3);
  });

  it('preserves provenance verbatim with a human label and citation id', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [
        { id: 'x1', content: 'Jamie emailed', date: '2020-01-15', metadata: { provenance: 'import:email' } },
        { id: 'x2', content: 'Jamie in a doc', date: '2021-01-15', source: 'document_upload' },
      ],
    });
    expect(result.references[0].provenance).toBe('import:email');
    expect(result.references[0].provenanceLabel).toBe('Email import');
    expect(result.references[0].citationId).toBe('x1');
    expect(result.references[1].provenanceLabel).toBe('Uploaded document');
    expect(provenanceLabel('import:social:instagram')).toBe('Instagram import');
  });

  it('dedupes journal rows and shared refs by citation id', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [{ id: 'same', content: 'Jamie', date: '2019-01-01' }],
      sharedRefs: [
        { entry_id: 'same', date: '2019-01-01', summary: 'Jamie' },
        { entry_id: 'event:9', summary: 'Jamie at the show', occurrenceStatus: 'unresolved' },
      ],
    });
    expect(result.mentionCount).toBe(2);
    expect(result.references[1].occurredAt).toBeNull();
  });

  it('related entities: recorded label kept, co-mention never invented', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [
        { id: 'r1', content: 'Jamie and Marcus at Vanguard Robotics', date: '2023-05-01' },
      ],
      relationships: [{ id: 'e2', name: 'Marcus', relation: 'coworker' }],
      roster: [
        { id: 'e2', name: 'Marcus' },
        { id: 'e3', name: 'Vanguard Robotics', type: 'organization' },
        { id: 'e4', name: 'Nobody Mentioned' },
      ],
    });
    const marcus = result.relatedEntities.find((r) => r.id === 'e2');
    const org = result.relatedEntities.find((r) => r.id === 'e3');
    expect(marcus?.relation).toBe('coworker');
    expect(marcus?.sharedReferenceCount).toBe(1);
    expect(org?.relation).toBe('co-mentioned');
    expect(result.relatedEntities.find((r) => r.id === 'e4')).toBeUndefined();
  });

  it('empty state is honest and explains how references are created', () => {
    const result = buildEntityReferences({ entity, journalRows: [] });
    expect(result.mentionCount).toBe(0);
    expect(result.emptyState).toContain('No references yet');
    expect(result.emptyState).toContain('journal entry');
    expect(result.dateRangeLabel).toBe('No dated references yet');
  });

  it('resolved occurrence clock wins: unresolved import row stays undated, canonical date beats journal date', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [
        {
          id: 'imp',
          content: 'Jamie mentioned in chat',
          date: '2026-12-27',
          source: 'import:chatgpt',
          created_at: '2026-12-27T00:00:00Z',
          resolvedOccurredAt: null,
          occurrenceStatus: 'unresolved',
        },
        {
          id: 'canon',
          content: 'Jamie at the show',
          date: '2026-12-27',
          source: 'import:chatgpt',
          resolvedOccurredAt: '2019-05-04',
          occurrenceStatus: 'confirmed',
        },
      ],
      sharedRefs: [
        { entry_id: 'canon', summary: 'Jamie at the show', occurredAt: '2019-05-04', occurrenceStatus: 'confirmed' },
      ],
    });
    expect(result.references[0].citationId).toBe('canon');
    expect(result.references[0].occurredAt).toBe('2019-05-04');
    expect(result.references[1].citationId).toBe('imp');
    expect(result.references[1].occurredAt).toBeNull();
    expect(result.references[1].dateLabel).toBe('Undated');
    expect(result.lastMentionedAt).toBe('2019-05-04');
  });

  it('shared ref unresolved clock clears a recording-day journal date', () => {
    const result = buildEntityReferences({
      entity,
      journalRows: [{ id: 's1', content: 'Jamie', date: '2026-12-27', source: 'chat' }],
      sharedRefs: [{ entry_id: 's1', summary: 'Jamie', occurrenceStatus: 'unresolved' }],
    });
    expect(result.references[0].occurredAt).toBeNull();
    expect(result.dateRangeLabel).toBe('No dated references yet');
  });

  it('boundary matching: Ann does not match Joanne or Annabelle', () => {
    expect(matchesNameBoundary('Joanne and Annabelle went', 'Ann')).toBe(false);
    expect(matchesNameBoundary('Ann, Joanne and Annabelle went', 'Ann')).toBe(true);
    expect(matchesNameBoundary("Ann's book", 'Ann')).toBe(true);
    const result = buildEntityReferences({
      entity: { id: 'ann', name: 'Ann', type: 'person' },
      journalRows: [{ id: 'r1', content: 'Ann met Joanne and Annabelle', date: '2023-01-01' }],
      roster: [
        { id: 'joanne', name: 'Joanne' },
        { id: 'annabelle', name: 'Annabelle' },
        { id: 'anna', name: 'Anna' },
      ],
    });
    expect(result.relatedEntities.map((r) => r.id).sort()).toEqual(['annabelle', 'joanne']);
  });

  it('full counts and date range before response limit (>100 references)', () => {
    const journalRows = Array.from({ length: 150 }, (_, i) => ({
      id: `row-${i}`,
      content: `Jamie story ${i}`,
      date: `${2000 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-15`,
    }));
    const result = buildEntityReferences({ entity, journalRows, limit: 10 });
    expect(result.references).toHaveLength(10);
    expect(result.mentionCount).toBe(150);
    expect(result.firstMentionedAt).toBe('2000-01-15');
    expect(result.lastMentionedAt).toBe('2012-06-15');
    expect(result.dateRangeLabel).toBe('2000-01-15 → 2012-06-15');
  });

  it('chronology: duplicates collapse, mentioned tier cannot extend employer range, groups by month', () => {
    const result = buildEntityReferences({
      entity: { id: 'org1', name: 'Vanguard Robotics', type: 'organization' },
      journalRows: [
        { id: 'old', content: 'Career chronology, no employer named', date: '2014-01-01', source: 'chat' },
        { id: 'prior', content: 'Longest role before Vanguard Robotics', date: '2025-01-01', source: 'chat' },
        { id: 's1', content: 'Started at Vanguard Robotics', date: '2026-11-16', source: 'chat' },
        { id: 's2', content: 'Started at Vanguard Robotics', date: '2026-11-16', source: 'chat' },
        { id: 'housing', content: 'Studio near Vanguard Robotics', date: '2026-12-01', source: 'chat' },
        { id: 'work', content: 'Vanguard Robotics calibration testing', date: '2026-12-16', source: 'chat' },
      ],
    });
    expect(result.rawMentionCount).toBe(6);
    expect(result.mentionCount).toBe(5);
    expect(result.dateRangeLabel).toBe('2026-11-16 → 2026-12-16');
    expect(result.references.find((r) => r.citationId === 'prior')?.tier).toBe('mentioned');
    expect(result.references.find((r) => r.citationId === 'old')?.tier).toBe('linked-only');
    expect(result.groups.map((g) => g.key)).toEqual(['2014-01', '2025-01', '2026-11', '2026-12']);
    expect(result.chronologyFlags.some((f) => f.kind === 'mentioned-before-about-range')).toBe(true);
  });

  it('archived entities are hidden from connected AIs, visible to owner', () => {
    expect(referencesVisibleToConnectedAi({ ...entity, archived: true })).toBe(false);
    expect(referencesVisibleToConnectedAi(entity)).toBe(true);
  });
});
