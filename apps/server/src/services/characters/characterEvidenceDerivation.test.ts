import { describe, expect, it } from 'vitest';

import {
  deriveCharacterEvidence,
  findSelfCharacter,
  journalMentionRefs,
  resolvePersonRefs,
  type EvidenceCharacter,
} from './characterEvidenceDerivation';

const self: EvidenceCharacter = {
  id: 'char-self',
  name: 'Me',
  metadata: { is_self: true, is_user: true },
};
const mother: EvidenceCharacter = {
  id: 'char-elena',
  name: 'Elena',
  archetype: 'family',
  relationship_depth: 'mentioned_only',
  metadata: { relationship_to_user: 'mother', kinship_label: 'Mother' },
};
const friend: EvidenceCharacter = {
  id: 'char-marcus',
  name: 'Marcus',
  archetype: 'friend',
  metadata: { relationship_to_user: 'friend' },
};
const mentioned: EvidenceCharacter = {
  id: 'char-jamie',
  name: 'Jamie',
  relationship_depth: 'mentioned_only',
  metadata: {},
};

describe('resolvePersonRefs', () => {
  it('resolves ids, unique names, and reserved self words to the self card', () => {
    const characters = [self, mother, friend];
    expect(resolvePersonRefs(['char-elena', 'Marcus', 'Me', 'you'], characters)).toEqual([
      'char-elena',
      'char-marcus',
      'char-self',
    ]);
  });

  it('never attributes "Me" to a distinct card named Me, and never guesses ambiguous names', () => {
    const distinctMe: EvidenceCharacter = {
      id: 'char-distinct-me',
      name: 'Me',
      metadata: { distinct_from_self: true },
    };
    const otherElena: EvidenceCharacter = { id: 'char-elena-2', name: 'Elena', metadata: {} };
    const characters = [self, distinctMe, mother, otherElena];
    expect(findSelfCharacter(characters)?.id).toBe('char-self');
    expect(resolvePersonRefs(['Me'], characters)).toEqual(['char-self']);
    expect(resolvePersonRefs(['Elena'], characters)).toEqual([]);
    expect(resolvePersonRefs(['char-elena'], characters)).toEqual(['char-elena']);
  });

  it('resolves "Me" to nobody when there is no self card', () => {
    const distinctMe: EvidenceCharacter = {
      id: 'char-distinct-me',
      name: 'Me',
      metadata: { distinct_from_self: true },
    };
    expect(resolvePersonRefs(['Me'], [distinctMe, mother])).toEqual([]);
  });
});

describe('deriveCharacterEvidence', () => {
  it('counts a move-in moment for a kinship-stamped person with no memory/fact/relationship rows', () => {
    const derived = deriveCharacterEvidence({
      characters: [self, mother, mentioned],
      moments: [
        {
          key: 'journal:entry-move-in',
          peopleRefs: ['Me', 'Elena'],
          title: 'Elena moved in',
          entryId: 'entry-move-in',
        },
        {
          // Same moment arriving again as a resolved event counts once.
          key: 'event:event-move-in',
          dedupeKey: 'journal:entry-move-in',
          peopleRefs: ['char-self', 'char-elena'],
          title: 'Elena moved in',
          entryId: 'entry-move-in',
        },
      ],
    });

    const elena = derived.get('char-elena')!;
    expect(elena.memoryCount).toBe(1);
    expect(elena.directMemoryCount).toBe(1);
    expect(elena.moments).toHaveLength(1);
    expect(elena.connectionIds).toEqual(['char-self']);
    expect(derived.get('char-self')!.connectionIds).toContain('char-elena');
    // Mentioned-only with no evidence stays at zero.
    expect(derived.get('char-jamie')).toMatchObject({
      memoryCount: 0,
      directMemoryCount: 0,
      connectionIds: [],
    });
  });

  it('connects real relationship evidence to the user without a relationship row', () => {
    const derived = deriveCharacterEvidence({ characters: [self, friend, mentioned] });
    expect(derived.get('char-marcus')!.connectionIds).toEqual(['char-self']);
    expect(derived.get('char-jamie')!.connectionIds).toEqual([]);
  });

  it('counts distinct evidence sources, not the same moment three ways', () => {
    const derived = deriveCharacterEvidence({
      characters: [self, mother],
      memoryLinks: [{ character_id: 'char-elena', journal_entry_id: 'entry-1' }],
      moments: [
        { key: 'journal:entry-1', peopleRefs: ['Elena'], entryId: 'entry-1' },
        { key: 'event:event-1', peopleRefs: ['Elena', 'Me'] },
      ],
      factCharacterIds: ['char-elena'],
    });
    const elena = derived.get('char-elena')!;
    expect(elena.directMemoryCount).toBe(1);
    expect(elena.memoryCount).toBe(3);
    expect(elena.knowledgeCount).toBe(1);
  });
});

