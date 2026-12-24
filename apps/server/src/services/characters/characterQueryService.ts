/**
 * Sectioned Character Query — single read model for modals, cards, timelines,
 * and chat working-memory assembly. Soft-fails per section.
 */
import { logger } from '../../logger';
import { getCharacterKnowledgeBase } from '../characterKnowledgeBaseService';
import { entityAttributeDetector } from '../conversationCentered/entityAttributeDetector';
import { getCharacterEvidenceLocker } from '../characterEvidenceService';
import { familyTreeService } from '../familyTreeService';
import { organizationService } from '../organizationService';
import { supabaseAdmin } from '../supabaseClient';
import { characterLoreProfileService } from './characterLoreProfileService';
import {
  loadCharacterIdentity,
  type CharacterIdentity,
  type CharacterSharedMemoryRef,
} from './characterIdentityLoader';
import { loadCharacterChatMentions, type CharacterChatMention } from './characterChatMentions';
import {
  isJournalEntryId,
  journalEvidenceMentions,
  mergeChatAndJournalMentions,
  mergeProvenanceEvidence,
  provenanceFromJournalEvidence,
  type JournalEvidenceRow,
} from './characterJournalEvidence';
import {
  getCurrentCharacterRelationship,
  type RelationshipProjection,
} from './characterRelationshipAuthorityService';
import { stitchedTimelineService } from '../chronologyV2/stitchedTimelineService';
import { stitchedItemsToCharacterTimelines } from './stitchedItemsToCharacterTimelines';

export const CHARACTER_QUERY_SECTIONS = [
  'identity',
  'attributes',
  'lore',
  'knowledge',
  'organizations',
  'memories',
  'chatMentions',
  'provenance',
  'relationships',
  'family',
  'timelines',
  'media',
  'evidence',
  'dynamics',
] as const;

export type CharacterQuerySection = (typeof CHARACTER_QUERY_SECTIONS)[number];

export const CHARACTER_QUERY_CORE_SECTIONS: CharacterQuerySection[] = [
  'identity',
  'attributes',
  'lore',
  'knowledge',
  'organizations',
  'memories',
  'chatMentions',
  'provenance',
  'relationships',
];

export type { CharacterChatMention };

export type HydratedMemoryCard = CharacterSharedMemoryRef & {
  title?: string | null;
  content?: string | null;
  tags?: string[];
  source?: string | null;
};

export type CharacterQuery = {
  characterId: string;
  subject: 'self' | 'other';
  generatedAt: string;
  sections: {
    identity?: CharacterIdentity;
    attributes?: {
      current: Array<Record<string, unknown>>;
      history?: Array<Record<string, unknown>>;
    };
    lore?: Awaited<ReturnType<typeof characterLoreProfileService.compile>>;
    knowledge?: NonNullable<Awaited<ReturnType<typeof getCharacterKnowledgeBase>>>;
    organizations?: Array<Record<string, unknown>>;
    memories?: HydratedMemoryCard[];
    chatMentions?: CharacterChatMention[];
    provenance?: Record<string, unknown>;
    relationships?: Record<string, RelationshipProjection>;
    family?: Record<string, unknown>;
    timelines?: {
      sharedExperiences: Array<Record<string, unknown>>;
      lore: Array<Record<string, unknown>>;
      summary?: { sharedCount: number; loreCount: number; recent: Array<Record<string, unknown>> };
    };
    media?: Array<Record<string, unknown>>;
    evidence?: Record<string, unknown>;
    dynamics?: Record<string, unknown>;
  };
  partialErrors?: Record<string, string>;
};

function parseSections(raw?: string | string[] | null): CharacterQuerySection[] {
  if (!raw) return [...CHARACTER_QUERY_CORE_SECTIONS];
  const parts = (Array.isArray(raw) ? raw.join(',') : raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.includes('core')) {
    return [...CHARACTER_QUERY_CORE_SECTIONS];
  }
  if (parts.includes('all')) {
    return [...CHARACTER_QUERY_SECTIONS];
  }
  const allowed = new Set<string>(CHARACTER_QUERY_SECTIONS);
  const out: CharacterQuerySection[] = [];
  for (const part of parts) {
    if (allowed.has(part)) out.push(part as CharacterQuerySection);
  }
  return out.length > 0 ? out : [...CHARACTER_QUERY_CORE_SECTIONS];
}

