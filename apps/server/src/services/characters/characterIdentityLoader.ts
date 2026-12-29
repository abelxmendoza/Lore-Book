/**
 * Shared character identity loader — used by GET /api/characters/:id,
 * character query, and profile-bundle so modal/card detail stay in parity.
 */
import { identityStrengthService } from '../identity/identityStrengthService';
import { dedupeRelationshipsByPerson } from '../relationships/dedupeCharacterRelationships';
import {
  isSelfCharacterMetadata,
  resolveRelatedPersonType,
} from '../relationships/relatedPersonType';
import { displayAvatarUrl } from '../characterAvatarService';
import {
  evidenceMomentTrace,
  identityEvidenceFallbackFromCharacter,
  isCountableRelationshipPair,
  type EvidenceBreakdown,
  type MemoryCountBasis,
} from './characterEvidenceDerivation';
import {
  EVIDENCE_CHARACTER_COLUMNS,
  loadRosterCharacterEvidence,
} from './characterEvidenceLoader';
import { filterValidAliases } from './aliasConstraintService';
import { effectiveCharacterStatus } from './characterLifecycle';
import { supabaseAdmin } from '../supabaseClient';
import { logger } from '../../logger';

export type CharacterIdentityRelationship = {
  id: string;
  character_id: string;
  character_name: string;
  relationship_type: string;
  closeness_score?: number | null;
  summary?: string | null;
  status?: string | null;
};

export type CharacterSharedMemoryRef = {
  id: string;
  entry_id: string;
  /** Occurrence date only. Empty when unresolved — never recording time. */
  date: string;
  summary?: string;
  occurredAt?: string | null;
  mentionedAt?: string | null;
  recordedAt?: string | null;
  occurrenceStatus?: 'confirmed' | 'range' | 'unresolved';
  canonicalEventId?: string | null;
  /** Round 11 traceability: stable across journal/event twins. */
  canonical_moment_id?: string;
  source_kind?: 'journal_entry' | 'resolved_event' | 'character_memory' | null;
  source_id?: string | null;
  source_ids?: string[];
};

export type CharacterIdentity = {
  id: string;
  name: string;
  alias: string[];
  pronouns?: string | null;
  species?: string | null;
  archetype?: string | null;
  role?: string | null;
  status: string;
  first_appearance?: string | null;
  summary?: string | null;
  witty_tagline?: string | null;
  real_name?: string | null;
  context_hooks: string[];
  ontology_tags: string[];
  tags: string[];
  avatar_url?: string | null;
  social_media?: Record<string, string>;
  metadata: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  is_nickname?: boolean | null;
  importance_level?: string | null;
  importance_score?: number | null;
  proximity_level?: string | null;
  has_met?: boolean | null;
  relationship_depth?: string | null;
  associated_with_character_ids: string[];
  mentioned_by_character_ids: string[];
  context_of_mention?: string | null;
  likelihood_to_meet?: string | null;
  primary_organization?: {
    id: string;
    name: string;
    group_type?: string;
    role?: string | null;
    status?: string;
  } | null;
  memory_count: number;
  /** Same derived evidence count as memory_count (round 10 single source). */
  mention_count?: number;
  direct_memory_count?: number;
  knowledge_count?: number;
  /** Distinct traceable moments — the Moments basis, not the evidence total. */
  moment_count?: number;
  evidence_breakdown?: EvidenceBreakdown;
  memory_count_basis?: MemoryCountBasis;
  connection_count?: number;
  connection_ids?: string[];
  relationship_count: number;
  relationships: CharacterIdentityRelationship[];
  shared_memories: CharacterSharedMemoryRef[];
  identity_strength_score?: number | null;
  identity_strength?: unknown;
};

