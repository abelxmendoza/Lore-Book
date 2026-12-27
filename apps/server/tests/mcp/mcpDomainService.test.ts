import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { McpAuthContext } from '../../src/mcp/types';

const mockRetrieve = vi.fn();
const mockSearchEntities = vi.fn();
const mockListCertified = vi.fn();
const mockGetTimeline = vi.fn();
const mockGetEntityRelationships = vi.fn();
const mockAudit = vi.fn();
const mockJournalRow = vi.fn();
const mockFrom = vi.fn();

vi.mock('../../src/services/chat/memoryRetriever', () => ({
  MemoryRetriever: class {
    retrieve = (...args: unknown[]) => mockRetrieve(...args);
  },
}));

vi.mock('../../src/services/search/entitySearchService', () => ({
  searchEntities: (...args: unknown[]) => mockSearchEntities(...args),
}));

vi.mock('../../src/services/entities/certifiedEntityIndexService', () => ({
  listCertifiedEntities: (...args: unknown[]) => mockListCertified(...args),
}));

vi.mock('../../src/services/chronologyV2/stitchedTimelineService', () => ({
  stitchedTimelineService: {
    getStitchedTimeline: (...args: unknown[]) => mockGetTimeline(...args),
  },
}));

vi.mock('../../src/services/conversationCentered/entityRelationshipDetector', () => ({
  entityRelationshipDetector: {
    getEntityRelationships: (...args: unknown[]) => mockGetEntityRelationships(...args),
  },
}));

vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: {
    from: (table: string) => { mockFrom(table); return ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: table === 'journal_entries' ? mockJournalRow() : null }),
          }),
          maybeSingle: async () => ({ data: null }),
          or: () => ({ limit: async () => ({ data: [] }) }),
        }),
        gte: () => ({
          lte: () => ({
            order: () => ({ limit: async () => ({ data: [] }) }),
          }),
        }),
      }),
    }); },
  },
}));

vi.mock('../../src/mcp/mcpAuditService', () => ({
  auditMcpToolCall: (...args: unknown[]) => mockAudit(...args),
}));

import { mcpGetMemory, mcpGetTimeline, mcpSearchMemories, mcpSearchEntities } from '../../src/mcp/mcpDomainService';

const ctx: McpAuthContext = {
  user: { id: 'user-1', email: 'a@b.com' },
  clientId: 'test-client',
  requestId: 'req-1',
  scopes: ['memory:read'],
};

