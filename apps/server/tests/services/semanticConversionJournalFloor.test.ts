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
  semanticConversionService,
  decideExperienceJournal,
  decideUnitJournal,
  endOfPeriodIso,
  explicitGroundedDateForExperience,
} from '../../src/services/conversationCentered/semanticConversion';

const ctx = {
  userId: 'user-1',
  messageId: 'msg-1',
  sessionId: 'thread-1',
  utteranceId: 'utt1',
};

const unit = (content: string, metadata: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  ({
    id: 'u1',
    type: 'EXPERIENCE',
    content,
    confidence: 0.9,
    utterance_id: 'utt1',
    temporal_context: {},
    entity_ids: [],
    metadata,
    ...extra,
  }) as any;

describe('decideExperienceJournal — explicit grounded dates', () => {
  it.each([
    ['I graduated on June 5, 2024.', '2024-06-05', 'date'],
    ['Our wedding is on 2027-09-12.', '2027-09-12', 'date'],
    ['I started the new job on 5 June 2024.', '2024-06-05', 'date'],
    ['We signed the lease on 06/05/2024.', '2024-06-05', 'date'],
    ['I moved to Austin in June 2024.', '2024-06-01', 'month'],
    ['I moved to Austin in 2019.', '2019-01-01', 'year'],
    // Sentence-initial capital: importer stories open "In 2009, …" and
    // must ground to that year, not fall back to import day.
    ['In 2009, my email history shows purchases involving a game store.', '2009-01-01', 'year'],
  ])('journals dated experience %j at %s (%s)', (content, date, precision) => {
    const decision = decideExperienceJournal(unit(content));
    expect(decision.shouldJournal).toBe(true);
    expect(decision.reason).toBe('explicit_date');
    expect(decision.groundedDate).toMatchObject({
      date,
      precision,
      temporalSource: 'user_stated',
    });
  });

  it('journals from an occurrence date in metadata, keeping its temporal_source', () => {
    const decision = decideExperienceJournal(
      unit('I graduated from college.', {
        occurred_at: '2024-06-05T00:00:00.000Z',
        temporal_source: 'document_stated',
      }),
    );
    expect(decision.shouldJournal).toBe(true);
    expect(decision.groundedDate).toMatchObject({
      date: '2024-06-05',
      temporalSource: 'document_stated',
    });
  });

  it.each([
    // Undated one-off: no journal floor.
    'I went to the store with Jamie.',
    // Invalid calendar date is not grounded.
    'I graduated on February 30, 2024.',
    // Bare year with no dating preposition is not an explicit date claim.
    'The class of 2024 was huge.',
  ])('does not journal undated/ungrounded experience %j', (content) => {
    const decision = decideExperienceJournal(unit(content));
    expect(decision.shouldJournal).toBe(false);
    expect(decision.reason).toBe('none');
  });

  it('a recording_fallback metadata date is not occurrence grounding', () => {
    const grounded = explicitGroundedDateForExperience(
      unit('I went to the store.', {
        occurred_at: '2024-06-05T00:00:00.000Z',
        temporal_source: 'recording_fallback',
      }),
    );
    expect(grounded).toBeNull();
  });

  it('ONGOING still journals, with or without a date', () => {
    expect(decideExperienceJournal(unit('I keep getting ignored at work.'))).toMatchObject({
      shouldJournal: true,
      reason: 'ongoing',
    });
    const datedOngoing = decideExperienceJournal(
      unit('Since June 5, 2024 I always work weekends.'),
    );
    expect(datedOngoing).toMatchObject({ shouldJournal: true, reason: 'ongoing' });
    expect(datedOngoing.groundedDate?.date).toBe('2024-06-05');
  });
});

describe('convertUnitsToMemoryArtifacts — journal floor wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveEntry.mockResolvedValue({ id: 'entry-1' });
  });

  it('writes a past dated experience with date + temporal_source for the timeline', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I graduated on June 5, 2024.')],
      ctx as any,
    );
    expect(result.journalEntries).toEqual(['entry-1']);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2024-06-05',
        temporalSource: 'user_stated',
        occurrencePrecision: 'date',
        tags: expect.arrayContaining(['dated-event']),
        metadata: expect.objectContaining({
          journal_reason: 'explicit_date',
          event_date: '2024-06-05',
          occurred_at: '2024-06-05',
          temporal_source: 'user_stated',
          temporal_expression: 'June 5, 2024',
        }),
      }),
    );
  });

  it('writes a future dated experience (planned life event)', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('Our wedding is on September 12, 2027.')],
      ctx as any,
    );
    expect(result.journalEntries).toEqual(['entry-1']);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2027-09-12', temporalSource: 'user_stated' }),
    );
  });

  it('does not journal an undated one-off experience', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I went to the store with Jamie.')],
      ctx as any,
    );
    expect(result.journalEntries).toEqual([]);
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it('does not journal an AI-interpretation experience even when dated', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('You graduated on June 5, 2024.', { source: 'ai_interpretation' })],
      ctx as any,
    );
    expect(result.journalEntries).toEqual([]);
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it('ongoing experience still journals as an ongoing pattern', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I keep getting ignored at work.')],
      ctx as any,
    );
    expect(result.journalEntries).toEqual(['entry-1']);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        tags: expect.arrayContaining(['ongoing']),
        metadata: expect.objectContaining({
          temporal_scope: 'ONGOING',
          journal_reason: 'ongoing',
        }),
      }),
    );
    expect(saveEntry.mock.calls[0][0].date).toBeUndefined();
  });
});

