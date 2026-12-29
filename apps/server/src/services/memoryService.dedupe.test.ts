import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Ingest idempotency (2026-12-28 audit): re-filing the same fact through
 * saveEntry must merge provenance into the existing row, not insert a
 * duplicate journal row (which then minted a duplicate character link).
 */

type Row = Record<string, any>;

const db = vi.hoisted(() => ({ rows: [] as Row[] }));

vi.mock('./supabaseClient', () => ({
  supabaseAdmin: {
    from: () => {
      const filters: Array<(r: Row) => boolean> = [];
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push((r) =>
            col === 'metadata->>content_hash'
              ? r.metadata?.content_hash === val
              : r[col] === val,
          );
          return builder;
        },
        gte: (col: string, val: string) => {
          filters.push((r) => String(r[col] ?? '') >= val);
          return builder;
        },
        lte: (col: string, val: string) => {
          filters.push((r) => String(r[col] ?? '') <= val);
          return builder;
        },
        lt: (col: string, val: string) => {
          filters.push((r) => String(r[col] ?? '') < val);
          return builder;
        },
        limit: async () => ({
          data: db.rows.filter((r) => filters.every((f) => f(r))),
          error: null,
        }),
        insert: async (row: Row) => {
          db.rows.push({ ...row });
          return { data: null, error: null };
        },
        update: (patch: Row) => ({
          eq: (_col: string, id: string) => ({
            eq: async () => {
              const row = db.rows.find((r) => r.id === id);
              if (row) Object.assign(row, patch);
              return { data: null, error: null };
            },
          }),
        }),
      };
      return builder;
    },
  },
}));
vi.mock('./dateAssignmentService', () => ({
  dateAssignmentService: {
    suggestDate: vi.fn().mockResolvedValue({
      date: new Date(),
      precision: 'day',
      confidence: 0.2,
      source: 'default',
    }),
  },
}));
vi.mock('./embeddingService', () => ({
  embeddingService: { embedText: vi.fn().mockRejectedValue(new Error('skip embed')) },
}));
vi.mock('./peoplePlacesService', () => ({
  peoplePlacesService: { recordEntitiesForEntry: vi.fn().mockResolvedValue([]) },
}));
vi.mock('./unifiedErIngestion', () => ({ ingestJournalEntry: vi.fn() }));
vi.mock('../engineRuntime/triggers', () => ({
  onNewEntry: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./skills/skillExtractionService', () => ({
  skillExtractionService: { processEntryForSkills: vi.fn().mockResolvedValue([]) },
}));
vi.mock('./quests/questSuggestionService', () => ({
  questSuggestionService: { processEntryForQuestSuggestions: vi.fn().mockResolvedValue(0) },
}));
vi.mock('./projects/projectSuggestionService', () => ({
  projectSuggestionService: { processEntryForProjectSuggestions: vi.fn().mockResolvedValue(0) },
}));
vi.mock('./characterFoundationService', () => ({
  characterFoundationService: { promoteEntityToCharacter: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { memoryService } from './memoryService';
import { peoplePlacesService } from './peoplePlacesService';

const FACT = 'Started a new job at AnySignal as an Assembly Integration and Test Technician.';

describe('memoryService.saveEntry content-hash idempotency', () => {
  beforeEach(() => {
    db.rows.length = 0;
    vi.clearAllMocks();
    vi.mocked(peoplePlacesService.recordEntitiesForEntry).mockResolvedValue([]);
  });

  it('stamps hash+bucket on first filing; re-filing merges instead of inserting', async () => {
    const first = await memoryService.saveEntry({
      userId: 'user-1',
      content: FACT,
      date: '2026-11-16T08:00:00.000Z',
      temporalSource: 'user_stated',
      source: 'chat' as any,
      tags: ['work'],
      metadata: { source_message_id: 'm1' },
    });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]!.metadata.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(db.rows[0]!.metadata.occurred_bucket).toBe('2026-11-16');

    const again = await memoryService.saveEntry({
      userId: 'user-1',
      content: FACT.toUpperCase(),
      date: '2026-11-16T20:00:00.000Z',
      temporalSource: 'user_stated',
      source: 'chat' as any,
      tags: ['career'],
      metadata: { source_message_id: 'm2' },
    });

    expect(db.rows).toHaveLength(1); // no duplicate row
    expect(again.id).toBe(first.id);
    expect(db.rows[0]!.metadata.source_message_ids).toEqual(['m1', 'm2']);
    expect(db.rows[0]!.metadata.dedupe_hits).toBe(1);
    expect(db.rows[0]!.tags).toEqual(['work', 'career']);
    // Entity linking ran once (first filing), not for the duplicate.
    expect(peoplePlacesService.recordEntitiesForEntry).toHaveBeenCalledTimes(1);
  });

  it('same fact on a different occurred date is a new entry', async () => {
    await memoryService.saveEntry({
      userId: 'user-1',
      content: FACT,
      date: '2026-11-16T08:00:00.000Z',
      temporalSource: 'user_stated',
    });
    await memoryService.saveEntry({
      userId: 'user-1',
      content: FACT,
      date: '2026-12-16T08:00:00.000Z',
      temporalSource: 'user_stated',
    });
    expect(db.rows).toHaveLength(2);
  });

  it('allowDuplicate forces a second row; short notes never dedupe', async () => {
    const payload = {
      userId: 'user-1',
      content: FACT,
      date: '2026-11-16T08:00:00.000Z',
      temporalSource: 'user_stated' as const,
    };
    await memoryService.saveEntry(payload);
    await memoryService.saveEntry({ ...payload, allowDuplicate: true });
    expect(db.rows).toHaveLength(2);

    await memoryService.saveEntry({ userId: 'user-1', content: 'Went to the gym' });
    await memoryService.saveEntry({ userId: 'user-1', content: 'Went to the gym' });
    expect(db.rows).toHaveLength(4);
  });
});
