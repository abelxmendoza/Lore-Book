import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkCompileGate, evaluationToQuestPrompts } from './compileGate';
import type { LoreReadinessEvaluation, LoreReadinessSummary } from './types';
import { LORE_TOPICS } from './topics';

const evaluateMock = vi.fn();

vi.mock('./loreReadinessService', () => ({
  loreReadinessService: {
    evaluate: (...args: unknown[]) => evaluateMock(...args),
  },
}));

function mockEval(partial: Partial<LoreReadinessEvaluation>): LoreReadinessEvaluation {
  return {
    label: 'Test',
    spec: {
      scope: 'domain',
      domain: 'professional',
      tone: 'neutral',
      depth: 'detailed',
      audience: 'self',
      includeIntrospection: true,
    },
    level: 'building',
    progress: 0.3,
    canGenerate: false,
    atomCount: 3,
    entryCount: 2,
    wordCount: 100,
    atomsNeeded: 5,
    entriesNeeded: 3,
    estimatedPages: 1,
    gaps: [],
    suggestions: ['Share more stories.'],
    dimensionScores: { volume: 0.3, diversity: 0.5, anchoring: 0.5, temporal: 0.5, evidence: 0.5 },
    ...partial,
  };
}

beforeEach(() => {
  evaluateMock.mockReset();
});

function mockSummary(topics: LoreReadinessSummary['topics']): LoreReadinessSummary {
  return {
    stats: {
      totalJournalEntries: 0,
      totalChatMessages: 0,
      totalNarrativeAtoms: 10,
      totalWordCount: 0,
      domainCoverage: [],
      entityCounts: { characters: 0, locations: 0, events: 0, skills: 0 },
    },
    overallProgress: 0.5,
    overallLevel: 'building',
    canGenerateAnyBook: false,
    topics,
    readyTopicCount: 0,
    buildingTopicCount: topics.length,
    knowledgeScore: 50,
  };
}

describe('compileGate quests', () => {
  it('turns blocker gaps into chat quest prompts', () => {
    const professional = LORE_TOPICS.find((t) => t.id === 'professional')!;
    const quests = evaluationToQuestPrompts(
      mockSummary([
        {
          topic: professional,
          level: 'building',
          progress: 0.6,
          atomCount: 5,
          entryCount: 3,
          atomsNeeded: 3,
          entriesNeeded: 2,
          canGenerate: false,
          gaps: [
            {
              id: 'atoms',
              label: 'Narrative atoms',
              severity: 'blocker',
              current: 5,
              required: 8,
              suggestion: 'Share 3 more stories about career & work.',
            },
          ],
          dimensionScores: { volume: 0.6, diversity: 1, anchoring: 1, temporal: 1, evidence: 1 },
        },
      ])
    );

    expect(quests).toHaveLength(1);
    expect(quests[0].topicId).toBe('professional');
    expect(quests[0].prompt).toContain('career');
    // Chips present memory counts, so the payload carries them.
    expect(quests[0].memoryCount).toBe(3);
    expect(quests[0].memoriesNeeded).toBe(2);
  });

  it('derives chip counts from real memories, not inflated stored entry counts', () => {
    // Synthetic fresh user: 3 real memories total, but stored topic entry
    // counts claim 21 / 16 / 4 (chat-volume and provenance inflation).
    const topic = (id: string, entryCount: number, atomCount: number, progress: number) => ({
      topic: LORE_TOPICS.find((t) => t.id === id)!,
      level: 'building' as const,
      progress,
      atomCount,
      entryCount,
      atomsNeeded: 5,
      entriesNeeded: 0,
      canGenerate: false,
      gaps: [
        {
          id: 'atoms',
          label: 'Narrative atoms',
          severity: 'blocker' as const,
          current: atomCount,
          required: 20,
          suggestion: 'Share another story about this part of your life.',
        },
      ],
      dimensionScores: { volume: progress, diversity: 1, anchoring: 1, temporal: 1, evidence: 1 },
    });
    const summary = mockSummary([
      topic('full_life', 21, 3, 0.6),
      topic('personal', 16, 2, 0.5),
      topic('creative', 4, 1, 0.4),
    ]);
    summary.stats.totalNarrativeAtoms = 3;
    summary.stats.totalJournalEntries = 3;
    summary.stats.totalChatMessages = 72;

    const quests = evaluationToQuestPrompts(summary);

    expect(quests.map((q) => [q.topicId, q.memoryCount])).toEqual([
      ['full_life', 3],
      ['personal', 2],
      ['creative', 1],
    ]);
    // Needed is re-derived from the real count, not the stored 0.
    expect(quests[0].memoriesNeeded).toBe(7);
    expect(quests[1].memoriesNeeded).toBe(2);
    expect(quests[2].memoriesNeeded).toBe(2);
  });
});