/**
 * Round 11: Compile/memories moments must be traceable and counted once.
 * Drop cards with no text at all (phantom), and dedupe journal/event
 * twins by source-alias overlap (entry_id, canonical_moment_id,
 * source_ids, canonicalEventId) instead of by surface-specific key.
 */
export function dedupeTraceableMemories(cards: HydratedMemoryCard[]): HydratedMemoryCard[] {
  const seen = new Set<string>();
  const out: HydratedMemoryCard[] = [];
  for (const card of cards) {
    const text = `${card.title ?? ''} ${card.summary ?? ''} ${card.content ?? ''}`.trim();
    if (!text) continue;
    const aliases = [
      card.entry_id,
      card.canonical_moment_id,
      card.source_id,
      card.canonicalEventId,
      ...(card.source_ids ?? []),
    ].filter((id): id is string => typeof id === 'string' && id.length > 0);
    if (aliases.some((alias) => seen.has(alias))) continue;
    for (const alias of aliases) seen.add(alias);
    out.push(card);
  }
  return out;
}

async function hydrateMemories(
  userId: string,
  refs: CharacterSharedMemoryRef[],
): Promise<HydratedMemoryCard[]> {
  // Derived event-only moments carry `event:<id>` keys as entry_id; feeding
  // those to a uuid column rejects the whole batch query (and the clocks
  // query), silently emptying every hydrated memory. Journal rows only.
  const entryIds = [
    ...new Set(refs.map((r) => r.entry_id).filter((id) => isJournalEntryId(id))),
  ];
  if (entryIds.length === 0) {
    return dedupeTraceableMemories(refs.map((r) => ({ ...r })));
  }

  const [{ resolveJournalEntryClocks }, { data: entries, error: entriesError }] = await Promise.all([
    import('../temporal/journalMemoryTemporalLoader'),
    supabaseAdmin
      .from('journal_entries')
      // journal_entries has no `title` column — selecting it errored the
      // whole query and every memory card lost its content. Summary is
      // the title-shaped field this table actually carries.
      .select('id, date, created_at, content, summary, tags, source, metadata')
      .eq('user_id', userId)
      .in('id', entryIds),
  ]);

  if (entriesError) {
    logger.error(
      { err: entriesError, entryCount: entryIds.length },
      'character memories hydration query failed — cards degraded to refs',
    );
  }
  const clocks = await resolveJournalEntryClocks(userId, entryIds);
  const byId = new Map((entries ?? []).map((e) => [e.id, e]));
  return dedupeTraceableMemories(refs.map((ref) => {
    const entry = byId.get(ref.entry_id);
    const resolved = clocks.get(ref.entry_id);
    if (!entry) {
      return {
        ...ref,
        date: resolved ? (resolved.occurredAt ?? '') : '',
        occurredAt: resolved?.occurredAt ?? null,
        mentionedAt: resolved?.mentionedAt ?? ref.mentionedAt ?? null,
        recordedAt: resolved?.recordedAt ?? ref.recordedAt ?? null,
        occurrenceStatus: resolved?.occurrenceStatus ?? 'unresolved',
        canonicalEventId: resolved?.canonicalEventId ?? ref.canonicalEventId ?? null,
      };
    }
    return {
      ...ref,
      title: typeof entry.summary === 'string' ? entry.summary : null,
      content: typeof entry.content === 'string' ? entry.content : null,
      summary: ref.summary ?? (typeof entry.summary === 'string' ? entry.summary : undefined),
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      source: typeof entry.source === 'string' ? entry.source : null,
      date: resolved?.occurredAt ?? '',
      occurredAt: resolved?.occurredAt ?? null,
      mentionedAt: resolved?.mentionedAt ?? null,
      recordedAt: resolved?.recordedAt ?? (typeof entry.created_at === 'string' ? entry.created_at : null),
      occurrenceStatus: resolved?.occurrenceStatus ?? 'unresolved',
      canonicalEventId: resolved?.canonicalEventId ?? null,
      canonical_moment_id: ref.canonical_moment_id ?? ref.entry_id,
      source_kind: ref.source_kind ?? 'journal_entry',
      source_id: ref.source_id ?? ref.entry_id,
      source_ids: [
        ...new Set([
          ...(ref.source_ids ?? []),
          ref.entry_id,
          ...(resolved?.canonicalEventId ? [resolved.canonicalEventId] : []),
        ]),
      ],
    };
  }));
}

