import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../supabaseClient', () => ({
  supabaseAdmin: { from: vi.fn() },
}));

vi.mock('./characterIdentityLoader', () => ({
  loadCharacterIdentity: vi.fn(),
}));

vi.mock('../characterKnowledgeBaseService', () => ({
  getCharacterKnowledgeBase: vi.fn().mockResolvedValue({
    characterId: 'c1',
    name: 'Jamie',
    aliases: [],
    summary: null,
    identityMentions: [],
    profile: { relationshipToUser: 'friend', memoryCount: 0, timelineEventCount: 0, timelineEvents: [] },
    facts: [],
    knowledgeClaims: [],
    sceneCandidates: [],
    relatedEntities: [],
    conversationLinks: [],
    intelligence: { totalEvidenceItems: 0, lastUpdated: null, learningScore: 0 },
  }),
}));

vi.mock('./characterLoreProfileService', () => ({
  characterLoreProfileService: {
    compile: vi.fn().mockResolvedValue({
      characterId: 'c1',
      characterName: 'Jamie',
      generatedAt: new Date().toISOString(),
      skills: [],
      hobbies: [],
      interests: [],
      groups: [],
      people: [],
      loreSnippets: [],
      mentionOnly: false,
    }),
  },
}));

vi.mock('../conversationCentered/entityAttributeDetector', () => ({
  entityAttributeDetector: {
    getEntityAttributes: vi.fn().mockResolvedValue([
      { attributeType: 'occupation', attributeValue: 'engineer', confidence: 0.9 },
    ]),
  },
}));

vi.mock('../organizationService', () => ({
  organizationService: {
    getOrganizationsByCharacter: vi.fn().mockResolvedValue([{ id: 'org1', name: 'Northwind Labs' }]),
  },
}));