describe('round6 journalMentionRefs', () => {
  it('unique name in journal text counts as her memory; ambiguous does not', () => {
    const rosa={id:'rosa',name:'Rosa',metadata:{}};
    expect(journalMentionRefs('My mother Rosa moved to Austin in June 2025.',[rosa])).toEqual(['rosa']);
    expect(journalMentionRefs('Rosa moved.',[rosa,{id:'rosa2',name:'Rosa',metadata:{}}])).toEqual([]);
    expect(journalMentionRefs('Rosalind moved.',[rosa])).toEqual([]);
  });
});

describe('round8 journal text linking + detail evidence', () => {
  it('unique first name links when the card carries a full name', () => {
    const elenaFull = { id: 'char-elena-full', name: 'Elena Alvarez', metadata: {} };
    expect(journalMentionRefs('Elena moved in during June 2025.', [self, elenaFull])).toEqual([
      'char-elena-full',
    ]);
    const otherElena = { id: 'char-elena-other', name: 'Elena Brooks', metadata: {} };
    expect(journalMentionRefs('Elena moved in.', [elenaFull, otherElena])).toEqual([]);
  });

  it('"moved in with my mother" links the unique mother; two mothers link nobody', () => {
    expect(
      journalMentionRefs('In June 2025 I moved in with my mother.', [self, mother, friend]),
    ).toEqual(['char-elena']);
    const stepmother = {
      id: 'char-stepmother',
      name: 'Priya',
      metadata: { relationship_to_user: 'mother', kinship_label: 'Stepmother' },
    };
    expect(
      journalMentionRefs('I moved in with my mother.', [self, mother, stepmother]),
    ).toEqual([]);
  });

  it('detail evidence: mother/family + move-in journal + facts, zero character_memories', async () => {
    const { deriveCharacterDetailEvidence } = await import('./characterEvidenceDerivation');
    const detail = deriveCharacterDetailEvidence({
      character: {
        ...mother,
        summary: 'Elena is my mother.',
        metadata: { kinship_label: 'Mother', relationship_to_user: 'mother' },
      },
      characters: [self, mother, friend],
      journalEntries: [
        {
          id: 'entry-move-in-2025-06',
          summary: 'Moved in with my mother',
          content: 'In June 2025 I moved in with my mother Elena.',
          metadata: {},
          date: '2025-06-15',
          created_at: '2025-06-15T00:00:00.000Z',
        },
      ],
      facts: [
        { fact: 'Elena is my mother', category: 'family', status: 'active' },
        { fact: 'Elena lives in Austin', category: 'location', status: 'active' },
        { fact: 'Retracted claim', category: 'family', status: 'contradicted' },
      ],
      memoryLinks: [],
      relationshipPairs: [],
    });
    expect(detail.relationshipDepth).toBe('close');
    expect(detail.directMemoryCount).toBe(1);
    expect(detail.memoryCount).toBe(3);
    expect(detail.knowledgeCount).toBe(2);
    expect(detail.moments).toHaveLength(1);
    expect(detail.moments[0]?.entryId).toBe('entry-move-in-2025-06');
    expect(detail.connectionIds).toContain('char-self');
  });

  it('detail evidence: journal character_ids link without any text mention', async () => {
    const { deriveCharacterDetailEvidence } = await import('./characterEvidenceDerivation');
    const detail = deriveCharacterDetailEvidence({
      character: mother,
      characters: [self, mother],
      journalEntries: [
        {
          id: 'entry-linked',
          summary: 'A quiet weekend',
          content: 'Cooked together.',
          metadata: { character_ids: ['char-elena', 'Me'] },
          date: '2025-06-20',
        },
      ],
    });
    expect(detail.relationshipDepth).toBe('close');
    expect(detail.directMemoryCount).toBe(1);
    expect(detail.moments[0]?.entryId).toBe('entry-linked');
  });
});

