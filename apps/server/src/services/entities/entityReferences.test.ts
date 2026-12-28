import { describe, expect, it } from 'vitest';

import {
  buildEntityReferences,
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

  it('archived entities are hidden from connected AIs, visible to owner', () => {
    expect(referencesVisibleToConnectedAi({ ...entity, archived: true })).toBe(false);
    expect(referencesVisibleToConnectedAi(entity)).toBe(true);
  });
});