describe('mcpDomainService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('search_memories returns ranked entries with provenance', async () => {
    mockRetrieve.mockResolvedValue({
      entries: [
        {
          id: 'mem-1',
          user_id: 'user-1',
          date: '2026-06-01',
          content: 'Met Alice at the park',
          tags: [],
          source: 'manual',
        },
      ],
    });

    const result = await mcpSearchMemories(ctx, { query: 'Alice park' });
    expect(result.ok).toBe(true);
    expect(result.data.count).toBe(1);
    expect(result.provenance.sources[0]?.artifact_id).toBe('mem-1');
    expect(mockRetrieve).toHaveBeenCalledWith('user-1', 10, 'Alice park');
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'search_memories', status: 'ok' })
    );
  });

  it('get_memory fetches a journal entry by the id search returns', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    mockJournalRow.mockReturnValue({
      id, user_id: 'user-1', date: '2026-06-01', content: 'Met Alice at the park',
      summary: 'Park with Alice', tags: ['friends'], source: 'manual',
    });
    const result = await mcpGetMemory(ctx, { id });
    expect(mockFrom).toHaveBeenCalledWith('journal_entries');
    expect(result.data.memory?.content).toBe('Met Alice at the park');
    expect(result.provenance.sources[0]).toMatchObject({ artifact_type: 'journal_entry', artifact_id: id, relation: 'fetched' });
    expect(mockAudit).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'fetch', status: 'ok' }));
  });

  it('get_memory returns null for a missing or non-UUID id without querying the latter', async () => {
    mockJournalRow.mockReturnValue(null);
    await expect(mcpGetMemory(ctx, { id: '33333333-3333-4333-8333-333333333333' }))
      .resolves.toMatchObject({ data: { memory: null } });
    mockFrom.mockClear();
    await expect(mcpGetMemory(ctx, { id: 'not-a-uuid' })).resolves.toMatchObject({ data: { memory: null } });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('search_entities maps entity search results', async () => {
    mockSearchEntities.mockResolvedValue({
      query: 'Alice',
      results: [
        {
          entityId: 'char-1',
          entityType: 'person',
          displayName: 'Alice',
          aliases: [],
          knownStatus: 'known',
          confidence: 0.95,
          source: 'characters',
        },
      ],
    });

    const result = await mcpSearchEntities(ctx, { query: 'Alice' });
    expect(result.data.count).toBe(1);
    expect(result.data.entities[0]?.displayName).toBe('Alice');
    expect(result.provenance.sources[0]?.artifact_id).toBe('char-1');
  });
  it('get_timeline reads the stitched chronology instead of the legacy timeline_events table', async () => {
    mockGetTimeline.mockResolvedValue({
      scope_type: 'global',
      scope_id: 'g',
      scope_label: null,
      has_user_order: false,
      items: [
        {
          id: 'evt-1',
          kind: 'event',
          sourceId: 'resolved-1',
          sourceIds: ['resolved-1'],
          sourceKind: 'resolved_event',
          sourceType: 'resolved_event',
          sortTime: '2026-03-01T00:00:00.000Z',
          occurredAt: '2026-03-01T00:00:00.000Z',
          userSortIndex: null,
          title: 'Started the new job',
          body: 'First day at the studio.',
          tags: ['career'],
          confidence: 0.9,
        },
      ],
    });

    const result = await mcpGetTimeline(
      { ...ctx, scopes: ['timeline:read'] },
      { start_date: '2026-01-01', end_date: '2026-12-31' }
    );

    expect(mockGetTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ scope_type: 'global', start_time: '2026-01-01T00:00:00.000Z' })
    );
    expect(result.ok).toBe(true);
    const data = (result as { data: { events: Array<Record<string, unknown>>; count: number } }).data;
    expect(data.count).toBe(1);
    expect(data.events[0]).toMatchObject({
      id: 'evt-1',
      title: 'Started the new job',
      event_date: '2026-03-01T00:00:00.000Z',
      source_kind: 'resolved_event',
    });
  });

  it('get_timeline includes undated posts by their post time, labelled recorded', async () => {
    const post = (id: string, at: string) => ({
      id: `moment:${id}`,
      kind: 'moment',
      sourceId: id,
      sourceIds: [id],
      sourceKind: 'journal_entry',
      sourceType: 'x',
      sortTime: at,
      occurredAt: null,
      mentionedAt: at,
      recordedAt: '2026-12-19T08:00:00.000Z',
      userSortIndex: null,
      title: `post ${id}`,
      body: `post ${id}`,
      tags: [],
      confidence: 0.4,
    });
    mockGetTimeline.mockResolvedValue({
      scope_type: 'global',
      scope_id: 'g',
      scope_label: null,
      has_user_order: false,
      items: [
        {
          id: 'evt-1',
          kind: 'event',
          sourceId: 'resolved-1',
          sourceIds: ['resolved-1'],
          sourceKind: 'resolved_event',
          sourceType: 'resolved_event',
          sortTime: '2026-12-10T00:00:00.000Z',
          occurredAt: '2026-12-10T00:00:00.000Z',
          userSortIndex: null,
          title: 'Dated event',
          body: '',
          tags: [],
          confidence: 0.9,
        },
      ],
      unresolved_items: [
        post('p1', '2026-12-05T08:01:42.052Z'),
        post('p2', '2026-12-16T10:00:00.000Z'),
        post('old', '2025-01-01T00:00:00.000Z'),
      ],
    });

    const result = await mcpGetTimeline(
      { ...ctx, scopes: ['timeline:read'] },
      { start_date: '2026-11-01', end_date: '2026-12-31' }
    );

    expect(mockGetTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ end_time: '2026-12-31T23:59:59.999Z' })
    );
    const data = (result as { data: { events: Array<Record<string, unknown>> } }).data;
    expect(data.events.map((e) => e.id)).toEqual(['moment:p1', 'evt-1', 'moment:p2']);
    expect(data.events[0]).toMatchObject({ event_date: '2026-12-05T08:01:42.052Z', date_basis: 'recorded' });
    expect(data.events[1]).toMatchObject({ date_basis: 'resolved' });
  });

  it('get_timeline passes a char_ entity through as a character filter', async () => {
    mockGetTimeline.mockResolvedValue({ scope_type: 'global', scope_id: 'g', scope_label: null, has_user_order: false, items: [] });
    await mcpGetTimeline(ctx, { start_date: '2026-01-01', end_date: '2026-12-31', entity_id: 'char_abc' });
    expect(mockGetTimeline).toHaveBeenCalledWith('user-1', expect.objectContaining({ character_id: 'abc' }));
  });
});