vi.mock('../conversationCentered/entityConversationLinkService', () => ({
  entityConversationLinkService: {
    getThreadsForEntity: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('../provenance/provenanceEdgeService', () => ({
  provenanceEdgeService: {
    getEntityProvenance: vi.fn().mockResolvedValue({
      sourceMessageIds: [],
      edges: [],
    }),
  },
}));

vi.mock('../familyTreeService', () => ({
  familyTreeService: {
    getCharacterFamilyTree: vi.fn().mockResolvedValue({ members: [], edges: [] }),
  },
}));

vi.mock('../chronologyV2/stitchedTimelineService', () => ({
  stitchedTimelineService: {
    getStitchedTimeline: vi.fn().mockResolvedValue({ items: [] }),
  },
}));

vi.mock('../characterEvidenceService', () => ({
  getCharacterEvidenceLocker: vi.fn().mockResolvedValue({ items: [] }),
}));

vi.mock('./characterRelationshipAuthorityService', () => ({
  getCurrentCharacterRelationship: vi.fn(),
}));

describe('getCharacterQuery', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    const { loadCharacterIdentity } = await import('./characterIdentityLoader');
    (loadCharacterIdentity as any).mockResolvedValue({
      id: 'c1',
      name: 'Jamie',
      alias: [],
      status: 'active',
      context_hooks: [],
      ontology_tags: [],
      tags: [],
      metadata: {},
      associated_with_character_ids: [],
      mentioned_by_character_ids: [],
      memory_count: 0,
      relationship_count: 0,
      relationships: [],
      shared_memories: [],
    });

    const { supabaseAdmin } = await import('../supabaseClient');
    (supabaseAdmin as any).from = vi.fn(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
            in: () => ({
              order: () => Promise.resolve({ data: [], error: null }),
            }),
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
            single: () => Promise.resolve({ data: null, error: null }),
          }),
          in: () => Promise.resolve({ data: [], error: null }),
          ilike: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
            limit: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      }),
    }));
  });

  it('returns core sections by default', async () => {
    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'c1');
    expect(query).not.toBeNull();
    expect(query!.characterId).toBe('c1');
    expect(query!.sections.identity?.name).toBe('Jamie');
    expect(query!.sections.attributes?.current.length).toBeGreaterThan(0);
    expect(query!.sections.lore).toBeTruthy();
    expect(query!.sections.knowledge).toBeTruthy();
    expect(query!.sections.organizations).toEqual([{ id: 'org1', name: 'Northwind Labs' }]);
    expect(query!.sections.family).toBeUndefined();
  });

  it('loads lazy family section when requested', async () => {
    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'c1', { sections: 'identity,family' });
    expect(query!.sections.identity).toBeTruthy();
    expect(query!.sections.family).toEqual({ members: [], edges: [] });
    expect(query!.sections.lore).toBeUndefined();
  });

  it('returns the authority-aware current relationship projection per counterpart, not the raw cache row', async () => {
    const { supabaseAdmin } = await import('../supabaseClient');
    (supabaseAdmin as any).from = vi.fn((table: string) => {
      if (table === 'character_relationships') {
        return {
          select: () => ({
            eq: () => ({
              or: () =>
                Promise.resolve({
                  data: [{ source_character_id: 'c1', target_character_id: 'jordan-id' }],
                  error: null,
                }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }),
              in: () => ({ order: () => Promise.resolve({ data: [], error: null }) }),
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
              single: () => Promise.resolve({ data: null, error: null }),
            }),
            in: () => Promise.resolve({ data: [], error: null }),
            ilike: () => ({
              order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }),
              limit: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }),
            }),
            order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }),
          }),
        }),
      };
    });

    const { getCurrentCharacterRelationship } = await import('./characterRelationshipAuthorityService');
    (getCurrentCharacterRelationship as any).mockResolvedValue({
      current: { type: 'estranged', status: 'inactive', authority: 'USER_EXPLICIT', changedAt: '2026-08-01T00:00:00Z', confidence: null, evidenceIds: [], isMigratedBaseline: false },
      history: [{ toRelationshipType: 'friend', toStatus: 'active' }],
      correctedAssertions: [],
      unresolvedConflicts: [],
    });

    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'c1', { sections: 'identity,relationships' });

    expect(query!.sections.relationships?.['jordan-id']?.current?.type).toBe('estranged');
    expect(query!.sections.relationships?.['jordan-id']?.history).toHaveLength(1);
    expect(getCurrentCharacterRelationship).toHaveBeenCalledWith('user-1', 'c1', 'jordan-id');
  });

  it('loads timelines from character-scoped stitched chronology, not character_timeline_events', async () => {
    const { stitchedTimelineService } = await import('../chronologyV2/stitchedTimelineService');
    (stitchedTimelineService.getStitchedTimeline as any).mockResolvedValue({
      items: [
        {
          id: 'event:evt-vanguard',
          kind: 'event',
          sourceId: 'evt-vanguard',
          sourceIds: ['evt-vanguard'],
          sourceKind: 'resolved_event',
          sourceType: 'resolved_event',
          sortTime: '2026-06-01T12:00:00.000Z',
          userSortIndex: null,
          title: 'Vanguard Robotics demo',
          body: 'Marcus presented MemoVault.',
          userPresence: 'attended',
        },
      ],
    });

    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'c1', { sections: 'identity,timelines' });

    expect(stitchedTimelineService.getStitchedTimeline).toHaveBeenCalledWith('user-1', {
      scope_type: 'global',
      character_id: 'c1',
    });
    expect(query!.sections.timelines?.sharedExperiences).toEqual([
      expect.objectContaining({
        id: 'event:evt-vanguard',
        eventId: 'evt-vanguard',
        sourceId: 'evt-vanguard',
        eventTitle: 'Vanguard Robotics demo',
        userWasPresent: true,
      }),
    ]);
    expect(query!.sections.timelines?.lore).toEqual([]);
  });

  it('keeps character timelines empty when stitched chronology has no matches', async () => {
    const { stitchedTimelineService } = await import('../chronologyV2/stitchedTimelineService');
    (stitchedTimelineService.getStitchedTimeline as any).mockResolvedValue({ items: [] });

    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'c1', { sections: 'identity,timelines' });

    expect(query!.sections.timelines?.sharedExperiences).toEqual([]);
    expect(query!.sections.timelines?.lore).toEqual([]);
    expect(query!.sections.timelines?.summary).toEqual({
      sharedCount: 0,
      loreCount: 0,
      recent: [],
    });
  });
  it('Info parity: journal evidence backs provenance + chat mentions when chat never names her', async () => {
    // Synthetic mother known only through journal moments ("my mother"):
    // provenance_edges empty, chat sweep empty, card counts 4 moments.
    const entryIds = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ];
    const { loadCharacterIdentity } = await import('./characterIdentityLoader');
    (loadCharacterIdentity as any).mockResolvedValue({
      id: 'rosa-id',
      name: 'Rosa Alvarez',
      alias: [],
      status: 'active',
      archetype: 'family',
      role: 'Mother',
      relationship_depth: 'close',
      context_hooks: [],
      ontology_tags: [],
      tags: [],
      metadata: { relationship_to_user: 'mother', mention_count: 4 },
      associated_with_character_ids: [],
      mentioned_by_character_ids: [],
      memory_count: 4,
      relationship_count: 1,
      relationships: [],
      shared_memories: [
        ...entryIds.map((entryId, i) => ({
          id: `journal:${entryId}`,
          entry_id: entryId,
          date: `2025-0${6 + i}-01`,
          summary: 'Moment with my mother',
        })),
        {
          id: 'event:evt-1',
          entry_id: 'event:evt-1',
          date: '2025-09-01',
          summary: 'Family dinner with my mother',
        },
      ],
    });

    const selects: Array<[string, string]> = [];
    const journalRows = entryIds.map((id, i) => ({
      id,
      date: `2025-0${6 + i}-01T12:00:00.000Z`,
      created_at: `2025-0${6 + i}-01T12:00:00.000Z`,
      content: `Journal moment ${i + 1} with my mother.`,
      summary: 'Moment with my mother',
      tags: [],
      source: 'journal',
      metadata: {},
    }));
    const { supabaseAdmin } = await import('../supabaseClient');
    (supabaseAdmin as any).from = vi.fn((table: string) => {
      const result =
        table === 'journal_entries'
          ? { data: journalRows, error: null }
          : { data: [], error: null };
      const chain: any = {
        select: (cols: string) => {
          selects.push([table, cols]);
          return chain;
        },
        eq: () => chain,
        in: () => chain,
        ilike: () => chain,
        order: () => chain,
        limit: () => chain,
        not: () => chain,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        single: () => Promise.resolve({ data: null, error: null }),
        then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    });

    const { getCharacterQuery } = await import('./characterQueryService');
    const query = await getCharacterQuery('user-1', 'rosa-id', {
      sections: 'identity,memories,provenance,chatMentions',
    });

    expect(query).not.toBeNull();
    // journal_entries has no title column; selecting it zeroed hydration.
    for (const [table, cols] of selects) {
      if (table === 'journal_entries') {
        expect(cols).not.toMatch(/(^|,)\s*title\s*(,|$)/);
      }
      if (table === 'utterances') {
        expect(cols).not.toMatch(/(^|,)\s*content\s*(,|$)/);
      }
    }
    // Memories hydrate despite the event-only moment key in the batch.
    expect(query!.sections.memories).toHaveLength(4);
    expect(query!.sections.memories?.[0].content).toContain('with my mother');
    // Provenance matches the card count instead of reporting 0 mentions.
    expect(query!.sections.provenance?.mentionCount).toBe(4);
    expect(query!.sections.provenance?.evidenceSource).toBe('journal');
    expect(
      (query!.sections.provenance?.sourceUtterances as unknown[]).length,
    ).toBe(4);
    // Chat mentions fall back to journal evidence, marked as journal.
    expect(query!.sections.chatMentions).toHaveLength(4);
    expect(
      query!.sections.chatMentions?.every((mention) => mention.source === 'journal'),
    ).toBe(true);
  });

});

