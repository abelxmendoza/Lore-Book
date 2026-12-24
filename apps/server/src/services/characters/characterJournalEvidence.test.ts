import { describe, expect, it } from 'vitest';
import {
  isJournalEntryId,
  journalEvidenceMentions,
  provenanceFromJournalEvidence,
  type JournalEvidenceRef,
  type JournalEvidenceRow,
} from './characterJournalEvidence';
import { identityEvidenceFallbackFromCharacter } from './characterEvidenceDerivation';

/**
 * Synthetic Rosa-shaped record: a mother known through journal moments that
 * say "my mother" and never her name. Card counts 4 moments; provenance
 * edges and chat mentions are both empty. Info must not read 0 / no
 * messages for her.
 */
const ENTRY_1 = '11111111-1111-4111-8111-111111111111';
const ENTRY_2 = '22222222-2222-4222-8222-222222222222';
const ENTRY_3 = '33333333-3333-4333-8333-333333333333';

const refs: JournalEvidenceRef[] = [
  { id: `journal:${ENTRY_1}`, entry_id: ENTRY_1, date: '2025-06-01', summary: 'Moved in with my mother' },
  { id: `journal:${ENTRY_2}`, entry_id: ENTRY_2, date: '2025-07-01', summary: 'My mother cooked dinner' },
  { id: `journal:${ENTRY_3}`, entry_id: ENTRY_3, date: '2025-08-01', summary: 'Called my mother' },
  // Event-only moment: entry_id is a derived key, not a journal uuid.
  { id: 'event:evt-1', entry_id: 'event:evt-1', date: '2025-09-01', summary: 'Family dinner with my mother' },
  // Duplicate of the first moment arriving under another key.
  { id: 'dup', entry_id: ENTRY_1, date: '2025-06-01', summary: 'Moved in with my mother' },
];

const rowsById = new Map<string, JournalEvidenceRow>([
  [ENTRY_1, { id: ENTRY_1, content: 'In June I moved in with my mother.', summary: 'Moved in', created_at: '2025-06-01T12:00:00.000Z', date: '2025-06-01T12:00:00.000Z' }],
  [ENTRY_2, { id: ENTRY_2, content: 'My mother cooked dinner for us.', summary: null, created_at: '2025-07-01T12:00:00.000Z', date: '2025-07-01T12:00:00.000Z' }],
  [ENTRY_3, { id: ENTRY_3, content: null, summary: 'Called my mother', created_at: '2025-08-01T12:00:00.000Z', date: '2025-08-01T12:00:00.000Z' }],
]);

describe('isJournalEntryId', () => {
  it('accepts journal uuids and rejects derived moment keys', () => {
    expect(isJournalEntryId(ENTRY_1)).toBe(true);
    expect(isJournalEntryId('event:evt-1')).toBe(false);
    expect(isJournalEntryId(`journal:${ENTRY_1}`)).toBe(false);
    expect(isJournalEntryId('')).toBe(false);
    expect(isJournalEntryId(null)).toBe(false);
    expect(isJournalEntryId(undefined)).toBe(false);
  });
});

describe('provenanceFromJournalEvidence', () => {
  it('counts distinct journal moments so provenance matches the card', () => {
    const fallback = provenanceFromJournalEvidence({ refs, rowsById });
    expect(fallback.mentionCount).toBe(4);
    expect(fallback.sourceUtterances).toHaveLength(4);
    expect(fallback.sourceUtterances[0].content).toContain('moved in with my mother');
    // Event-only moment still contributes its summary as evidence text.
    expect(fallback.sourceUtterances[3].content).toContain('Family dinner');
    expect(fallback.firstMentionedAt).toContain('2025-06-01');
    expect(fallback.lastMentionedAt).toContain('2025-09-01');
  });

  it('still counts moments when journal rows failed to load', () => {
    const fallback = provenanceFromJournalEvidence({ refs });
    expect(fallback.mentionCount).toBe(4);
    expect(fallback.sourceUtterances).toHaveLength(4);
  });

  it('returns an honest zero with no evidence', () => {
    expect(provenanceFromJournalEvidence({ refs: [] })).toEqual({
      mentionCount: 0,
      firstMentionedAt: null,
      lastMentionedAt: null,
      sourceUtterances: [],
    });
  });
});

