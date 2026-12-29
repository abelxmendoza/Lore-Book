import { describe, it, expect } from 'vitest';
import {
  applyRelatedEntityFloor,
  filterCoMentionRoster,
  isRecordedRelationshipLabel,
  passesRelatedEntityFloor,
} from './relatedEntityFloor';

describe('related-entity floor', () => {
  it('hides shared=0 with no recorded label (unknown / related_to / co-mentioned)', () => {
    for (const relation of ['unknown', 'related_to', 'related', 'co-mentioned', '', undefined]) {
      expect(
        passesRelatedEntityFloor({ id: 'x', name: 'Luis Canul', relation, sharedReferenceCount: 0 }),
        String(relation),
      ).toBe(false);
    }
  });

  it('keeps shared=0 when a real relationship label is recorded', () => {
    expect(
      passesRelatedEntityFloor({ id: 'x', name: 'Luis Canul', relation: 'coworker', sharedReferenceCount: 0 }),
    ).toBe(true);
    expect(isRecordedRelationshipLabel('cousin')).toBe(true);
    expect(isRecordedRelationshipLabel('unknown')).toBe(false);
  });

  it('keeps co-mentioned entities with shared references', () => {
    expect(
      passesRelatedEntityFloor({ id: 'x', name: 'Omid Amini', relation: 'co-mentioned', sharedReferenceCount: 2 }),
    ).toBe(true);
  });

  it('excludes junk roster entries even with shared references', () => {
    const related = applyRelatedEntityFloor([
      { id: '1', name: 'Assembly Integration', relation: 'co-mentioned', sharedReferenceCount: 8 },
      { id: '2', name: 'Technician Ego', relation: 'co-mentioned', sharedReferenceCount: 3 },
      { id: '3', name: 'Longest Distance', relation: 'unknown', sharedReferenceCount: 0 },
      { id: '4', name: 'Me', relation: 'co-mentioned', sharedReferenceCount: 5 },
      { id: '5', name: 'Luis Canul', relation: 'co-mentioned', sharedReferenceCount: 3 },
      { id: '6', name: 'Omid Amini', relation: 'unknown', sharedReferenceCount: 0 },
      { id: '7', name: 'Sean Cardenas', relation: 'manager', sharedReferenceCount: 0 },
    ]);
    expect(related.map((r) => r.name)).toEqual(['Luis Canul', 'Sean Cardenas']);
  });

  it('filters junk/archived/self out of the co-mention roster', () => {
    const roster = filterCoMentionRoster(
      [
        { id: 'self', name: 'AnySignal', type: 'organization' },
        { id: '1', name: 'Assembly Integration', type: 'person' },
        { id: '2', name: 'Me', type: 'person' },
        { id: '3', name: 'Luis Canul', type: 'person' },
        { id: '4', name: 'Old Card', type: 'person', archived: true },
      ],
      'self',
    );
    expect(roster.map((r) => r.name)).toEqual(['Luis Canul']);
  });
});