describe('bare Month YYYY grounding + end-of-period occurredEnd', () => {
  it.each([
    ['I graduated June 2024.', '2024-06-01', '2024-06-30'],
    ['June 2024 was when we moved.', '2024-06-01', '2024-06-30'],
    ['I moved to Austin in June 2024.', '2024-06-01', '2024-06-30'],
    ['We met Feb 2024.', '2024-02-01', '2024-02-29'],
    ['I moved to Austin in 2019.', '2019-01-01', '2019-12-31'],
  ])('grounds %j as %s..%s', (content, date, occurredEnd) => {
    expect(explicitGroundedDateForExperience(unit(content))).toMatchObject({
      date,
      occurredEnd,
    });
  });

  it('day-precision dates have no separate period end', () => {
    expect(explicitGroundedDateForExperience(unit('I graduated on June 5, 2024.')))
      .toMatchObject({ date: '2024-06-05', occurredEnd: null });
    expect(endOfPeriodIso('2024-06-05', 'date')).toBeNull();
    expect(endOfPeriodIso('2023-02-01', 'month')).toBe('2023-02-28');
    expect(endOfPeriodIso('2019-01-01', 'year')).toBe('2019-12-31');
  });

  it('passes occurredEnd through to the journal writer + metadata', async () => {
    vi.clearAllMocks();
    saveEntry.mockResolvedValue({ id: 'entry-1' });
    await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I graduated June 2024.')],
      ctx as any,
    );
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2024-06-01',
        occurredEnd: '2024-06-30',
        occurrencePrecision: 'month',
        metadata: expect.objectContaining({
          occurred_at: '2024-06-01',
          occurred_end: '2024-06-30',
          time_precision: 'month',
        }),
      }),
    );
  });
});

describe('DECISION + dated CLAIM journal floor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveEntry.mockResolvedValue({ id: 'entry-1' });
  });

  it('journals a dated DECISION with planned metadata', async () => {
    const decisionUnit = unit('I decided to move to Austin in June 2024.', {}, { type: 'DECISION' });
    expect(decideUnitJournal(decisionUnit)).toMatchObject({
      shouldJournal: true,
      reason: 'decision',
      planned: true,
    });
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [decisionUnit],
      ctx as any,
    );
    expect(result.journalEntries).toEqual(['entry-1']);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2024-06-01',
        occurredEnd: '2024-06-30',
        tags: expect.arrayContaining(['decision', 'planned']),
        metadata: expect.objectContaining({
          journal_reason: 'decision',
          unit_type: 'DECISION',
          planned: true,
          occurrence_status: 'planned',
          extracted_unit_id: 'u1',
        }),
      }),
    );
  });

  it('journals a dated CLAIM without planned metadata', async () => {
    const claimUnit = unit('Our wedding is September 12, 2027.', {}, { type: 'CLAIM' });
    expect(decideUnitJournal(claimUnit)).toMatchObject({
      shouldJournal: true,
      reason: 'dated_claim',
      planned: false,
    });
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [claimUnit],
      ctx as any,
    );
    expect(result.journalEntries).toEqual(['entry-1']);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2027-09-12',
        metadata: expect.objectContaining({
          journal_reason: 'dated_claim',
          unit_type: 'CLAIM',
        }),
      }),
    );
    expect(saveEntry.mock.calls[0][0].metadata.planned).toBeUndefined();
  });

  it.each([
    ['DECISION', 'I decided to move to Austin.'],
    ['CLAIM', 'Austin is where I live now.'],
  ])('does not journal an undated %s', async (type, content) => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit(content, {}, { type })],
      ctx as any,
    );
    expect(result.journalEntries).toEqual([]);
    expect(saveEntry).not.toHaveBeenCalled();
  });

  it('does not journal an AI-interpretation DECISION even when dated', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('You decided to move in June 2024.', { source: 'ai_interpretation' }, { type: 'DECISION' })],
      ctx as any,
    );
    expect(result.journalEntries).toEqual([]);
    expect(saveEntry).not.toHaveBeenCalled();
  });
});

describe('future dated goal journal floor (round 3)', () => {
  it('journals a THOUGHT-typed future decision as planned', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I decided to run a marathon in October 2027.', {}, { type: 'THOUGHT' })],
      ctx as any,
    );
    expect(result.journalEntries).toHaveLength(1);
    expect(saveEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2027-10-01',
        occurrencePrecision: 'month',
        metadata: expect.objectContaining({ planned: true, occurrence_status: 'planned' }),
      }),
    );
  });

  it('does not journal an undated or purely reflective THOUGHT', async () => {
    const result = await semanticConversionService.convertUnitsToMemoryArtifacts(
      [unit('I keep thinking about running someday.', {}, { type: 'THOUGHT' })],
      ctx as any,
    );
    expect(result.journalEntries).toEqual([]);
  });
});
