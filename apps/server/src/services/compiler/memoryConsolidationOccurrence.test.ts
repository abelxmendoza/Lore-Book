// Regression: imported messages are split into sentences and only the last one
// keeps "(This happened on ...)". Every other sentence was saved on import day.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { state, insertMock } = vi.hoisted(() => ({
  state: { message: '', lookupError: null as null | { message: string } },
  insertMock: vi.fn(),
}));

const IMPORT_TIME = '2026-12-20T10:00:00Z';

vi.mock('../../config', () => ({ config: { embeddingModel: 'test' } }));
vi.mock('../../logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock('../embeddingService', () => ({
  embeddingService: { embedText: vi.fn().mockResolvedValue([0.1]) },
}));
vi.mock('../provenance/provenanceEdgeService', () => ({
  provenanceEdgeService: { createEdge: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../supabaseClient', () => {
  const read = (result: () => { data: unknown; error: unknown }) => {
    const chain: Record<string, unknown> = {};
    chain.eq = vi.fn(() => chain);
    chain.maybeSingle = vi.fn(async () => result());
    return { select: vi.fn(() => chain) };
  };
  const update = () => {
    const chain: Record<string, unknown> = { error: null };
    chain.eq = vi.fn(() => chain);
    return chain;
  };
  return {
    supabaseAdmin: {
      from: vi.fn((table: string) => {
        if (table === 'entry_ir') {
          return {
            ...read(() => ({
              data: {
                id: 'ir-1',
                source_utterance_id: 'utt-1',
                timestamp: '2026-12-20T10:00:00Z',
                knowledge_type: 'EXPERIENCE',
                canon: { status: 'CANON', confidence: 0.9 },
                content: 'We hiked to the lake.',
                confidence: 0.9,
                consolidation_status: 'PENDING',
              },
              error: null,
            })),
            update: vi.fn(update),
          };
        }
        if (table === 'utterances') return read(() => ({ data: { message_id: 'msg-1' }, error: null }));
        if (table === 'conversation_messages') {
          return read(() => ({
            data: state.lookupError ? null : { content: state.message },
            error: state.lookupError,
          }));
        }
        return {
          insert: insertMock.mockReturnValue({
            select: () => ({ single: async () => ({ data: { id: 'journal-1' }, error: null }) }),
          }),
          update: vi.fn(update),
        };
      }),
    },
  };
});

import { memoryConsolidationService } from './memoryConsolidationService';

describe('consolidateEntry occurrence date', () => {
  beforeEach(() => {
    insertMock.mockClear();
    state.lookupError = null;
  });

  it('gives an earlier sentence the date its imported message states', async () => {
    state.message = 'We hiked to the lake. It rained. (This happened on 2024-05-17.)';
    await memoryConsolidationService.consolidateEntry('user-1', 'ir-1');
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2024-05-17T00:00:00.000Z',
        time_precision: 'day',
        metadata: expect.objectContaining({ temporal_source: 'user_stated' }),
      }),
    );
  });

  it('leaves ordinary chat on its own timestamp', async () => {
    state.message = 'We hiked to the lake. It rained.';
    await memoryConsolidationService.consolidateEntry('user-1', 'ir-1');
    const row = insertMock.mock.calls[0][0];
    expect(row.date).toBe(IMPORT_TIME);
    expect(row).not.toHaveProperty('time_precision');
  });

  it('does not save an entry when the source message cannot be read', async () => {
    state.lookupError = { message: 'timeout' };
    const result = await memoryConsolidationService.consolidateEntry('user-1', 'ir-1');
    expect(result.status).toBe('ERROR');
    expect(insertMock).not.toHaveBeenCalled();
  });
});
