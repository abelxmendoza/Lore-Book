import { describe, expect, it } from 'vitest';

import { assessTruthBatch, confidenceForProvenance } from './truthGate';

describe('truthGate', () => {
  it('auto-accepts high-confidence exported lore with no contradictions', () => {
    const [a] = assessTruthBatch([
      { text: 'In 2024, my email history shows work involving Vanguard Robotics.', source: 'import:email' },
    ]);
    expect(a.decision).toBe('auto_accept');
    expect(a.confidence).toBeGreaterThanOrEqual(0.85);
    expect(a.flags).toEqual([]);
  });

  it('batches contradictions for later review and preserves both sides', () => {
    const results = assessTruthBatch([
      { text: 'Marcus lives in Seattle.', source: 'import:chatgpt' },
      { text: 'Marcus lives in Austin.', source: 'import:email' },
    ]);
    expect(results.map((r) => r.decision)).toEqual(['review_later', 'review_later']);
    expect(results[0].flags[0]).toContain('contradicts_batch_entry:1:lives_in');
    expect(results[1].flags[0]).toContain('contradicts_batch_entry:0:lives_in');
  });

  it('flags negation of a sibling fact', () => {
    const results = assessTruthBatch([
      { text: 'Jamie works at MemoVault.', source: 'import:social' },
      { text: 'Jamie never worked at MemoVault.', source: 'import:email' },
    ]);
    expect(results[1].decision).toBe('review_later');
    expect(results[1].flags).toContain('negates_batch_entry:0');
  });

  it('low-confidence agent inference reviews later; user correction is certain', () => {
    expect(confidenceForProvenance('agent_inferred')).toBeLessThan(0.85);
    expect(confidenceForProvenance('user_correction')).toBe(1);
    const [a] = assessTruthBatch([{ text: 'Probably likes jazz.', source: 'agent_inferred' }]);
    expect(a.decision).toBe('review_later');
    expect(a.flags).toContain('low_confidence_provenance');
  });
});
