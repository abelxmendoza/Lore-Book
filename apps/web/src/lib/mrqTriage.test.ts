import { describe, expect, it } from 'vitest';
import type { MemoryProposal } from '../hooks/useMemoryReviewQueue';
import { compareMrqProposals, isBulkSafeProposal, mrqLaneCounts, mrqLaneFor } from './mrqTriage';

const p = (o: Partial<MemoryProposal> = {}): MemoryProposal => ({
  id: 'p1', user_id: 'u', entity_id: 'e', claim_text: 'x', confidence: 0.9,
  affected_claim_ids: [], risk_level: 'LOW', status: 'PENDING',
  created_at: '2026-01-01T00:00:00.000Z', metadata: {}, ...o,
});

describe('mrqTriage', () => {
  it('career lane from kind/domain/predicate', () => {
    expect(mrqLaneFor(p({ metadata: { proposal_kind: 'occupation' } }))).toBe('career');
    expect(mrqLaneFor(p({ metadata: { belief_cognition: { domain: 'CAREER' } } }))).toBe('career');
    expect(mrqLaneFor(p({ metadata: { belief_cognition: { predicate: 'works_at' } } }))).toBe('career');
  });
  it('career beats high-impact; high risk/affected next; people; other', () => {
    expect(mrqLaneFor(p({ risk_level: 'HIGH', metadata: { proposal_kind: 'occupation' } }))).toBe('career');
    expect(mrqLaneFor(p({ risk_level: 'HIGH' }))).toBe('high-impact');
    expect(mrqLaneFor(p({ affected_claim_ids: ['a'] }))).toBe('high-impact');
    expect(mrqLaneFor(p({ metadata: { proposal_kind: 'family' } }))).toBe('people');
    expect(mrqLaneFor(p())).toBe('other');
  });
  it('sorts career first regardless of input order', () => {
    const sorted = [p({ id: 'other' }), p({ id: 'career', metadata: { proposal_kind: 'job' } })].sort(compareMrqProposals);
    expect(sorted[0].id).toBe('career');
    expect(mrqLaneCounts(sorted)).toEqual({ career: 1, 'high-impact': 0, people: 0, other: 1 });
  });
  it('bulk-safe only low, normal, no affected beliefs', () => {
    expect(isBulkSafeProposal(p())).toBe(true);
    expect(isBulkSafeProposal(p({ risk_level: 'MEDIUM' }))).toBe(false);
    expect(isBulkSafeProposal(p({ affected_claim_ids: ['a'] }))).toBe(false);
    expect(isBulkSafeProposal(p({ metadata: { sensitivity: 'PRIVATE' } }))).toBe(false);
  });
});
