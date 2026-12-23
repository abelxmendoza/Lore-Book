import { describe, it, expect } from 'vitest';
import { buildDomainCoverage, countUniqueEntries } from './atomIndexService';
import { aggregateDomainCoverage } from './domainMapping';
import type { NarrativeAtom } from '../biographyGeneration/types';
import { buildGaps, constrainedProgress, scoreDimensions, topicToProfile, weightedProgress } from './readinessScorer';
import { getTopicById } from './topics';
import type { AtomSliceMetrics } from './atomIndexService';

describe('loreReadiness domainMapping', () => {
  it('aggregates friendship and romance into relationships topic', () => {
    const rows = [
      { domain: 'relationships', atomCount: 2, entryCount: 2 },
      { domain: 'friendship', atomCount: 3, entryCount: 2 },
      { domain: 'romance', atomCount: 1, entryCount: 1 },
    ];
    const result = aggregateDomainCoverage(rows, 'relationships');
    expect(result.atomCount).toBe(6);
    expect(result.entryCount).toBe(5);
  });

  it('counts distinct source memories, not event-candidate provenance ids', () => {
    const atom = (partial: Partial<NarrativeAtom>): NarrativeAtom =>
      ({
        id: 'atom-1',
        type: 'event',
        timestamp: '2026-01-01T00:00:00.000Z',
        domains: ['personal'],
        emotionalWeight: 0.5,
        sensitivity: 0.3,
        significance: 0.5,
        peopleIds: [],
        tags: [],
        content: 'A synthetic memory.',
        timelineIds: [],
        sourceRefs: [],
        metadata: {},
        ...partial,
      }) as NarrativeAtom;

    const atoms = [
      atom({ id: 'atom-entry-1', timelineIds: ['entry-1'], metadata: { source: 'timeline' } }),
      atom({ id: 'atom-entry-1-dupe', timelineIds: ['entry-1'], metadata: { source: 'timeline' } }),
      // One recurring-scene candidate backed by 16 source events is one
      // memory, not sixteen.
      atom({
        id: 'event-candidate-1',
        domains: ['personal', 'creative'],
        timelineIds: Array.from({ length: 16 }, (_, i) => `source-event-${i}`),
        metadata: { source: 'event_candidate' },
      }),
    ];

    expect(countUniqueEntries(atoms)).toBe(2);
    const coverage = buildDomainCoverage(atoms);
    expect(coverage.find((row) => row.domain === 'personal')?.entryCount).toBe(2);
    expect(coverage.find((row) => row.domain === 'creative')?.entryCount).toBe(1);
  });
});

describe('loreReadiness scorer', () => {
  const baseMetrics: AtomSliceMetrics = {
    atoms: [],
    atomCount: 10,
    entryCount: 6,
    wordCount: 1200,
    atomTypeCounts: { event: 3, reflection: 2, achievement: 1 },
    timeSpanMonths: 18,
    entityIds: { characters: ['a'], locations: [] },
  };

  it('marks professional topic ready when thresholds met', () => {
    const topic = getTopicById('professional')!;
    const profile = topicToProfile(topic);
    const dimensions = scoreDimensions(baseMetrics, profile);
    const progress = weightedProgress(dimensions);
    expect(progress).toBeGreaterThanOrEqual(1);
    const gaps = buildGaps(baseMetrics, profile, 100, topic.label);
    expect(gaps.filter((g) => g.severity === 'blocker')).toHaveLength(0);
  });

  it('scores zero-data topics at 0, not a default-dimension floor', () => {
    const empty: AtomSliceMetrics = {
      atoms: [], atomCount: 0, entryCount: 0, wordCount: 0,
      atomTypeCounts: {}, timeSpanMonths: 0,
      entityIds: { characters: [], locations: [] },
    };
    for (const id of ['health', 'family']) {
      const topic = getTopicById(id)!;
      const profile = topicToProfile(topic);
      expect(constrainedProgress(scoreDimensions(empty, profile), profile)).toBe(0);
    }
  });

  it('reports atom gaps when under threshold', () => {
    const topic = getTopicById('full_life')!;
    const profile = topicToProfile(topic);
    const sparse = { ...baseMetrics, atomCount: 5, entryCount: 2, timeSpanMonths: 2 };
    const gaps = buildGaps(sparse, profile, 100, topic.label);
    expect(gaps.some((g) => g.id === 'atoms')).toBe(true);
    expect(gaps.some((g) => g.id === 'entries')).toBe(true);
  });
});
