import { describe, it, expect, vi, beforeEach } from 'vitest';

const { tableResults } = vi.hoisted(() => ({
  tableResults: new Map<string, { count?: number; data?: unknown[] }>(),
}));

vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const result = tableResults.get(table) ?? { count: 0, data: [] };
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.neq = () => chain;
      chain.then = (
        resolve: (value: unknown) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject);
      return chain;
    },
  },
}));

import {
  auditDomainCoverage,
  saturationCoverageScore,
} from '../../src/services/trust/knowledgeCoverageService';

describe('saturationCoverageScore — no floors', () => {
  it('scores zero entities as zero, even with orphan evidence', () => {
    expect(saturationCoverageScore(0)).toBe(0);
    expect(saturationCoverageScore(0, 0)).toBe(0);
    expect(saturationCoverageScore(0, 25)).toBe(0);
  });

  it('gives a fresh user a small score for a single entity (was 35–60)', () => {
    expect(saturationCoverageScore(1, 0)).toBe(5);
    expect(saturationCoverageScore(1, 1)).toBe(8);
    expect(saturationCoverageScore(1)).toBe(8);
    expect(saturationCoverageScore(2, 2)).toBeLessThan(15);
  });

  it('saturates as entity/(entity+9) scaled by the evidence factor', () => {
    // 9 entities: entityFactor 0.5; avg 1 evidence → factor 0.75.
    expect(saturationCoverageScore(9, 9)).toBe(38);
    // avg 3 evidence → factor 0.875.
    expect(saturationCoverageScore(9, 27)).toBe(44);
    // 91 entities: entityFactor 0.91.
    expect(saturationCoverageScore(91, 91)).toBe(68);
    expect(saturationCoverageScore(91, 819)).toBe(86);
  });

  it('is monotonic in entities and evidence and bounded at 100', () => {
    let previous = -1;
    for (const entities of [0, 1, 2, 5, 9, 20, 50, 91, 200, 1000]) {
      const score = saturationCoverageScore(entities, entities);
      expect(score).toBeGreaterThan(previous);
      previous = score;
    }
    previous = -1;
    for (const evidence of [0, 1, 3, 9, 27, 90]) {
      const score = saturationCoverageScore(9, evidence);
      expect(score).toBeGreaterThan(previous);
      previous = score;
    }
    expect(saturationCoverageScore(100_000, 1_000_000)).toBeLessThanOrEqual(100);
  });

  it('sanitizes invalid inputs', () => {
    expect(saturationCoverageScore(-3, 5)).toBe(0);
    expect(saturationCoverageScore(Number.NaN, 5)).toBe(0);
    expect(saturationCoverageScore(9, Number.NaN)).toBe(saturationCoverageScore(9));
    expect(saturationCoverageScore(9, -5)).toBe(saturationCoverageScore(9, 0));
  });
});

describe('auditDomainCoverage — saturation wiring', () => {
  beforeEach(() => {
    tableResults.clear();
  });

  it('one goal no longer reads as 60% coverage', async () => {
    tableResults.set('goals', { count: 1 });
    const metrics = await auditDomainCoverage('user-1', 'goals');
    expect(metrics.entity_count).toBe(1);
    expect(metrics.coverage_score).toBe(8);
  });

  it('empty domains score zero across the board', async () => {
    const metrics = await auditDomainCoverage('user-1', 'communities');
    expect(metrics.entity_count).toBe(0);
    expect(metrics.coverage_score).toBe(0);
  });

  it('households stay bounded (old formula exceeded 100 past five)', async () => {
    tableResults.set('organizations', {
      data: Array.from({ length: 9 }, (_, i) => ({
        id: `org-${i}`,
        name: `Household ${i}`,
        metadata: { inference_source: 'household_residence' },
      })),
    });
    const metrics = await auditDomainCoverage('user-1', 'households');
    expect(metrics.entity_count).toBe(9);
    expect(metrics.coverage_score).toBe(38);
    expect(metrics.coverage_score).toBeLessThanOrEqual(100);
  });
});
