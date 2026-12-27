import { describe, expect, it } from 'vitest';
import { answerWhen, curateChronology, curateChronologyBatch } from './integrationChronologyCuration';

describe('integration chronology curation', () => {
  it('never uses import date as event time', () => {
    const decision = curateChronology({ id: '1', source: 'email', importedAt: '2026-12-26T00:00:00Z', provenance: 'import:email' });
    expect(decision.status).toBe('undated');
    expect(answerWhen([decision], '1')).toContain('import date does not count');
  });

  it('weekend post becomes a confirm-only weekend range', () => {
    // Monday 2025-06-02 post about "this weekend" -> Sat 2025-05-31..Sun 2025-06-01
    const decision = curateChronology({ id: '2', source: 'social', postedAt: '2025-06-02T12:00:00Z', text: 'Great show this weekend', provenance: 'import:social' });
    expect(decision.status).toBe('needs_confirmation');
    expect(decision.range?.from.slice(0, 10)).toBe('2025-05-31');
    expect(decision.range?.to.slice(0, 10)).toBe('2025-06-01');
  });

  it('rejects impossible dates and queues contradictions confirm-only', () => {
    expect(curateChronology({ id: '3', source: 'events', occurredAt: '2021-02-31', provenance: 'import:events' }).status).toBe('rejected');
    const decisions = curateChronologyBatch([
      { id: '4', source: 'social', occurredAt: '2025-01-01', subject: 'Marcus', predicate: 'employment', value: 'unemployed', provenance: 'import:social' },
      { id: '5', source: 'email', occurredAt: '2025-06-01', subject: 'Marcus', predicate: 'employment', value: 'employed', provenance: 'import:email' },
    ]);
    expect(decisions.every((d) => d.status === 'needs_confirmation' && d.contradictions.length === 1)).toBe(true);
  });
});
