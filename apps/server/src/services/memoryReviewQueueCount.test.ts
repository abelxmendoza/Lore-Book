import { beforeEach, describe, expect, it, vi } from 'vitest';

const fromMock = vi.fn();

vi.mock('../config', () => ({ config: { defaultModel: 'test-model' } }));
vi.mock('../lib/openai', () => ({ openai: {} }));
vi.mock('../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('./supabaseClient', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => fromMock(...args) },
}));
vi.mock('./continuityService', () => ({ continuityService: {} }));
vi.mock('./continuityRuntime/arcs/lifeArcProposalRebuildEnqueue', () => ({
  proposalMetadataAffectsSwimlanes: vi.fn(),
  scheduleLifeArcProposalRefresh: vi.fn(),
  shouldAutoCreateReadyAfterApproval: vi.fn(),
}));
vi.mock('./embeddingService', () => ({ embeddingService: {} }));
vi.mock('./essenceProfileService', () => ({ essenceProfileService: {} }));
vi.mock('./memoirService', () => ({ memoirService: {} }));
vi.mock('./beliefs', () => ({
  beliefCognitionEngine: {},
  isBeliefCognitionGateEnabled: vi.fn(() => false),
  serializeBeliefCognitionMetadata: vi.fn(),
}));
vi.mock('./memoryService', () => ({ memoryService: {} }));
vi.mock('./omegaMemoryService', () => ({ omegaMemoryService: {} }));
vi.mock('./peoplePlacesService', () => ({ peoplePlacesService: {} }));

function chain(result: { data?: unknown; error?: unknown }, selects: string[]) {
  const builder: Record<string, unknown> = {};
  for (const method of ['eq', 'in', 'order', 'limit']) {
    builder[method] = () => builder;
  }
  builder.select = (columns: string) => {
    selects.push(columns);
    return builder;
  };
  builder.then = (
    resolve: (value: unknown) => unknown,
    reject: (error: unknown) => unknown,
  ) =>
    Promise.resolve({ data: result.data ?? null, error: result.error ?? null }).then(
      resolve,
      reject,
    );
  return builder;
}

const baseRow = {
  entity_id: 'entity-rosa',
  perspective_id: null,
  confidence: 0.9,
  temporal_context: {},
  reasoning: 'synthetic',
  affected_claim_ids: [],
  risk_level: 'LOW',
  status: 'PENDING',
  created_at: '2026-01-01T00:00:00.000Z',
  metadata: {},
};

describe('round11 countPendingMRQ', () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it('count equals canonical pending items, with narrow columns', async () => {
    const rows = [
      {
        ...baseRow,
        id: 'p1',
        claim_text: 'Rosa Alvarez moved to Austin in June 2025',
        source_excerpt: 'My mother Rosa moved to Austin in June 2025.',
      },
      {
        // Duplicate fingerprint of p1 — queue shows it once.
        ...baseRow,
        id: 'p2',
        claim_text: 'Rosa Alvarez moved to Austin in June 2025',
        source_excerpt: 'My mother Rosa moved to Austin in June 2025.',
      },
      {
        ...baseRow,
        id: 'p3',
        claim_text: 'Marcus joined Vanguard Robotics as an engineer',
        source_excerpt: 'Marcus joined Vanguard Robotics as an engineer.',
      },
      {
        // Invalid fragment — queue never shows it, count must not either.
        ...baseRow,
        id: 'p4',
        claim_text: 'hi',
        source_excerpt: 'hi',
      },
    ];
    const selects: string[] = [];
    fromMock.mockImplementation((table: string) =>
      table === 'memory_proposals'
        ? chain({ data: rows }, selects)
        : chain({ data: [{ id: 'entity-rosa', primary_name: 'Rosa Alvarez' }] }, selects),
    );

    const { memoryReviewQueueService } = await import('./memoryReviewQueueService');
    const count = await memoryReviewQueueService.countPendingMRQ('user-1');
    const items = await memoryReviewQueueService.getPendingMRQ('user-1');

    expect(items).toHaveLength(2);
    expect(count).toBe(items.length);
    // Count path never select-*; pending payload path still does.
    expect(selects[0]).not.toBe('*');
    expect(selects[0]).toContain('claim_text');
    expect(selects).toContain('*');
  });
});
