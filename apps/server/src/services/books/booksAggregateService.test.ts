import { beforeEach, describe, expect, it, vi } from 'vitest';

const fromMock = vi.fn();
const getPrimaryAffiliationsMock = vi.fn();
const loadRosterEvidenceMock = vi.fn();

vi.mock('../supabaseClient', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => fromMock(...args) },
}));
vi.mock('../organizationService', () => ({
  organizationService: {
    getPrimaryAffiliationsByCharacterIds: (...args: unknown[]) =>
      getPrimaryAffiliationsMock(...args),
  },
}));
vi.mock('../characters/characterEvidenceLoader', () => ({
  loadRosterCharacterEvidence: (...args: unknown[]) => loadRosterEvidenceMock(...args),
}));
// Unrelated aggregate dependencies — keep their import graphs out of this test.
vi.mock('../familyTreeService', () => ({ familyTreeService: {} }));
vi.mock('../kinship/familyGraphService', () => ({ familyGraphService: {} }));
vi.mock('../kinship/familySurnameSuggestionService', () => ({
  familySurnameSuggestionService: {},
}));
vi.mock('../kinship/householdService', () => ({ householdService: {} }));
vi.mock('../locationService', () => ({ locationService: {} }));
vi.mock('../projects/projectSuggestionService', () => ({ projectSuggestionService: {} }));
vi.mock('../projectService', () => ({ projectService: {} }));
vi.mock('../skills/skillService', () => ({ skillService: {} }));
vi.mock('../skills/skillSuggestionService', () => ({ skillSuggestionService: {} }));

function chain(result: { data?: unknown; count?: number; error?: unknown }) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'or', 'order', 'limit']) {
    builder[method] = () => builder;
  }
  builder.then = (
    resolve: (value: unknown) => unknown,
    reject: (error: unknown) => unknown,
  ) =>
    Promise.resolve({ data: result.data ?? null, count: result.count ?? 0, error: result.error ?? null }).then(
      resolve,
      reject,
    );
  return builder;
}

describe('loadCharactersBook round10 card evidence', () => {
  beforeEach(() => {
    fromMock.mockReset();
    getPrimaryAffiliationsMock.mockReset().mockResolvedValue({});
    loadRosterEvidenceMock.mockReset();
  });

  it('card renders derived close / 5, not the raw mentioned_only / stamped row', async () => {
    const rosaRow = {
      id: 'char-rosa',
      name: 'Rosa Alvarez',
      archetype: 'family',
      role: 'Mother',
      relationship_depth: 'mentioned_only',
      memory_count: 4,
      relationship_count: 7,
      importance_score: 40,
      status: 'active',
      metadata: { relationship_to_user: 'mother', mention_count: 4 },
      updated_at: '2025-09-01T00:00:00.000Z',
    };
    fromMock.mockImplementation((table: string) =>
      table === 'characters' ? chain({ data: [rosaRow], count: 1 }) : chain({ count: 0 }),
    );
    loadRosterEvidenceMock.mockResolvedValue(
      new Map([
        [
          'char-rosa',
          {
            relationshipDepth: 'close',
            memoryCount: 5,
            mentionCount: 5,
            directMemoryCount: 2,
            knowledgeCount: 3,
            connectionIds: ['char-self'],
            connectionCount: 1,
            momentCount: 2,
            perceptionCount: 0,
            evidenceBreakdown: { moments: 2, facts: 3, perceptions: 0, directMemories: 2, stampedFloor: 4, canonicalEventFloor: 0, rawMemoryFloor: 0, derivedEvidence: 5, total: 5 },
            memoryCountBasis: 'distinct_evidence',
            moments: [
              {
                key: 'journal:entry-move-in',
                entryId: 'entry-move-in',
                date: '2025-06-15',
                title: 'Moved in with my mother',
                summary: 'In June 2025 I moved in with my mother.',
                peopleRefs: ['char-rosa'],
              },
            ],
          },
        ],
      ]),
    );

    const { loadCharactersBook } = await import('./booksAggregateService');
    const book = await loadCharactersBook('user-1');
    const rosa = book.characters[0] as Record<string, unknown>;
    expect(rosa.relationship_depth).toBe('close');
    expect(rosa.memory_count).toBe(5);
    expect(rosa.mention_count).toBe(5);
    expect(rosa.knowledge_count).toBe(3);
    // Round 11: stored relationship_count floor (7) and stamped
    // metadata.mention_count (4) never override the derived set/count.
    expect(rosa.relationship_count).toBe(1);
    expect(rosa.connection_count).toBe(1);
    expect(rosa.moment_count).toBe(2);
    expect(rosa.memory_count_basis).toBe('distinct_evidence');
    expect((rosa.metadata as Record<string, unknown>).mention_count).toBe(5);
    expect((rosa.shared_memories as unknown[]).length).toBe(1);
    expect((rosa.shared_memories as Array<Record<string, unknown>>)[0]).toMatchObject({
      canonical_moment_id: 'entry-move-in',
      source_kind: 'journal_entry',
      source_ids: ['entry-move-in'],
    });
  });
});

describe('isVisibleCharacter — sweep approvals reflect in People', () => {
  it('hides metadata-only archive and retype approvals', async () => {
    const { isVisibleCharacter } = await import('./booksAggregateService');
    expect(
      isVisibleCharacter({ name: 'Jamie Rivera', status: 'active', metadata: {} }),
    ).toBe(true);
    expect(
      isVisibleCharacter({
        name: 'In December',
        status: 'active',
        metadata: { archived: true, lifecycle_status: 'archived' },
      }),
    ).toBe(false);
    expect(
      isVisibleCharacter({
        name: 'Northwind Signal',
        status: 'active',
        metadata: { entity_type: 'organization' },
      }),
    ).toBe(false);
    expect(
      isVisibleCharacter({ name: 'Northwind Signal', status: 'reclassified', metadata: {} }),
    ).toBe(false);
  });
});
