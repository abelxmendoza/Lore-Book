import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockEmbedText = vi.fn();
const mockBm25Search = vi.fn();
const mockRewriteQuery = vi.fn();
const mockRouteQuery = vi.fn();
const mockDetectTemporalType = vi.fn();
const mockCalculateWeight = vi.fn();
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockGetEngineResults = vi.fn();
const mockGetUserTimezone = vi.fn();

vi.mock('../../src/services/embeddingService', () => ({ embeddingService: { embedText: (...a: unknown[]) => mockEmbedText(...a) } }));
vi.mock('../../src/services/rag/bm25Search', () => ({ bm25Search: { search: (...a: unknown[]) => mockBm25Search(...a) } }));
vi.mock('../../src/services/rag/queryRewriter', () => ({ queryRewriter: { rewriteQuery: (...a: unknown[]) => mockRewriteQuery(...a) } }));
vi.mock('../../src/services/rag/intentRouter', () => ({ intentRouter: { routeQuery: (...a: unknown[]) => mockRouteQuery(...a) } }));
vi.mock('../../src/services/rag/temporalWeighting', () => ({
  temporalWeighting: {
    detectTemporalType: (...a: unknown[]) => mockDetectTemporalType(...a),
    calculateWeight: (...a: unknown[]) => mockCalculateWeight(...a),
  },
}));
vi.mock('../../src/services/supabaseClient', () => ({ supabaseAdmin: { from: (...a: unknown[]) => mockFrom(...a), rpc: (...a: unknown[]) => mockRpc(...a) } }));
vi.mock('../../src/engineRuntime/storage', () => ({ getEngineResults: (...a: unknown[]) => mockGetEngineResults(...a) }));
vi.mock('../../src/services/temporal/userTimezoneService', () => ({
  getUserTimezone: (...a: unknown[]) => mockGetUserTimezone(...a),
  isValidIanaTimezone: (tz: unknown): tz is string => typeof tz === 'string' && tz.length > 0,
}));

// Stub other deps used by retrieve/enhancedRetrieve to avoid import errors
vi.mock('../../src/services/rag/entityRelationshipBoosting', () => ({ entityRelationshipBoosting: { boostByEntities: vi.fn((x: unknown) => x) } }));
vi.mock('../../src/services/rag/reranker', () => ({ reranker: { rerank: vi.fn((_q: unknown, x: unknown) => x), reciprocalRankFusion: vi.fn((x: unknown[]) => (x[0] || []).map((r: { id: string }) => ({ id: r.id, score: 1 }))) } }));
vi.mock('../../src/services/rag/contextCompressor', () => ({ contextCompressor: {} }));
vi.mock('../../src/logger', () => ({ logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import { MemoryRetriever } from '../../src/services/chat/memoryRetriever';

describe('MemoryRetriever', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEngineResults.mockResolvedValue({});
    mockGetUserTimezone.mockResolvedValue('UTC');
    mockRewriteQuery.mockResolvedValue({ original: 'recent', entities: [] });
    mockRouteQuery.mockResolvedValue({
      method: 'temporal',
      weights: { semantic: 0.4, keyword: 0.4, entity: 0.1, temporal: 0.1 },
      useReranking: false,
      useCompression: false,
    });
    mockDetectTemporalType.mockReturnValue('recent');
    mockCalculateWeight.mockReturnValue(1.0);
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      id: `e${i}`,
      score: 0.9,
      content: `content ${i}`,
    }));
    mockBm25Search.mockResolvedValue(twenty);
    const twentyEntries = twenty.map(({ id }) => ({
      id,
      date: new Date().toISOString(),
      content: 'x',
      tags: [],
      embedding: null,
    }));
    const thenable = { then: (f: (v: { data: unknown }) => void) => { f({ data: [] }); return { catch: () => {} }; } };
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({ data: twentyEntries }),
          order: vi.fn().mockReturnValue({
            limit: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: null, error: null }),
            }),
          }),
          ...thenable,
        }),
      }),
    });
  });

  it('Tier 1 (keyword-first): when sufficient, does not call embeddingService.embedText', async () => {
    const retriever = new MemoryRetriever();
    await retriever.retrieve('user-1', 20, 'recent stuff', []);

    expect(mockEmbedText).not.toHaveBeenCalled();
    expect(mockBm25Search).toHaveBeenCalledWith('user-1', 'recent', 40, expect.any(Number));
  });

  it('resolves the temporal anchor window in the user\'s own timezone, not the server\'s', async () => {
    // Regression test: enhancedRetrieve previously called resolveAllTemporalAnchors(query)
    // with no timezone at all, so a "yesterday"-style query always resolved against the
    // server process's own local day instead of the user's.
    mockGetUserTimezone.mockResolvedValue('America/Los_Angeles');
    const retriever = new MemoryRetriever();

    await retriever.retrieve('user-1', 20, 'recent stuff', []);

    expect(mockGetUserTimezone).toHaveBeenCalledWith('user-1');
  });

  it('semantic search uses the 0.4 threshold, not 0.7', async () => {
    // Regression (2026-12-19): search_memories returned 0 for a freshly
    // ingested story. Short keyword queries against sentence-sized
    // entries land at 0.4–0.65 similarity; 0.7 excluded them all.
    mockEmbedText.mockResolvedValue([0.1, 0.2, 0.3]);
    mockRpc.mockResolvedValue({ data: [], error: null });

    const retriever = new MemoryRetriever();
    await retriever.searchRelevantEntries('user-1', 'clean room Cricut', 5);

    expect(mockRpc).toHaveBeenCalledWith(
      'match_journal_entries',
      expect.objectContaining({ match_threshold: 0.4 })
    );
  });
});
