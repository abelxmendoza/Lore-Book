import { describe, it, expect, vi, beforeEach } from 'vitest';

const { saveEntry } = vi.hoisted(() => ({ saveEntry: vi.fn() }));

vi.mock('../../src/services/perceptionChatService', () => ({
  perceptionChatService: {
    extractPerceptionsFromChat: vi.fn(),
    createPerceptionsFromExtraction: vi.fn(),
  },
}));
vi.mock('../../src/services/memoryService', () => ({
  memoryService: { saveEntry },
}));
vi.mock('../../src/services/supabaseClient', () => ({ supabaseAdmin: {} }));
vi.mock('../../src/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import {
  backfillJournalFromExtractedUnits,
  selectJournalBackfillCandidates,
} from '../../src/services/conversationCentered/journalBackfillService';
import { semanticConversionService } from '../../src/services/conversationCentered/semanticConversion';

const unit = (
  id: string,
  type: string,
  content: string,
  metadata: Record<string, unknown> = {},
) =>
  ({
    id,
    utterance_id: `utt-${id}`,
    user_id: 'user-1',
    type,
    content,
    confidence: 0.9,
    temporal_context: {},
    entity_ids: [],
    created_at: '2026-01-01T00:00:00.000Z',
    metadata,
  }) as any;

const datedDecision = unit('u-decision', 'DECISION', 'I decided to move to Austin in June 2024.');
const datedClaim = unit('u-claim', 'CLAIM', 'Our wedding is September 12, 2027.');
const datedExperience = unit('u-exp', 'EXPERIENCE', 'I graduated June 2024.');
const undatedDecision = unit('u-undated', 'DECISION', 'I decided to move to Austin.');
const feeling = unit('u-feeling', 'FEELING', 'I felt proud in June 2024.');

describe('selectJournalBackfillCandidates', () => {
  it('selects unjournaled floor-passing EXPERIENCE/DECISION/CLAIM only', () => {
    const candidates = selectJournalBackfillCandidates(
      [datedDecision, datedClaim, datedExperience, undatedDecision, feeling],
      new Set(['u-exp']),
    );
    expect(candidates.map((candidate) => candidate.id)).toEqual(['u-decision', 'u-claim']);
  });

  it('skips deprecated units and dedupes repeated ids', () => {
    const deprecated = unit('u-old', 'EXPERIENCE', 'I graduated June 2024.', {
      deprecated: true,
    });
    const candidates = selectJournalBackfillCandidates(
      [deprecated, datedClaim, datedClaim],
      new Set(),
    );
    expect(candidates.map((candidate) => candidate.id)).toEqual(['u-claim']);
  });
});

describe('backfillJournalFromExtractedUnits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveEntry.mockResolvedValue({ id: 'entry-1' });
  });

  it('journals unjournaled units through existing conversion, idempotently', async () => {
    const journaled = new Set<string>(['u-exp']);
    const deps = {
      loadJournaledUnitIds: vi.fn(async () => new Set(journaled)),
      loadUnitsPage: vi.fn(async (_userId: string, offset: number) =>
        offset === 0 ? [datedExperience, datedDecision, undatedDecision] : [],
      ),
      loadContexts: vi.fn(async () =>
        new Map([['u-decision', { messageId: 'msg-1', sessionId: 'thread-1' }]]),
      ),
      convert: vi.fn((units: any[], context: any) =>
        semanticConversionService.convertUnitsToMemoryArtifacts(units, context),
      ),
    };

    const first = await backfillJournalFromExtractedUnits('user-1', { deps });
    expect(first).toMatchObject({
      scanned: 3,
      alreadyJournaled: 1,
      eligible: 1,
      journaled: 1,
      skipped: 0,
      journalEntryIds: ['entry-1'],
    });
    expect(saveEntry).toHaveBeenCalledTimes(1);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2024-06-01',
        occurredEnd: '2024-06-30',
        metadata: expect.objectContaining({
          extracted_unit_id: 'u-decision',
          journal_backfill: true,
          planned: true,
          source_message_id: 'msg-1',
          session_id: 'thread-1',
          utterance_id: 'utt-u-decision',
        }),
      }),
    );

    // Second run: the unit now has a journal entry carrying its id.
    journaled.add('u-decision');
    const second = await backfillJournalFromExtractedUnits('user-1', { deps });
    expect(second).toMatchObject({ eligible: 0, journaled: 0, alreadyJournaled: 2 });
    expect(saveEntry).toHaveBeenCalledTimes(1);
  });

  it('pages through units and respects the per-run convert cap', async () => {
    const units = [datedDecision, datedClaim, datedExperience];
    const convert = vi.fn(async () => ({
      perceptionEntries: [],
      journalEntries: ['entry-x'],
      insights: [],
    }));
    const summary = await backfillJournalFromExtractedUnits('user-1', {
      pageSize: 2,
      maxConvert: 2,
      deps: {
        loadJournaledUnitIds: async () => new Set<string>(),
        loadUnitsPage: async (_userId: string, offset: number, limit: number) =>
          units.slice(offset, offset + limit),
        loadContexts: async () => new Map(),
        convert,
      },
    });
    expect(summary.journaled).toBe(2);
    expect(convert).toHaveBeenCalledTimes(2);
  });

  it('counts conversion declines as skipped, not journaled', async () => {
    const summary = await backfillJournalFromExtractedUnits('user-1', {
      deps: {
        loadJournaledUnitIds: async () => new Set<string>(),
        loadUnitsPage: async (_userId: string, offset: number) =>
          offset === 0 ? [datedClaim] : [],
        loadContexts: async () => new Map(),
        convert: async () => ({ perceptionEntries: [], journalEntries: [], insights: [] }),
      },
    });
    expect(summary).toMatchObject({ eligible: 1, journaled: 0, skipped: 1 });
  });
});

describe('backfill content dedupe (round 3)', () => {
  it('journals a re-filed fact once across different unit ids', () => {
    const a = unit('u-a', 'EXPERIENCE', 'I started at Northwind Clinic on March 3, 2025.');
    const b = unit('u-b', 'EXPERIENCE', 'I started at Northwind Clinic on March 3, 2025.');
    const candidates = selectJournalBackfillCandidates([a, b], new Set());
    expect(candidates.map((c: any) => c.id)).toEqual(['u-a']);
  });

  it('skips units whose fact is already journaled under another unit', async () => {
    const { journalContentKey } = await import(
      '../../src/services/conversationCentered/semanticConversion'
    );
    const a = unit('u-a', 'EXPERIENCE', 'I met Rosa in June 2025.');
    const keys = new Set([journalContentKey(a.content, '2025-06-01', 'month')]);
    expect(selectJournalBackfillCandidates([a], new Set(), keys)).toEqual([]);
  });

  it('includes THOUGHT future decisions', () => {
    const a = unit('u-t', 'THOUGHT', 'I decided to run a marathon in October 2027.');
    expect(selectJournalBackfillCandidates([a], new Set()).map((c: any) => c.id)).toEqual(['u-t']);
  });
});
