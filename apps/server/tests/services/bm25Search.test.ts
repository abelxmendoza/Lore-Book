// Regression: MCP search_memories returned 0 for a freshly ingested
// story (2026-12-19). Ingestion splits stories into sentence-sized
// journal entries, but BM25 keyword search required EVERY query term
// in one entry (websearch AND) — "AnySignal clean room Cricut" spans
// three sentences, so no entry matched. AND must fall back to OR
// (BM25 scoring ranks partial matches) when it finds nothing.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const textSearchCalls: string[] = [];
const orCalls: string[] = [];
let ftsQueue: Array<{ data: unknown[] | null; error: unknown }> = [];
let fallbackRows: unknown[] = [];

function makeBuilder() {
  const builder: Record<string, unknown> = {};
  let isCount = false;
  let usedTextSearch = false;
  let usedOr = false;
  builder.select = vi.fn((_cols: string, opts?: { count?: string }) => {
    if (opts?.count) isCount = true;
    return builder;
  });
  builder.eq = vi.fn(() => builder);
  builder.gte = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.ilike = vi.fn(() => builder);
  builder.textSearch = vi.fn((_col: string, query: string) => {
    usedTextSearch = true;
    textSearchCalls.push(query);
    return builder;
  });
  builder.or = vi.fn((filter: string) => {
    usedOr = true;
    orCalls.push(filter);
    return builder;
  });
  builder.then = (resolve: (v: unknown) => void) => {
    if (isCount) return resolve({ count: 10, data: null, error: null });
    if (usedTextSearch) return resolve(ftsQueue.shift() ?? { data: [], error: null });
    if (usedOr) return resolve({ data: fallbackRows, error: null });
    return resolve({ data: [], error: null });
  };
  return builder;
}

vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: { from: vi.fn(() => makeBuilder()) },
}));
vi.mock('../../src/logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { bm25Search } from '../../src/services/rag/bm25Search';

// Sentence-sized entries as consolidation actually writes them: the
// query terms are spread across entries, none holds all of them.
const cleanRoomEntry = {
  id: 'entry-clean-room',
  content:
    "This week in the clean room I've been using the Cricut cutting machine to make cutouts, cutting RF absorber material with a knife.",
  summary: null,
  tags: [],
  created_at: '2026-12-19T08:57:31Z',
};

describe('BM25Search AND→OR fallback', () => {
  beforeEach(() => {
    textSearchCalls.length = 0;
    orCalls.length = 0;
    ftsQueue = [];
    fallbackRows = [];
  });

  it('finds a sentence-sized entry when no entry contains every query term', async () => {
    ftsQueue = [
      { data: [], error: null }, // AND: anysignal & clean & room & cricut → nothing
      { data: [cleanRoomEntry], error: null }, // OR retry → partial match
    ];

    const results = await bm25Search.search('user-1', 'AnySignal clean room Cricut', 5);

    expect(results.map((r) => r.id)).toContain('entry-clean-room');
    expect(textSearchCalls).toHaveLength(2);
    expect(textSearchCalls[0]).toContain('&');
    expect(textSearchCalls[1]).toContain(' or ');
  });

  it('does not retry with OR when AND already matches', async () => {
    ftsQueue = [{ data: [cleanRoomEntry], error: null }];

    const results = await bm25Search.search('user-1', 'clean room Cricut', 5);

    expect(results.map((r) => r.id)).toContain('entry-clean-room');
    expect(textSearchCalls).toHaveLength(1);
  });

  it('ILIKE fallback matches per-term, not the full phrase', async () => {
    ftsQueue = [{ data: null, error: { message: 'fts unavailable' } }];
    fallbackRows = [{ id: 'entry-clean-room', content: cleanRoomEntry.content, summary: null }];

    const results = await bm25Search.search('user-1', 'AnySignal clean room Cricut', 5);

    expect(results.map((r) => r.id)).toContain('entry-clean-room');
    expect(orCalls).toHaveLength(1);
    expect(orCalls[0]).toContain('content.ilike.%cricut%');
    expect(orCalls[0]).not.toContain('anysignal clean');
  });
});
