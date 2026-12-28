// Regression: consolidation generated the journal entry embedding
// fire-and-forget with an unchecked update (2026-12-19 MCP
// search_memories gap). A rejected update looked like success and the
// entry stayed invisible to semantic search. consolidateEntry must
// await the embedding write and surface failures in logs.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { embedTextMock, journalUpdateMock, warnMock, irRow } = vi.hoisted(() => ({
  embedTextMock: vi.fn(),
  journalUpdateMock: vi.fn(),
  warnMock: vi.fn(),
  irRow: {
  id: 'ir-1',
  user_id: 'user-1',
  source_utterance_id: 'utt-1',
  thread_id: 'thread-1',
  timestamp: '2026-12-16T00:00:00Z',
  knowledge_type: 'EXPERIENCE',
  canon: { status: 'CANON', confidence: 0.9 },
  content: 'In the clean room I used the Cricut to cut RF absorber material.',
  entities: [],
  emotions: [],
  themes: [],
  confidence: 0.9,
  certainty_source: 'DIRECT',
  compiler_flags: { compilation_version: 1 },
    consolidation_status: 'PENDING',
    consolidated_to: null,
  },
}));

vi.mock('../../config', () => ({ config: { embeddingModel: 'text-embedding-3-small' } }));
vi.mock('../../logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: warnMock, info: vi.fn() },
}));
vi.mock('../embeddingService', () => ({
  embeddingService: { embedText: (...a: unknown[]) => embedTextMock(...a) },
}));
vi.mock('../provenance/provenanceEdgeService', () => ({
  provenanceEdgeService: { createEdge: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../supabaseClient', () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => {
      if (table === 'entry_ir') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({ data: irRow, error: null }),
              })),
            })),
          })),
          update: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
        };
      }
      if (table === 'utterances') {
        const chain: Record<string, unknown> = {};
        chain.eq = vi.fn(() => chain);
        chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
        return { select: vi.fn(() => chain) };
      }
      // journal_entries
      return {
        insert: vi.fn(() => ({
          select: vi.fn(() => ({
            single: vi.fn().mockResolvedValue({ data: { id: 'journal-1' }, error: null }),
          })),
        })),
        update: journalUpdateMock,
      };
    }),
  },
}));

import { memoryConsolidationService } from './memoryConsolidationService';

describe('consolidateEntry embedding write', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    embedTextMock.mockResolvedValue([0.1, 0.2, 0.3]);
    journalUpdateMock.mockReturnValue({
      eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
    });
  });

  it('awaits the embedding update before reporting CONSOLIDATED', async () => {
    const result = await memoryConsolidationService.consolidateEntry('user-1', 'ir-1');

    expect(result.status).toBe('CONSOLIDATED');
    expect(embedTextMock).toHaveBeenCalledWith(irRow.content);
    expect(journalUpdateMock).toHaveBeenCalledWith({ embedding: [0.1, 0.2, 0.3] });
  });

  it('logs a rejected embedding update instead of swallowing it', async () => {
    journalUpdateMock.mockReturnValue({
      eq: vi.fn(() => ({
        eq: vi.fn().mockResolvedValue({ error: { message: 'update rejected' } }),
      })),
    });

    const result = await memoryConsolidationService.consolidateEntry('user-1', 'ir-1');

    expect(result.status).toBe('CONSOLIDATED');
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({ journalEntryId: 'journal-1' }),
      expect.stringContaining('Embedding update failed')
    );
  });
});