async function loadJournalEvidenceRows(
  userId: string,
  refs: CharacterIdentity['shared_memories'],
): Promise<Map<string, JournalEvidenceRow>> {
  const entryIds = [
    ...new Set(refs.map((ref) => ref.entry_id).filter((id) => isJournalEntryId(id))),
  ];
  if (entryIds.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from('journal_entries')
    .select('id, content, summary, created_at, date')
    .eq('user_id', userId)
    .in('id', entryIds.slice(0, 50));
  if (error) {
    logger.error(
      { err: error, entryCount: entryIds.length },
      'journal evidence rows query failed — fallback degraded to ref summaries',
    );
    return new Map();
  }
  return new Map((data ?? []).map((row) => [row.id as string, row as JournalEvidenceRow]));
}

async function loadProvenanceSummary(
  userId: string,
  characterId: string,
  identity?: CharacterIdentity,
) {
  const { provenanceEdgeService } = await import('../provenance/provenanceEdgeService');
  const provenanceReport = await provenanceEdgeService.getEntityProvenance(characterId, userId);
  const { data: mutations, error: mutationsError } = await supabaseAdmin
    .from('cognition_mutations')
    .select('id, mutation_type, before_state, after_state, rationale, created_at')
    .eq('user_id', userId)
    .eq('artifact_id', characterId)
    .order('created_at', { ascending: true })
    .limit(50);
  if (mutationsError) {
    logger.error(
      { err: mutationsError, characterId },
      'provenance mutations query failed',
    );
  }

  let sourceUtterances: Array<{ id: string; content: string; created_at: string }> = [];
  if (provenanceReport.sourceMessageIds.length > 0) {
    // utterances has no `content` column (original_text / normalized_text);
    // selecting it errored silently and source utterances were always [].
    const { data: utteranceData, error: utteranceError } = await supabaseAdmin
      .from('utterances')
      .select('id, content:original_text, created_at')
      .eq('user_id', userId)
      .in('id', provenanceReport.sourceMessageIds.slice(0, 20))
      .order('created_at', { ascending: true });
    if (utteranceError) {
      logger.error(
        { err: utteranceError, characterId },
        'provenance source utterances query failed',
      );
    }
    sourceUtterances = utteranceData ?? [];
  }

  // Round 10: always merge journal evidence + the identity evidence count.
  // Provenance edges only cover chat-named mentions (Rosa: 2); consulting
  // journal evidence only when edges were zero froze "How LoreBook knows
  // them" below the card/Info count (5) whenever edges were partial.
  const journalRefs = identity?.shared_memories ?? [];
  const edgeMentionCount =
    provenanceReport.mentionCount ?? provenanceReport.sourceMessageIds.length;
  let journalFallback: ReturnType<typeof provenanceFromJournalEvidence> | null = null;
  if (journalRefs.length > 0) {
    const rowsById = await loadJournalEvidenceRows(userId, journalRefs);
    journalFallback = provenanceFromJournalEvidence({ refs: journalRefs, rowsById });
    if (sourceUtterances.length === 0) {
      sourceUtterances = journalFallback.sourceUtterances;
    }
  }
  const mergedProvenance = mergeProvenanceEvidence({
    edgeMentionCount,
    edgeFirstMentionedAt: provenanceReport.firstMentionedAt,
    edgeLastMentionedAt: provenanceReport.lastMentionedAt,
    journalFallback,
    identityMemoryCount: identity?.memory_count ?? null,
  });

  return {
    ...provenanceReport,
    mutations: mutations ?? [],
    sourceUtterances,
    mentionCount: mergedProvenance.mentionCount,
    firstMentionedAt: mergedProvenance.firstMentionedAt,
    lastMentionedAt: mergedProvenance.lastMentionedAt,
    evidenceSource: mergedProvenance.evidenceSource,
  };
}

/**
 * Authority-aware current relationship projection for every counterpart this
 * character has an edge with, keyed by counterpart character id. This is the
 * canonical read the Connections tab should render — never
 * character_relationships.status directly.
 */
async function loadRelationships(
  userId: string,
  characterId: string,
): Promise<Record<string, RelationshipProjection>> {
  const { data: rows, error } = await supabaseAdmin
    .from('character_relationships')
    .select('source_character_id, target_character_id')
    .eq('user_id', userId)
    .or(`source_character_id.eq.${characterId},target_character_id.eq.${characterId}`);
  if (error) throw error;

  const counterparts = new Set<string>();
  for (const row of rows ?? []) {
    if (row.source_character_id === characterId) counterparts.add(row.target_character_id);
    else counterparts.add(row.source_character_id);
  }

  const entries = await Promise.all(
    [...counterparts].map(async (counterpartId) => {
      const projection = await getCurrentCharacterRelationship(userId, characterId, counterpartId);
      return [counterpartId, projection] as const;
    }),
  );

  return Object.fromEntries(entries);
}

async function loadDynamics(userId: string, characterId: string, characterName: string) {
  // Prefer id-keyed rows when present; fall back to name for legacy dynamics tables.
  const byId = await supabaseAdmin
    .from('relationship_dynamics')
    .select('*')
    .eq('user_id', userId)
    .eq('character_id', characterId)
    .maybeSingle();

  if (!byId.error && byId.data) {
    return { dynamics: byId.data, characterId, characterName };
  }

  const byName = await supabaseAdmin
    .from('relationship_dynamics')
    .select('*')
    .eq('user_id', userId)
    .ilike('person_name', characterName)
    .limit(1)
    .maybeSingle();

  return {
    dynamics: !byName.error ? byName.data ?? null : null,
    characterId,
    characterName,
  };
}

async function softSection<T>(
  name: CharacterQuerySection,
  partialErrors: Record<string, string>,
  fn: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'section failed';
    partialErrors[name] = message;
    logger.warn({ err, section: name }, 'Character query section failed');
    return undefined;
  }
}