describe('round10 roster evidence — one count/depth for card, list, Info', () => {
  it('Rosa: mentioned_only seed + stamped 4, 2 moments + 3 facts derives close / 5 everywhere', async () => {
    const { deriveRosterCharacterEvidence, deriveCharacterDetailEvidence } = await import(
      './characterEvidenceDerivation'
    );
    const rosa: EvidenceCharacter = {
      id: 'char-rosa',
      name: 'Rosa Alvarez',
      archetype: 'family',
      role: 'Mother',
      relationship_depth: 'mentioned_only',
      metadata: { relationship_to_user: 'mother', kinship_label: 'Mother', mention_count: 4 },
    };
    const journalEntries = [
      {
        id: 'entry-move-in',
        summary: 'Moved in with my mother',
        content: 'In June 2025 I moved in with my mother.',
        metadata: {},
        date: '2025-06-15',
      },
      {
        id: 'entry-austin',
        summary: 'Rosa moved to Austin',
        content: 'My mother Rosa moved to Austin.',
        metadata: {},
        date: '2025-09-01',
      },
    ];
    const facts = [
      { entity_id: 'char-rosa', fact: 'Rosa is my mother', category: 'family', status: 'active' },
      { entity_id: 'char-rosa', fact: 'Rosa lives in Austin', category: 'location', status: 'active' },
      { entity_id: 'char-rosa', fact: 'Rosa cooks on Sundays', category: 'habit', status: 'active' },
      { entity_id: 'char-rosa', fact: 'Retracted', category: 'family', status: 'retracted' },
    ];
    const roster = deriveRosterCharacterEvidence({
      characters: [self, rosa],
      journalEntries,
      facts,
    }).get('char-rosa')!;
    // Card, list, and Info all render this object: depth close, one count.
    expect(roster.relationshipDepth).toBe('close');
    expect(roster.memoryCount).toBe(5);
    expect(roster.mentionCount).toBe(5);
    expect(roster.moments).toHaveLength(2);
    expect(roster.knowledgeCount).toBe(3);
    expect(roster.connectionIds).toContain('char-self');

    const detail = deriveCharacterDetailEvidence({
      character: rosa,
      characters: [self, rosa],
      journalEntries,
      facts: facts.map(({ entity_id: _entityId, ...fact }) => fact),
    });
    expect(detail.relationshipDepth).toBe(roster.relationshipDepth);
    expect(detail.memoryCount).toBe(roster.memoryCount);
  });

  it('stamped/raw/canonical counts floor the derived count, never split it', async () => {
    const { deriveRosterCharacterEvidence } = await import('./characterEvidenceDerivation');
    const jamie: EvidenceCharacter = {
      id: 'char-jamie-2',
      name: 'Jamie',
      relationship_depth: 'mentioned_only',
      metadata: { mention_count: 4 },
    };
    const derived = deriveRosterCharacterEvidence({
      characters: [self, jamie],
      journalEntries: [
        { id: 'e1', summary: 'Coffee with Jamie', content: 'Coffee with Jamie.', metadata: {}, date: '2025-01-01' },
      ],
      canonicalEventCounts: { 'char-jamie-2': 3 },
      rawMemoryCounts: { 'char-jamie-2': 2 },
    }).get('char-jamie-2')!;
    expect(derived.memoryCount).toBe(4);
    expect(derived.mentionCount).toBe(4);
    expect(derived.relationshipDepth).toBe('mentioned_only');
  });
});