describe('checkCompileGate form tiers', () => {
  it('allows vignette when atom floor is met even if topic is not fully ready', async () => {
    evaluateMock.mockResolvedValue(
      mockEval({ atomCount: 2, progress: 0.2, canGenerate: false }),
    );
    const gate = await checkCompileGate('user-1', { form: 'vignette', topicId: 'professional' });
    expect(gate.allowed).toBe(true);
    expect(gate.mode).toBe('soft_blocked');
  });

  it('blocks full book when below readiness and atom floor', async () => {
    evaluateMock.mockResolvedValue(
      mockEval({ atomCount: 3, progress: 0.2, canGenerate: false }),
    );
    const gate = await checkCompileGate('user-1', { form: 'book', topicId: 'professional' });
    expect(gate.allowed).toBe(false);
    expect(gate.mode).toBe('hard_blocked');
  });

  it('allows chapter at 3 atoms', async () => {
    evaluateMock.mockResolvedValue(
      mockEval({ atomCount: 3, progress: 0.25, canGenerate: false }),
    );
    const gate = await checkCompileGate('user-1', { form: 'chapter', topicId: 'creative' });
    expect(gate.allowed).toBe(true);
  });
});


describe('compileGate quests — gap count repair', () => {
  it('derives the prompt shortfall from current counts, not a stale stored suggestion', () => {
    const family = LORE_TOPICS.find((t) => t.id === 'family')!;
    const quests = evaluationToQuestPrompts(
      mockSummary([
        {
          topic: family,
          level: 'building',
          progress: 0.6,
          atomCount: 4,
          entryCount: 3,
          atomsNeeded: 2,
          entriesNeeded: 1,
          canGenerate: false,
          gaps: [
            {
              id: 'atoms',
              label: 'Narrative atoms',
              severity: 'blocker',
              current: 0,
              required: 6,
              suggestion: 'Share 12 more stories about family.',
            },
          ],
          dimensionScores: { volume: 0.6, diversity: 1, anchoring: 1, temporal: 1, evidence: 1 },
        },
      ]),
    );
    expect(quests).toHaveLength(1);
    expect(quests[0].prompt).toContain('Share 2 more stories about family');
    expect(quests[0].prompt).not.toContain('12');
    expect(quests[0].memoryCount).toBe(3);
    expect(quests[0].memoriesNeeded).toBe(1);
  });

  it('skips a gap whose floor is already met', () => {
    const family = LORE_TOPICS.find((t) => t.id === 'family')!;
    const quests = evaluationToQuestPrompts(
      mockSummary([
        {
          topic: family,
          level: 'building',
          progress: 0.6,
          atomCount: 6,
          entryCount: 2,
          atomsNeeded: 0,
          entriesNeeded: 2,
          canGenerate: false,
          gaps: [
            {
              id: 'atoms',
              label: 'Narrative atoms',
              severity: 'blocker',
              current: 0,
              required: 6,
              suggestion: 'Share 6 more stories about family.',
            },
            {
              id: 'entries',
              label: 'Source entries',
              severity: 'blocker',
              current: 2,
              required: 4,
              suggestion: 'Add 2 more journal or chat episodes for family.',
            },
          ],
          dimensionScores: { volume: 0.6, diversity: 1, anchoring: 1, temporal: 1, evidence: 1 },
        },
      ]),
    );
    expect(quests).toHaveLength(1);
    expect(quests[0].id).toBe('family-entries');
    expect(quests[0].prompt).toContain('Add 2 more');
  });
});
