// Regression: entry_ir.canon shipped in code before its migration
// (20261219192431). PostgREST rejected every IR insert, consolidation
// never ran, and ingested stories filed no journal_entry while their
// ingestion jobs reported completed (found via MCP ingest_story,
// 2026-12-19). saveIR must retry without canon on that schema error
// instead of losing the IR — and must still fail loud on other errors.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const insertMock = vi.fn();

vi.mock('../supabaseClient', () => ({
  supabaseAdmin: {
    from: vi.fn(() => ({ insert: insertMock })),
  },
}));

vi.mock('../omegaMemoryService', () => ({
  omegaMemoryService: {
    extractEntities: vi.fn().mockResolvedValue([]),
    resolveEntities: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('../entryEnrichmentService', () => ({
  entryEnrichmentService: {
    enrichEntry: vi.fn().mockResolvedValue({ emotions: [], themes: [], intensity: 'LOW' }),
  },
}));

vi.mock('../canonDetectionService', () => ({
  canonDetectionService: {
    determineCanonStatus: vi.fn().mockReturnValue({
      status: 'CANON',
      source: 'SYSTEM',
      confidence: 0.8,
      classified_at: new Date().toISOString(),
    }),
  },
}));

vi.mock('./epistemicLattice', () => ({
  epistemicLatticeService: { enforceEpistemicSafety: (ir: unknown) => ir },
}));

vi.mock('./epistemicInvariants', () => ({
  epistemicInvariants: { checkAllInvariants: vi.fn() },
}));

vi.mock('../provenance/provenanceEdgeService', () => ({
  provenanceEdgeService: {
    createEdge: vi.fn().mockResolvedValue(undefined),
    createEdges: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../narrativeSpine/narrativeSpineIngestion', () => ({
  ingestEntryIr: vi.fn(),
}));

vi.mock('./symbolResolver', () => ({
  symbolResolver: {
    resolveEntitiesForEntry: vi.fn(async (ir: unknown) => ({
      resolved: [],
      updatedIR: ir,
      warnings: [],
    })),
  },
}));

import { irCompiler } from './irCompiler';

const STORY =
  'My station is calibration and thermal testing. I finish up in the clean room, ' +
  'where Marcus is most of the time. This week I cleared my pipeline.';

describe('IRCompiler saveIR canon-column fallback', () => {
  beforeEach(() => {
    insertMock.mockReset();
  });

  it('retries without canon when the column does not exist yet', async () => {
    insertMock
      .mockResolvedValueOnce({
        error: {
          message: "Could not find the 'canon' column of 'entry_ir' in the schema cache",
          code: 'PGRST204',
        },
      })
      .mockResolvedValueOnce({ error: null });

    const ir = await irCompiler.compileUtteranceToIR(
      'user-1',
      'utterance-1',
      STORY,
      'thread-1',
      new Date().toISOString(),
    );

    expect(ir.content).toContain('clean room');
    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(insertMock.mock.calls[0][0]).toHaveProperty('canon');
    expect(insertMock.mock.calls[1][0]).not.toHaveProperty('canon');
    // Everything consolidation needs is still in the retried row.
    expect(insertMock.mock.calls[1][0]).toMatchObject({
      user_id: 'user-1',
      source_utterance_id: 'utterance-1',
      content: expect.stringContaining('clean room'),
    });
  });

  it('saves with canon in one insert when the column exists', async () => {
    insertMock.mockResolvedValueOnce({ error: null });

    await irCompiler.compileUtteranceToIR(
      'user-1',
      'utterance-2',
      STORY,
      'thread-1',
      new Date().toISOString(),
    );

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertMock.mock.calls[0][0].canon).toMatchObject({ status: 'CANON' });
  });

  it('still throws on unrelated insert errors (fail loud, no silent drop)', async () => {
    insertMock.mockResolvedValueOnce({
      error: { message: 'duplicate key value violates unique constraint', code: '23505' },
    });

    await expect(
      irCompiler.compileUtteranceToIR(
        'user-1',
        'utterance-3',
        STORY,
        'thread-1',
        new Date().toISOString(),
      ),
    ).rejects.toMatchObject({ code: '23505' });
    expect(insertMock).toHaveBeenCalledTimes(1);
  });
});