describe('round11 dedupeTraceableMemories', () => {
  it('counts journal/event twins once and drops textless phantoms', async () => {
    const { dedupeTraceableMemories } = await import('./characterQueryService');
    const cards = dedupeTraceableMemories([
      {
        id: 'journal:entry-move-in',
        entry_id: 'entry-move-in',
        date: '2025-06-15',
        summary: 'Moved in with my mother',
        canonical_moment_id: 'entry-move-in',
        source_kind: 'journal_entry',
        source_id: 'entry-move-in',
        source_ids: ['entry-move-in', 'event-move-in'],
      },
      {
        id: 'event:event-move-in',
        entry_id: 'event:event-move-in',
        date: '2025-06-15',
        summary: 'Moved in with my mother',
        canonicalEventId: 'event-move-in',
        source_kind: 'resolved_event',
        source_id: 'event-move-in',
        source_ids: ['event-move-in'],
      },
      { id: 'memory:phantom', entry_id: 'memory:phantom', date: '' },
      {
        id: 'journal:entry-austin',
        entry_id: 'entry-austin',
        date: '2025-09-01',
        summary: 'Rosa moved to Austin',
        source_ids: ['entry-austin'],
      },
    ]);
    expect(cards.map((card) => card.entry_id)).toEqual(['entry-move-in', 'entry-austin']);
  });
});