export function resolveCharacterQuerySections(
  raw?: string | string[] | null,
): CharacterQuerySection[] {
  return parseSections(raw);
}

export async function getCharacterQuery(
  userId: string,
  characterId: string,
  options: {
    sections?: string | string[] | null;
    subject?: 'self' | 'other';
  } = {},
): Promise<CharacterQuery | null> {
  const wanted = new Set(parseSections(options.sections));
  const partialErrors: Record<string, string> = {};

  // Identity is always loaded first — other sections depend on name / shared_memories.
  const identity = await loadCharacterIdentity(userId, characterId);
  if (!identity) return null;

  const meta = identity.metadata ?? {};
  const subject: 'self' | 'other' =
    options.subject ??
    (meta.is_self === true || meta.is_user === true || /^me$/i.test(identity.name) ? 'self' : 'other');

  const sections: CharacterQuery['sections'] = {};
  if (wanted.has('identity')) {
    sections.identity = identity;
  }

  const tasks: Array<Promise<void>> = [];

  if (wanted.has('attributes')) {
    tasks.push(
      (async () => {
        const [current, history] = await Promise.all([
          softSection('attributes', partialErrors, () =>
            entityAttributeDetector.getEntityAttributes(userId, characterId, 'character', true),
          ),
          softSection('attributes', partialErrors, () =>
            entityAttributeDetector.getEntityAttributes(userId, characterId, 'character', false),
          ),
        ]);
        if (current || history) {
          sections.attributes = {
            current: (current ?? []) as Array<Record<string, unknown>>,
            history: (history ?? current ?? []) as Array<Record<string, unknown>>,
          };
        }
      })(),
    );
  }

  if (wanted.has('lore')) {
    tasks.push(
      (async () => {
        const lore = await softSection('lore', partialErrors, () =>
          characterLoreProfileService.compile(userId, characterId),
        );
        if (lore) sections.lore = lore;
      })(),
    );
  }

  if (wanted.has('knowledge')) {
    tasks.push(
      (async () => {
        const knowledge = await softSection('knowledge', partialErrors, () =>
          getCharacterKnowledgeBase(userId, characterId),
        );
        if (knowledge) {
          // Round 10: What I Know renders the identity evidence count, not
          // the knowledge service's separate profile count.
          knowledge.profile.memoryCount = identity.memory_count;
          sections.knowledge = knowledge;
        }
      })(),
    );
  }

  if (wanted.has('organizations')) {
    tasks.push(
      (async () => {
        const orgs = await softSection('organizations', partialErrors, () =>
          organizationService.getOrganizationsByCharacter(userId, characterId, identity.name),
        );
        if (orgs) sections.organizations = orgs as Array<Record<string, unknown>>;
      })(),
    );
  }

  if (wanted.has('memories')) {
    tasks.push(
      (async () => {
        const memories = await softSection('memories', partialErrors, () =>
          hydrateMemories(userId, identity.shared_memories),
        );
        if (memories) sections.memories = memories;
      })(),
    );
  }

  if (wanted.has('chatMentions')) {
    tasks.push(
      (async () => {
        const chatMentions = await softSection('chatMentions', partialErrors, () =>
          loadCharacterChatMentions(userId, characterId, identity.name, identity.alias),
        );
        // Round 10: merge, never either/or. Chat-only showed 2 mentions
        // for a person with 5 evidence moments (only two messages named
        // her; the rest said "my mother"). Journal moments that restate a
        // chat utterance dedupe against it; the rest join as marked
        // journal evidence so What I Know tells the card's story.
        const journalMentions = await softSection('chatMentions', partialErrors, async () =>
          journalEvidenceMentions({
            refs: identity.shared_memories,
            rowsById: await loadJournalEvidenceRows(userId, identity.shared_memories),
            characterName: identity.name,
          }),
        );
        sections.chatMentions = mergeChatAndJournalMentions(
          chatMentions ?? [],
          journalMentions ?? [],
        );
      })(),
    );
  }

  if (wanted.has('provenance')) {
    tasks.push(
      (async () => {
        const provenance = await softSection('provenance', partialErrors, () =>
          loadProvenanceSummary(userId, characterId, identity),
        );
        if (provenance) sections.provenance = provenance as Record<string, unknown>;
      })(),
    );
  }

  if (wanted.has('relationships')) {
    tasks.push(
      (async () => {
        const relationships = await softSection('relationships', partialErrors, () =>
          loadRelationships(userId, characterId),
        );
        if (relationships) sections.relationships = relationships;
      })(),
    );
  }

  if (wanted.has('family')) {
    tasks.push(
      (async () => {
        const family = await softSection('family', partialErrors, () =>
          familyTreeService.getCharacterFamilyTree(userId, characterId),
        );
        if (family) sections.family = family as Record<string, unknown>;
      })(),
    );
  }

  if (wanted.has('timelines')) {
    tasks.push(
      (async () => {
        const timelines = await softSection('timelines', partialErrors, async () => {
          const stitched = await stitchedTimelineService.getStitchedTimeline(userId, {
            scope_type: 'global',
            character_id: characterId,
          });
          const built = stitchedItemsToCharacterTimelines(stitched.items);
          return {
            sharedExperiences: built.sharedExperiences as unknown as Array<Record<string, unknown>>,
            lore: built.lore as unknown as Array<Record<string, unknown>>,
            summary: {
              sharedCount: built.summary.sharedCount,
              loreCount: built.summary.loreCount,
              recent: built.summary.recent as unknown as Array<Record<string, unknown>>,
            },
          };
        });
        if (timelines) sections.timelines = timelines;
      })(),
    );
  }

  if (wanted.has('media')) {
    tasks.push(
      (async () => {
        const media = await softSection('media', partialErrors, async () => {
          const { data, error } = await supabaseAdmin
            .from('character_media')
            .select('id, character_id, kind, url, text, caption, source, metadata, created_at')
            .eq('user_id', userId)
            .eq('character_id', characterId)
            .order('created_at', { ascending: false });
          if (error) throw error;
          return data ?? [];
        });
        if (media) sections.media = media as Array<Record<string, unknown>>;
      })(),
    );
  }

  if (wanted.has('evidence')) {
    tasks.push(
      (async () => {
        const evidence = await softSection('evidence', partialErrors, () =>
          getCharacterEvidenceLocker(userId, characterId),
        );
        if (evidence) sections.evidence = evidence as Record<string, unknown>;
      })(),
    );
  }

  if (wanted.has('dynamics')) {
    tasks.push(
      (async () => {
        const dynamics = await softSection('dynamics', partialErrors, () =>
          loadDynamics(userId, characterId, identity.name),
        );
        if (dynamics) sections.dynamics = dynamics as Record<string, unknown>;
      })(),
    );
  }

  await Promise.all(tasks);

  return {
    characterId,
    subject,
    generatedAt: new Date().toISOString(),
    sections,
    ...(Object.keys(partialErrors).length > 0 ? { partialErrors } : {}),
  };
}