describe('journalEvidenceMentions', () => {
  it('surfaces journal moments as marked, non-chat mentions', () => {
    const mentions = journalEvidenceMentions({ refs, rowsById, characterName: 'Rosa Alvarez' });
    expect(mentions).toHaveLength(4);
    expect(mentions.every((mention) => mention.source === 'journal')).toBe(true);
    expect(mentions.every((mention) => mention.sessionTitle === 'From your journal')).toBe(true);
    expect(mentions.every((mention) => mention.sessionId.startsWith('journal:'))).toBe(true);
    // Newest first, matching chat-mention ordering.
    expect(mentions[0].content).toContain('Family dinner');
    expect(mentions[3].content).toContain('moved in with my mother');
  });

  it('returns nothing when there is no journal evidence', () => {
    expect(journalEvidenceMentions({ refs: [], characterName: 'Rosa Alvarez' })).toEqual([]);
  });
});

describe('identityEvidenceFallbackFromCharacter', () => {
  it('a mother row never falls back to mentioned_only / 0 / 0', () => {
    const fallback = identityEvidenceFallbackFromCharacter({
      character: {
        id: 'rosa-id',
        name: 'Rosa Alvarez',
        archetype: 'family',
        role: 'Mother',
        relationship_depth: 'mentioned_only',
        metadata: { relationship_to_user: 'mother', mention_count: 4 },
        associated_with_character_ids: ['self-id'],
        mentioned_by_character_ids: [],
      },
      rawMemoryCount: 0,
      rawRelationshipCount: 0,
    });
    expect(fallback.relationshipDepth).toBe('close');
    expect(fallback.memoryCount).toBe(4);
    expect(fallback.relationshipCount).toBe(1);
  });

  it('keeps raw counts when they are higher and invents nothing for a bare mention', () => {
    const fallback = identityEvidenceFallbackFromCharacter({
      character: {
        id: 'jamie-id',
        name: 'Jamie',
        relationship_depth: 'mentioned_only',
        metadata: {},
      },
      rawMemoryCount: 2,
      rawRelationshipCount: 1,
    });
    expect(fallback.relationshipDepth).toBe('mentioned_only');
    expect(fallback.memoryCount).toBe(2);
    expect(fallback.relationshipCount).toBe(1);
  });
});

describe('round10 provenance + mention merge', () => {
  it('partial provenance edges (2) merge up to the identity count (5), not freeze below it', async () => {
    const { mergeProvenanceEvidence } = await import('./characterJournalEvidence');
    const merged = mergeProvenanceEvidence({
      edgeMentionCount: 2,
      edgeFirstMentionedAt: '2025-06-01T00:00:00.000Z',
      edgeLastMentionedAt: '2025-07-01T00:00:00.000Z',
      journalFallback: provenanceFromJournalEvidence({ refs, rowsById }),
      identityMemoryCount: 5,
    });
    expect(merged.mentionCount).toBe(5);
    expect(merged.firstMentionedAt).toContain('2025-06-01');
    expect(merged.lastMentionedAt).toContain('2025-09-01');
    expect(merged.evidenceSource).toBe('journal');
  });

  it('chat mentions (2 named) merge with journal moments; same utterance counts once', async () => {
    const { mergeChatAndJournalMentions } = await import('./characterJournalEvidence');
    const chat = [
      {
        messageId: 'm1',
        sessionId: 's1',
        content: 'In June I moved in with my mother.',
        createdAt: '2025-06-01T12:00:00.000Z',
        source: 'chat' as const,
      },
      {
        messageId: 'm2',
        sessionId: 's1',
        content: 'Rosa moved to Austin last week.',
        createdAt: '2025-09-02T12:00:00.000Z',
        source: 'chat' as const,
      },
    ];
    const journal = journalEvidenceMentions({ refs, rowsById, characterName: 'Rosa Alvarez' });
    const merged = mergeChatAndJournalMentions(chat, journal);
    // 2 chat + 4 journal moments - 1 duplicate utterance (move-in) = 5.
    expect(merged).toHaveLength(5);
    expect(merged.filter((mention) => mention.source === 'chat')).toHaveLength(2);
    expect(merged[0].createdAt >= merged[merged.length - 1].createdAt).toBe(true);
  });
});
