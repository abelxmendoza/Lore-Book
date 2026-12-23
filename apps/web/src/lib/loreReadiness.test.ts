import { describe, it, expect } from 'vitest';
import {
  computeLoreReadiness,
  computeTopicReadiness,
  LORE_TOPICS,
} from './loreReadiness';
import {
  MOCK_CONTENT_STATS_SPARSE,
  MOCK_CONTENT_STATS_RICH,
} from '../mocks/loreReadiness';

describe('loreReadiness', () => {
  it('marks sparse mock as not enough for full life', () => {
    const summary = computeLoreReadiness(MOCK_CONTENT_STATS_SPARSE);
    expect(summary.canGenerateAnyBook).toBe(false);
    expect(summary.overallLevel).toBe('needs_more');
    expect(summary.readyTopicCount).toBe(0);
  });

  it('marks rich mock as ready for multiple topics', () => {
    const summary = computeLoreReadiness(MOCK_CONTENT_STATS_RICH);
    expect(summary.canGenerateAnyBook).toBe(true);
    expect(summary.readyTopicCount).toBeGreaterThan(2);
  });

  it('computes per-topic progress with atom and entry thresholds', () => {
    const professional = LORE_TOPICS.find((t) => t.id === 'professional')!;
    const topic = computeTopicReadiness(professional, MOCK_CONTENT_STATS_RICH);
    expect(topic.canGenerate).toBe(true);
    expect(topic.level).toBe('ready');
  });

  it('derives entry counts from real memories, not chat volume or provenance', () => {
    // Synthetic fresh user: 3 real memories, heavy chat volume, and a
    // domain row whose entry count exceeds its memories.
    const stats = {
      totalJournalEntries: 3,
      totalChatMessages: 72,
      totalNarrativeAtoms: 3,
      totalWordCount: 300,
      domainCoverage: [{ domain: 'personal', atomCount: 2, entryCount: 16 }],
      entityCounts: { characters: 1, locations: 0, events: 0, skills: 0 },
    };
    const fullLife = LORE_TOPICS.find((t) => t.id === 'full_life')!;
    const personal = LORE_TOPICS.find((t) => t.id === 'personal')!;
    expect(computeTopicReadiness(fullLife, stats).entryCount).toBe(3);
    expect(computeTopicReadiness(personal, stats).entryCount).toBe(2);
  });
});