export async function loadCharacterIdentity(
  userId: string,
  characterId: string,
  options: {
    refreshBlurb?: boolean;
    recomputeIdentityStrength?: boolean;
    /**
     * Genuinely read-only: no primary-name/self-identity repairs, no alias
     * persistence, no epithet generation, no blurb/strength writes. Required
     * for read-scoped surfaces (e.g. MCP get_entity_references).
     */
    readOnly?: boolean;
  } = {},
): Promise<CharacterIdentity | null> {
  const readOnly = options.readOnly === true;
  const refreshBlurb = !readOnly && options.refreshBlurb !== false;
  const recomputeIdentityStrength = !readOnly && options.recomputeIdentityStrength !== false;

  const { data: character, error } = await supabaseAdmin
    .from('characters')
    .select('*')
    .eq('id', characterId)
    .eq('user_id', userId)
    .single();

  if (error || !character) return null;

  // Move "Person the Epithet" out of primary name into alias + contextual_title.
  const { repairEpithetPrimaryNameIfNeeded, repairSelfIdentityPresentationIfNeeded } = await import(
    './epithetPrimaryNameRepair'
  );
  const epithetRepair = readOnly
    ? { repaired: false }
    : await repairEpithetPrimaryNameIfNeeded(userId, character.id, {
    name: character.name,
    alias: character.alias,
    metadata: character.metadata as Record<string, unknown> | null,
    first_name: character.first_name,
    last_name: character.last_name,
  });
  if (epithetRepair.repaired) {
    const { data: refreshed } = await supabaseAdmin
      .from('characters')
      .select('*')
      .eq('id', characterId)
      .eq('user_id', userId)
      .single();
    if (refreshed) Object.assign(character, refreshed);
  }

  const earlyMeta = (character.metadata as Record<string, unknown> | null) ?? {};
  const isSelfEarly = Boolean(
    earlyMeta.is_self || earlyMeta.is_user || /^me$/i.test(character.name),
  );
  if (isSelfEarly && !readOnly) {
    const selfCleanup = await repairSelfIdentityPresentationIfNeeded(userId, character.id, {
      name: character.name,
      alias: character.alias,
      metadata: character.metadata as Record<string, unknown> | null,
    });
    if (selfCleanup.repaired) {
      const { data: refreshed } = await supabaseAdmin
        .from('characters')
        .select('*')
        .eq('id', characterId)
        .eq('user_id', userId)
        .single();
      if (refreshed) Object.assign(character, refreshed);
    }
  }

  // Suggest a story epithet when none exists yet (async — next open shows it).
  // Skip the protagonist: that card is identity, not a fantasy epithet.
  const { resolveStoredEpithet } = await import('../../utils/personNameEpithet');
  if (!readOnly && !isSelfEarly && !resolveStoredEpithet(character.metadata as Record<string, unknown>)) {
    void import('./epithetGenerationService')
      .then(({ maybeGenerateCharacterEpithet }) =>
        maybeGenerateCharacterEpithet(userId, characterId),
      )
      .catch((err) => {
        logger.debug({ err, characterId }, 'epithet generation skipped');
      });
  }
  const { data: rosterRows } = await supabaseAdmin
    .from('characters')
    .select('id, name, metadata')
    .eq('user_id', userId);
  const otherCanonicalNames = (rosterRows ?? [])
    .filter((row) => row.id !== character.id)
    .map((row) => row.name)
    .filter((name): name is string => typeof name === 'string' && name.trim().length > 0);
  const sanitizedAliases = filterValidAliases(character.name, character.alias ?? [], {
    otherCanonicalNames,
  });
  if (!readOnly && JSON.stringify(sanitizedAliases) !== JSON.stringify(character.alias ?? [])) {
    await supabaseAdmin
      .from('characters')
      .update({
        alias: sanitizedAliases.length > 0 ? sanitizedAliases : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', character.id)
      .eq('user_id', userId);
    character.alias = sanitizedAliases;
  }

  const { data: relationships } = await supabaseAdmin
    .from('character_relationships')
    .select('*')
    .or(`source_character_id.eq.${character.id},target_character_id.eq.${character.id}`);

  const metadataEarly = { ...((character.metadata || {}) as Record<string, unknown>) };
  const dismissedAssociatedIds = new Set(
    (Array.isArray(metadataEarly.dismissed_associated_character_ids)
      ? metadataEarly.dismissed_associated_character_ids
      : []
    ).filter((id): id is string => typeof id === 'string' && id.length > 0),
  );
  const associatedCharacterIds = new Set<string>(
    [
      ...(Array.isArray(character.associated_with_character_ids)
        ? character.associated_with_character_ids
        : []),
      ...(Array.isArray(character.mentioned_by_character_ids)
        ? character.mentioned_by_character_ids
        : []),
    ].filter(
      (id): id is string =>
        typeof id === 'string' &&
        id.length > 0 &&
        id !== character.id &&
        !dismissedAssociatedIds.has(id),
    ),
  );

  const relationshipCharacterIds = new Set<string>();
  relationships?.forEach((rel) => {
    if (rel.source_character_id === character.id) {
      relationshipCharacterIds.add(rel.target_character_id);
    } else {
      relationshipCharacterIds.add(rel.source_character_id);
    }
  });
  associatedCharacterIds.forEach((id) => relationshipCharacterIds.add(id));

  // Related characters are a subset of the roster already read above —
  // reuse it (user-scoped) instead of a second characters query.
  const relatedCharacters = (rosterRows ?? []).filter((row) =>
    relationshipCharacterIds.has(row.id),
  );

  const characterNameMap = new Map<string, string>(
    relatedCharacters?.map((char) => [char.id, char.name] as [string, string]) || [],
  );
  const relatedMetaById = new Map(
    (relatedCharacters ?? []).map((row) => [row.id, (row.metadata ?? {}) as Record<string, unknown>]),
  );

  const { data: memories } = await supabaseAdmin
    .from('character_memories')
    .select('id, journal_entry_id, created_at, summary')
    .eq('character_id', character.id)
    .order('created_at', { ascending: false })
    .limit(50);

  const { count: memoryCount } = await supabaseAdmin
    .from('character_memories')
    .select('*', { count: 'exact', head: true })
    .eq('character_id', character.id);

  const { count: relationshipCount } = await supabaseAdmin
    .from('character_relationships')
    .select('*', { count: 'exact', head: true })
    .or(`source_character_id.eq.${character.id},target_character_id.eq.${character.id}`);

  const metadata = { ...((character.metadata || {}) as Record<string, unknown>) };
  const isSelfCharacter = Boolean(
    metadata.is_self || metadata.is_user || /^me$/i.test(character.name),
  );
  let wittyTagline =
    (typeof metadata.witty_tagline === 'string' && metadata.witty_tagline) ||
    (typeof metadata.character_blurb === 'string' ? metadata.character_blurb : null);
  const pollutedHooks =
    Array.isArray(metadata.context_hooks) &&
    metadata.context_hooks.some(
      (hook) =>
        typeof hook === 'string' &&
        /interview|epirus|resume|warehouse diagnostics|caffeine and firmware|between-arc transition|main character energy|legally required/i.test(
          hook,
        ),
    );
  const pollutedTagline =
    typeof wittyTagline === 'string' &&
    /main character energy|builder of timelines and trouble|legally required to remember|protagonist log|certified protagonist/i.test(
      wittyTagline,
    );

  const pollutedSummary =
    typeof character.summary === 'string' &&
    /main character energy|builder of timelines and trouble|legally required to remember|protagonist log|certified protagonist/i.test(
      character.summary,
    );

  if (refreshBlurb && (!wittyTagline || pollutedHooks || pollutedTagline || pollutedSummary)) {
    try {
      const { characterBlurbService } = await import('./characterBlurbService');
      const blurb = await characterBlurbService.refreshAndPersist(userId, character.id, {
        isSelf: isSelfCharacter,
      });
      wittyTagline = blurb?.wittyTagline ?? wittyTagline;
      if (blurb) {
        metadata.witty_tagline = blurb.wittyTagline;
        metadata.character_blurb = blurb.wittyTagline;
        metadata.profile_summary = blurb.profileSummary;
        metadata.context_hooks = blurb.contextHooks;
        metadata.ontology_tags = blurb.ontologyTags;
        if (pollutedSummary || isSelfCharacter) {
          character.summary = blurb.profileSummary;
        }
      }
    } catch (err) {
      logger.debug({ err, characterId }, 'character identity blurb refresh skipped');
    }
  }

  const social_media = metadata.social_media as Record<string, string> | undefined;
  const directRelationships = dedupeRelationshipsByPerson(
    (relationships ?? [])
      .filter((rel) => isCountableRelationshipPair(rel))
      .map((rel) => {
        const relatedCharId =
          rel.source_character_id === character.id
            ? rel.target_character_id
            : rel.source_character_id;
        const otherMeta = relatedMetaById.get(relatedCharId) ?? {};
        return {
          id: rel.id as string,
          character_id: relatedCharId as string,
          character_name: characterNameMap.get(relatedCharId) || 'Unknown',
          relationship_type: resolveRelatedPersonType({
            storedType: String(rel.relationship_type ?? ''),
            viewerIsSource: rel.source_character_id === character.id,
            viewerIsSelf: isSelfCharacter,
            otherIsSelf: isSelfCharacterMetadata(otherMeta, characterNameMap.get(relatedCharId)),
            viewerRelationshipToYou:
              typeof metadata.relationship_to_user === 'string' ? metadata.relationship_to_user : null,
            otherRelationshipToYou:
              typeof otherMeta.relationship_to_user === 'string' ? otherMeta.relationship_to_user : null,
            otherName: characterNameMap.get(relatedCharId),
          }),
          closeness_score: rel.closeness_score,
          summary: rel.summary,
          status: rel.status,
        };
      }),
  );
  const directlyRelatedIds = new Set(directRelationships.map((rel) => rel.character_id));
  const inferredStoryRelationships = Array.from(associatedCharacterIds)
    .filter((id) => !directlyRelatedIds.has(id))
    .map((id) => ({
      id: `story-association-${character.id}-${id}`,
      character_id: id,
      character_name: characterNameMap.get(id) || 'Unknown',
      relationship_type: 'story_association',
      closeness_score: 3,
      summary: 'Connected through shared story context, mentions, or scene grouping.',
      status: 'inferred' as string | null,
    }));
  const allRelationships = [...directRelationships, ...inferredStoryRelationships];

  let primary_organization: CharacterIdentity['primary_organization'] = null;
  try {
    if (readOnly) throw new Error('read-only loader skips primary organization attach');
    const { organizationService } = await import('../organizationService');
    const preferred =
      (typeof metadata.primary_organization_id === 'string' && metadata.primary_organization_id) ||
      (typeof metadata.primary_group_id === 'string' && metadata.primary_group_id) ||
      undefined;
    const primaryByCharacter = await organizationService.getPrimaryAffiliationsByCharacterIds(
      userId,
      [character.id],
      preferred ? { preferredOrgIdByCharacter: { [character.id]: preferred } } : undefined,
    );
    primary_organization = primaryByCharacter[character.id] ?? null;
  } catch (err) {
    logger.debug({ err, characterId: character.id }, 'primary organization attach skipped');
  }

  if (recomputeIdentityStrength) {
    void identityStrengthService.recompute(
      userId,
      'character',
      character.id,
      {
        confidence: typeof metadata.confidence === 'number' ? (metadata.confidence as number) : undefined,
        evidenceCount: memoryCount || 0,
        connectedEntities: relationshipCount || 0,
        confirmedRelationships: directRelationships.filter(
          (rel) => rel.status && rel.status !== 'inferred',
        ).length,
        interactionCount: memoryCount || 0,
      },
      {
        identity_strength_score: character.identity_strength_score,
        identity_strength: character.identity_strength,
      },
    );
  }

  // Round 8/10: detail parity with the card/list derivation — one shared
  // roster evidence loader, so Info depth/count can never diverge from the
  // card. Overrides spread last in the return below; failure keeps row
  // evidence (never raw mentioned_only / 0 for a mother).
  let derivedIdentityOverrides: Partial<CharacterIdentity> = {};
  try {
    const { data: rosterEvidenceRows, error: rosterEvidenceError } = await supabaseAdmin
      .from('characters')
      .select(EVIDENCE_CHARACTER_COLUMNS)
      .eq('user_id', userId);
    if (rosterEvidenceError) {
      logger.error(
        { err: rosterEvidenceError, characterId: character.id },
        'character detail roster query failed — evidence degraded',
      );
    }
    const selfEvidenceRow = {
      id: character.id,
      name: character.name,
      alias: sanitizedAliases,
      archetype: character.archetype ?? null,
      role: character.role ?? null,
      relationship_depth: character.relationship_depth ?? null,
      tags: character.tags ?? [],
      summary: character.summary ?? null,
      context_of_mention: character.context_of_mention ?? null,
      metadata,
      associated_with_character_ids: character.associated_with_character_ids ?? [],
      mentioned_by_character_ids: character.mentioned_by_character_ids ?? [],
    };
    const rosterForEvidence = (rosterEvidenceRows ?? []).some(
      (row) => row.id === character.id,
    )
      ? (rosterEvidenceRows ?? []).map((row) =>
          row.id === character.id ? selfEvidenceRow : row,
        )
      : [...(rosterEvidenceRows ?? []), selfEvidenceRow];
    const detailEvidence = (
      await loadRosterCharacterEvidence(userId, rosterForEvidence)
    ).get(character.id);
    if (!detailEvidence) throw new Error('character evidence derivation returned no row');
    const linkedSharedMemories: CharacterSharedMemoryRef[] = memories?.length
      ? await (async () => {
          const { mapCharacterMemoriesToTemporalRefs } = await import(
            '../temporal/journalMemoryTemporalLoader'
          );
          return mapCharacterMemoriesToTemporalRefs(userId, memories);
        })()
      : [];
    const linkedEntryIds = new Set(linkedSharedMemories.map((mem) => mem.entry_id));
    const derivedSharedMemories: CharacterSharedMemoryRef[] = detailEvidence.moments
      .filter((moment) => !moment.entryId || !linkedEntryIds.has(moment.entryId))
      .slice(0, 20)
      .map((moment) => ({
        id: moment.key,
        entry_id: moment.entryId ?? moment.key,
        date: moment.date ? moment.date.slice(0, 10) : '',
        summary: moment.summary || moment.title || undefined,
        occurredAt: moment.date ?? undefined,
        mentionedAt: moment.date ?? undefined,
        recordedAt: moment.date ?? undefined,
        canonicalEventId: moment.key.startsWith('event:')
          ? moment.key.slice('event:'.length)
          : undefined,
        ...evidenceMomentTrace(moment),
      }));
    // Linked refs are journal-backed; stamp their trace too so Compile
    // can dedupe them against timeline twins by alias overlap.
    for (const ref of linkedSharedMemories) {
      ref.canonical_moment_id = ref.canonical_moment_id ?? ref.entry_id;
      ref.source_kind = ref.source_kind ?? 'journal_entry';
      ref.source_id = ref.source_id ?? ref.entry_id;
      ref.source_ids = [...new Set([...(ref.source_ids ?? []), ref.entry_id])];
    }
    const rosterNameById = new Map(
      (rosterEvidenceRows ?? []).map((row) => [row.id, row.name] as [string, string]),
    );
    const rosterMetaById = new Map(
      (rosterEvidenceRows ?? []).map(
        (row) => [row.id, (row.metadata ?? {}) as Record<string, unknown>] as const,
      ),
    );
    // Round 11: Info renders exactly the derived connection set — the
    // same set the card counts. Explicit/story rows outside it
    // (possible_family, retired, dismissed, dangling ids) are not
    // connections, and the raw relationship-row count no longer floors
    // the total (duplicate rows to one person read as 2 vs card 1).
    const connectionIdSet = new Set(detailEvidence.connectionIds);
    const explicitRelationships = allRelationships.filter((rel) =>
      connectionIdSet.has(rel.character_id),
    );
    const knownRelatedIds = new Set(explicitRelationships.map((rel) => rel.character_id));
    const derivedRelationships: CharacterIdentityRelationship[] = detailEvidence.connectionIds
      .filter((otherId) => !knownRelatedIds.has(otherId))
      .map((otherId) => {
        const otherMeta = rosterMetaById.get(otherId) ?? {};
        return {
          id: `derived-${character.id}-${otherId}`,
          character_id: otherId,
          character_name: String(rosterNameById.get(otherId) || characterNameMap.get(otherId) || 'Unknown'),
          relationship_type: resolveRelatedPersonType({
            storedType: 'related_to',
            viewerIsSource: true,
            viewerIsSelf: isSelfCharacter,
            otherIsSelf: isSelfCharacterMetadata(otherMeta, rosterNameById.get(otherId)),
            viewerRelationshipToYou:
              typeof metadata.relationship_to_user === 'string'
                ? metadata.relationship_to_user
                : null,
            otherRelationshipToYou:
              typeof otherMeta.relationship_to_user === 'string'
                ? otherMeta.relationship_to_user
                : null,
            otherName: rosterNameById.get(otherId) ? String(rosterNameById.get(otherId)) : undefined,
          }),
          closeness_score: null,
          summary: null,
          status: 'active',
        };
      });
    const mergedRelationships = [...explicitRelationships, ...derivedRelationships];
    derivedIdentityOverrides = {
      relationship_depth: detailEvidence.relationshipDepth,
      // The derivation already floors by raw memory links; re-maxing
      // here could only diverge Info from the card.
      memory_count: detailEvidence.memoryCount,
      mention_count: detailEvidence.mentionCount,
      direct_memory_count: detailEvidence.directMemoryCount,
      knowledge_count: detailEvidence.knowledgeCount,
      moment_count: detailEvidence.momentCount,
      evidence_breakdown: detailEvidence.evidenceBreakdown,
      memory_count_basis: detailEvidence.memoryCountBasis,
      connection_count: detailEvidence.connectionIds.length,
      connection_ids: detailEvidence.connectionIds,
      metadata: { ...metadata, mention_count: detailEvidence.mentionCount },
      shared_memories: [...linkedSharedMemories, ...derivedSharedMemories].slice(0, 50),
      relationships: mergedRelationships as CharacterIdentityRelationship[],
      relationship_count: mergedRelationships.length,
    };
  } catch (err) {
    logger.error(
      { err, characterId: character.id },
      'character detail evidence derivation failed — falling back to character-row evidence',
    );
    const fallback = identityEvidenceFallbackFromCharacter({
      character: {
        id: character.id,
        name: character.name,
        alias: sanitizedAliases,
        archetype: character.archetype ?? null,
        role: character.role ?? null,
        relationship_depth: character.relationship_depth ?? null,
        tags: character.tags ?? [],
        summary: character.summary ?? null,
        context_of_mention: character.context_of_mention ?? null,
        metadata,
        associated_with_character_ids: character.associated_with_character_ids ?? [],
        mentioned_by_character_ids: character.mentioned_by_character_ids ?? [],
      },
      rawMemoryCount: memoryCount || 0,
      // Countable, deduped-by-person relationships — never the raw row
      // count, which counts duplicate/possible_family rows (round 11).
      rawRelationshipCount: allRelationships.length,
    });
    derivedIdentityOverrides = {
      relationship_depth: fallback.relationshipDepth,
      memory_count: fallback.memoryCount,
      mention_count: fallback.memoryCount,
      metadata: { ...metadata, mention_count: fallback.memoryCount },
      relationship_count: fallback.relationshipCount,
      connection_count: fallback.relationshipCount,
    };
  }

  return {
    id: character.id,
    name: character.name,
    alias: character.alias || [],
    pronouns: character.pronouns,
    species: character.species,
    archetype: character.archetype,
    role: character.role,
    // Effective, not raw: a sweep-approved archive/retype recorded only
    // in metadata must not present as an active person in detail either.
    status: effectiveCharacterStatus(character.status, metadata),
    first_appearance: character.first_appearance,
    summary: character.summary,
    witty_tagline: wittyTagline,
    real_name:
      (typeof metadata.real_name === 'string' && metadata.real_name) ||
      [character.first_name, character.last_name].filter(Boolean).join(' ').trim() ||
      null,
    context_hooks: Array.isArray(metadata.context_hooks) ? (metadata.context_hooks as string[]) : [],
    ontology_tags: Array.isArray(metadata.ontology_tags) ? (metadata.ontology_tags as string[]) : [],
    tags: character.tags || [],
    avatar_url: displayAvatarUrl(character),
    social_media: social_media || undefined,
    metadata,
    created_at: character.created_at,
    updated_at: character.updated_at,
    first_name: character.first_name ?? null,
    middle_name: typeof metadata.middle_name === 'string' ? metadata.middle_name : null,
    last_name: character.last_name ?? null,
    is_nickname: character.is_nickname ?? null,
    importance_level: character.importance_level ?? null,
    importance_score: character.importance_score ?? null,
    proximity_level: character.proximity_level ?? null,
    has_met: character.has_met ?? null,
    relationship_depth: character.relationship_depth ?? null,
    associated_with_character_ids: character.associated_with_character_ids ?? [],
    mentioned_by_character_ids: character.mentioned_by_character_ids ?? [],
    context_of_mention: character.context_of_mention ?? null,
    likelihood_to_meet: character.likelihood_to_meet ?? null,
    memory_count: memoryCount || 0,
    relationship_count: allRelationships.length,
    relationships: allRelationships,
    shared_memories: memories?.length
      ? await (async () => {
          const { mapCharacterMemoriesToTemporalRefs } = await import('../temporal/journalMemoryTemporalLoader');
          return mapCharacterMemoriesToTemporalRefs(userId, memories);
        })()
      : [],
    identity_strength_score: character.identity_strength_score,
    identity_strength: character.identity_strength,
    primary_organization,
    ...derivedIdentityOverrides,
  };
}
