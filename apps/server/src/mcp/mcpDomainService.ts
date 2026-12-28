import { MemoryRetriever } from '../services/chat/memoryRetriever';
import { entityRelationshipDetector } from '../services/conversationCentered/entityRelationshipDetector';
import type { EntityType } from '../services/conversationCentered/entityRelationshipDetector';
import { listCertifiedEntities } from '../services/entities/certifiedEntityIndexService';
import { searchEntities } from '../services/search/entitySearchService';
import type { EntitySearchType } from '../services/search/entitySearchTypes';
import { supabaseAdmin } from '../services/supabaseClient';
import {
  stitchedTimelineService,
  type StitchedTimelineItem,
} from '../services/chronologyV2/stitchedTimelineService';
import type { MemoryEntry } from '../types';
import { JOURNAL_COLS } from '../db/journalEntryColumns';
import { buildCanonicalEraList, type CanonicalEraList } from '../services/narrative/canonicalEras';
import { narrativeLifeEraService } from '../services/narrative/narrativeLifeEraService';
import { narrativeStoryChapterService } from '../services/narrative/narrativeStoryChapterService';

import { auditMcpToolCall } from './mcpAuditService';
import {
  bundleFromSources,
  emptyProvenance,
  sourceFromEntity,
  sourceFromJournalEntry,
} from './provenanceBundle';
import type {
  GetEntityInput,
  GetErasInput,
  GetRelationshipsInput,
  GetTimelineInput,
  McpAuthContext,
  McpToolResult,
  SearchEntitiesInput,
  SearchMemoriesInput,
} from './types';
import { MCP_TOOL_VERSION } from './types';

const memoryRetriever = new MemoryRetriever();

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function wrapResult<T>(
  ctx: McpAuthContext,
  data: T,
  provenance = emptyProvenance()
): McpToolResult<T> {
  return {
    ok: true,
    data,
    provenance,
    tool_version: MCP_TOOL_VERSION,
    request_id: ctx.requestId,
  };
}

function filterEntriesByDate(
  entries: MemoryEntry[],
  dateFrom?: string,
  dateTo?: string
): MemoryEntry[] {
  return entries.filter((entry) => {
    const d = entry.date?.slice(0, 10);
    if (!d) return true;
    if (dateFrom && d < dateFrom.slice(0, 10)) return false;
    if (dateTo && d > dateTo.slice(0, 10)) return false;
    return true;
  });
}

async function withAudit<T>(
  ctx: McpAuthContext,
  toolName: string,
  input: unknown,
  fn: () => Promise<{ result: McpToolResult<T>; artifactIds?: string[] }>
): Promise<McpToolResult<T>> {
  const started = Date.now();
  try {
    const { result, artifactIds } = await fn();
    void auditMcpToolCall({
      ctx,
      toolName,
      input,
      status: 'ok',
      latencyMs: Date.now() - started,
      outputArtifactIds: artifactIds,
    });
    return result;
  } catch (error) {
    void auditMcpToolCall({
      ctx,
      toolName,
      input,
      status: 'error',
      latencyMs: Date.now() - started,
      errorCode: error instanceof Error ? error.message : 'unknown_error',
    });
    throw error;
  }
}

export async function mcpSearchMemories(
  ctx: McpAuthContext,
  input: SearchMemoriesInput
): Promise<McpToolResult<{ memories: MemoryEntry[]; count: number }>> {
  return withAudit(ctx, 'search_memories', input, async () => {
    const limit = Math.min(Math.max(input.limit ?? 10, 1), 30);
    const context = await memoryRetriever.retrieve(ctx.user.id, limit, input.query);
    let memories = filterEntriesByDate(context.entries ?? [], input.date_from, input.date_to);
    memories = memories.slice(0, limit);
    const provenance = bundleFromSources(memories.map((m) => sourceFromJournalEntry(m)));
    const result = wrapResult(ctx, { memories, count: memories.length }, provenance);
    return { result, artifactIds: memories.map((m) => m.id) };
  });
}

/**
 * Fetch one journal memory by id — the ids `search`/`search_memories`
 * return. User-scoped; non-UUID ids return null without querying (the
 * column is uuid, so PostgREST would error instead of missing).
 */
export async function mcpGetMemory(
  ctx: McpAuthContext,
  input: { id: string }
): Promise<McpToolResult<{ memory: MemoryEntry | null }>> {
  return withAudit<{ memory: MemoryEntry | null }>(ctx, 'fetch', input, async () => {
    if (!UUID_RE.test(input.id)) {
      return { result: wrapResult(ctx, { memory: null }, emptyProvenance()) };
    }
    const { data } = await supabaseAdmin
      .from('journal_entries')
      .select(JOURNAL_COLS)
      .eq('user_id', ctx.user.id)
      .eq('id', input.id)
      .maybeSingle();
    const memory = (data as MemoryEntry | null) ?? null;
    if (!memory) {
      return { result: wrapResult(ctx, { memory: null }, emptyProvenance()) };
    }
    const provenance = bundleFromSources([sourceFromJournalEntry(memory, 'fetched')]);
    return { result: wrapResult(ctx, { memory }, provenance), artifactIds: [memory.id] };
  });
}

export async function mcpSearchEntities(
  ctx: McpAuthContext,
  input: SearchEntitiesInput
): Promise<McpToolResult<{ entities: Awaited<ReturnType<typeof searchEntities>>['results']; count: number }>> {
  return withAudit(ctx, 'search_entities', input, async () => {
    const limit = Math.min(Math.max(input.limit ?? 15, 1), 40);
    const types = input.types as EntitySearchType[] | undefined;
    const response = await searchEntities({
      userId: ctx.user.id,
      query: input.query,
      types,
      limit,
      excludeArchived: true,
    });
    const provenance = bundleFromSources(response.results.map(sourceFromEntity));
    const result = wrapResult(
      ctx,
      { entities: response.results, count: response.results.length },
      provenance
    );
    return { result, artifactIds: response.results.map((e) => e.entityId) };
  });
}

async function resolveEntityType(
  userId: string,
  entityId: string
): Promise<{ type: EntityType; name: string } | null> {
  const { data: character } = await supabaseAdmin
    .from('characters')
    .select('id, name')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();

  if (character) {
    return { type: 'character', name: character.name };
  }

  const { data: omega } = await supabaseAdmin
    .from('omega_entities')
    .select('id, primary_name')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();

  if (omega) {
    return { type: 'omega_entity', name: omega.primary_name ?? entityId };
  }

  return null;
}

export async function mcpGetEntity(
  ctx: McpAuthContext,
  input: GetEntityInput
): Promise<McpToolResult<{ entity: Record<string, unknown> | null }>> {
  return withAudit<{ entity: Record<string, unknown> | null }>(ctx, 'get_entity', input, async () => {
    const rawId = input.id.replace(/^(char_|omega_)/, '');
    if (!UUID_RE.test(rawId)) {
      const certified = await listCertifiedEntities(ctx.user.id);
      const match = certified.find((e) => e.id === rawId || e.id === input.id);
      if (!match) {
        return { result: wrapResult(ctx, { entity: null }, emptyProvenance()) };
      }
      const relCount = await countRelationships(ctx.user.id, match.id, 'character');
      const entity = {
        id: match.id,
        name: match.name,
        type: match.type,
        aliases: match.aliases,
        relationship_count: relCount,
        lifecycle_status: match.lifecycleStatus ?? 'active',
      };
      const provenance = bundleFromSources([
        {
          artifact_type: match.type,
          artifact_id: match.id,
          relation: 'entity_card',
          excerpt: match.name,
        },
      ]);
      return { result: wrapResult(ctx, { entity }, provenance), artifactIds: [match.id] };
    }

    const resolved = await resolveEntityType(ctx.user.id, rawId);
    if (!resolved) {
      const certified = await listCertifiedEntities(ctx.user.id);
      const match = certified.find((e) => e.id === rawId);
      if (!match) {
        return { result: wrapResult(ctx, { entity: null }, emptyProvenance()) };
      }
      const relCount = await countRelationships(ctx.user.id, match.id, 'character');
      const entity = {
        id: match.id,
        name: match.name,
        type: match.type,
        aliases: match.aliases,
        relationship_count: relCount,
      };
      return {
        result: wrapResult(
          ctx,
          { entity },
          bundleFromSources([
            { artifact_type: match.type, artifact_id: match.id, relation: 'entity_card', excerpt: match.name },
          ])
        ),
        artifactIds: [match.id],
      };
    }

    const relCount = await countRelationships(ctx.user.id, rawId, resolved.type);
    let claimsCount = 0;
    if (resolved.type === 'omega_entity') {
      const { count } = await supabaseAdmin
        .from('omega_claims')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', ctx.user.id)
        .eq('entity_id', rawId);
      claimsCount = count ?? 0;
    }

    const entity = {
      id: rawId,
      name: resolved.name,
      type: resolved.type,
      relationship_count: relCount,
      claims_count: claimsCount,
    };

    return {
      result: wrapResult(
        ctx,
        { entity },
        bundleFromSources([
          {
            artifact_type: resolved.type,
            artifact_id: rawId,
            relation: 'entity_card',
            excerpt: resolved.name,
          },
        ])
      ),
      artifactIds: [rawId],
    };
  });
}

async function countRelationships(
  userId: string,
  entityId: string,
  entityType: EntityType
): Promise<number> {
  const rels = await entityRelationshipDetector.getEntityRelationships(userId, entityId, entityType);
  return rels.length;
}

type McpTimelineEvent = {
  id: string;
  title: string;
  description: string;
  event_date: string;
  kind: StitchedTimelineItem['kind'];
  source_kind: StitchedTimelineItem['sourceKind'];
  source_type: string;
  source_id: string;
  tags: string[];
  confidence: number | undefined;
  /**
   * 'resolved': event_date is when it happened. 'recorded': no occurrence
   * date is known (e.g. an X post or chat note), so event_date is when it was
   * written.
   */
  date_basis: 'resolved' | 'recorded';
};

const MCP_TIMELINE_LIMIT = 100;

function itemMentionsEntity(item: StitchedTimelineItem, entityId: string): boolean {
  const meta = (item.metadata ?? {}) as Record<string, unknown>;
  const linked = [
    meta.character_id,
    meta.entity_id,
    meta.source_character_id,
    ...(Array.isArray(meta.entity_ids) ? meta.entity_ids : []),
    ...(Array.isArray(meta.character_ids) ? meta.character_ids : []),
  ].filter(Boolean);
  return linked.some((id) => String(id) === entityId);
}

/**
 * Reads the same canonical chronology the web timeline shows (resolved
 * events plus journal moments). The legacy timeline_events table does not
 * exist in production, so it is not queried directly here.
 */
export async function mcpGetTimeline(
  ctx: McpAuthContext,
  input: GetTimelineInput
): Promise<McpToolResult<{ events: McpTimelineEvent[]; count: number }>> {
  return withAudit(ctx, 'get_timeline', input, async () => {
    const startTime = new Date(input.start_date).toISOString();
    const endTime = /^\d{4}-\d{2}-\d{2}$/.test(input.end_date)
      ? `${input.end_date}T23:59:59.999Z`
      : new Date(input.end_date).toISOString();

    let characterId: string | undefined;
    let entityId: string | undefined;
    if (input.entity_id) {
      entityId = input.entity_id.replace(/^(char_|omega_)/, '');
      const resolved = input.entity_id.startsWith('char_')
        ? { type: 'character' as EntityType }
        : await resolveEntityType(ctx.user.id, entityId);
      if (resolved?.type === 'character') characterId = entityId;
    }

    const timeline = await stitchedTimelineService.getStitchedTimeline(ctx.user.id, {
      scope_type: 'global',
      start_time: startTime,
      end_time: endTime,
      character_id: characterId,
      // Over-fetch when post-filtering by a non-character entity.
      limit: entityId && !characterId ? MCP_TIMELINE_LIMIT * 5 : MCP_TIMELINE_LIMIT,
    });

    // Items with no known occurrence date (X posts, chat notes) come back in
    // unresolved_items. Include them by their recorded time so recent posts
    // show up, labelled with date_basis 'recorded'.
    const recordedTime = (item: StitchedTimelineItem) =>
      item.mentionedAt ?? item.sortTime ?? item.recordedAt ?? null;
    const windowStart = Date.parse(startTime);
    const windowEnd = Date.parse(endTime);
    const recordedItems = (timeline.unresolved_items ?? []).filter((item) => {
      const at = Date.parse(recordedTime(item) ?? '');
      return Number.isFinite(at) && at >= windowStart && at <= windowEnd;
    });
    const resolvedIds = new Set(timeline.items.map((item) => item.id));
    let items = [...timeline.items, ...recordedItems.filter((item) => !resolvedIds.has(item.id))];
    if (entityId && !characterId) {
      items = items.filter((item) => itemMentionsEntity(item, entityId as string));
    }
    const isRecorded = (item: StitchedTimelineItem) => !item.occurredAt;
    const eventDate = (item: StitchedTimelineItem) =>
      (isRecorded(item) ? recordedTime(item) : item.occurredAt) ?? item.sortTime;
    const sortKey = (item: StitchedTimelineItem) => Date.parse(eventDate(item) ?? '') || 0;
    items.sort((a, b) => sortKey(a) - sortKey(b));
    items = items.slice(0, MCP_TIMELINE_LIMIT);

    const provenance = bundleFromSources(
      items.map((item) => ({
        artifact_type: item.sourceKind,
        artifact_id: item.sourceId,
        relation: 'timeline',
        excerpt: item.title,
        occurred_at: eventDate(item),
      })),
      timeline.data_errors?.length ? 'partial' : undefined
    );
    const serialized: McpTimelineEvent[] = items.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.body,
      event_date: eventDate(item),
      kind: item.kind,
      source_kind: item.sourceKind,
      source_type: item.sourceType,
      source_id: item.sourceId,
      tags: item.tags ?? [],
      confidence: item.confidence,
      date_basis: isRecorded(item) ? 'recorded' : 'resolved',
    }));

    return {
      result: wrapResult(ctx, { events: serialized, count: serialized.length }, provenance),
      artifactIds: serialized.map((e) => e.id),
    };
  });
}

export async function mcpGetRelationships(
  ctx: McpAuthContext,
  input: GetRelationshipsInput
): Promise<McpToolResult<{ relationships: Array<Record<string, unknown>>; count: number }>> {
  return withAudit(ctx, 'get_relationships', input, async () => {
    const entityId = input.entity_id.replace(/^(char_|omega_)/, '');
    const resolved = await resolveEntityType(ctx.user.id, entityId);
    if (!resolved) {
      return { result: wrapResult(ctx, { relationships: [], count: 0 }, emptyProvenance()) };
    }

    const direction = input.direction ?? 'both';
    const raw = await entityRelationshipDetector.getEntityRelationships(
      ctx.user.id,
      entityId,
      resolved.type
    );

    const relationships = raw
      .filter((rel) => {
        if (direction === 'outbound') {
          return rel.fromEntityId === entityId;
        }
        if (direction === 'inbound') {
          return rel.toEntityId === entityId;
        }
        return true;
      })
      .map((rel) => ({
        from_entity_id: rel.fromEntityId,
        from_entity_type: rel.fromEntityType,
        to_entity_id: rel.toEntityId,
        to_entity_type: rel.toEntityType,
        relationship_type: rel.relationshipType,
        scope: rel.scope,
        confidence: rel.confidence,
        evidence: rel.evidence,
        evidence_source_ids: rel.evidenceSourceIds,
      }));

    const provenance = bundleFromSources(
      relationships.flatMap((rel) =>
        (rel.evidence_source_ids as string[]).map((id) => ({
          artifact_type: 'evidence_source',
          artifact_id: id,
          relation: 'supports_relationship',
        }))
      )
    );

    // Supplement with journal entries when entity is a character
    if (resolved.type === 'character' && relationships.length === 0) {
      const { data: charRels } = await supabaseAdmin
        .from('character_relationships')
        .select('id, source_character_id, target_character_id, relationship_type, status, metadata')
        .eq('user_id', ctx.user.id)
        .or(`source_character_id.eq.${entityId},target_character_id.eq.${entityId}`)
        .limit(30);

      for (const rel of charRels ?? []) {
        relationships.push({
          from_entity_id: rel.source_character_id,
          from_entity_type: 'character',
          to_entity_id: rel.target_character_id,
          to_entity_type: 'character',
          relationship_type: rel.relationship_type,
          scope: 'CHARACTER_GRAPH',
          confidence: 1,
          evidence: '',
          evidence_source_ids: [],
        });
      }
    }

    return {
      result: wrapResult(
        ctx,
        { relationships, count: relationships.length },
        provenance.sources.length ? provenance : emptyProvenance()
      ),
      artifactIds: relationships.map((r) => `${r.from_entity_id}:${r.to_entity_id}`),
    };
  });
}

/** Fetch recent journal entries for timeline enrichment when timeline_events is sparse */
export async function fetchJournalEntriesInRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<MemoryEntry[]> {
  const { data } = await supabaseAdmin
    .from('journal_entries')
    .select(JOURNAL_COLS)
    .eq('user_id', userId)
    .gte('date', startDate.slice(0, 10))
    .lte('date', endDate.slice(0, 10))
    .order('date', { ascending: true })
    .limit(50);

  return (data ?? []) as unknown as MemoryEntry[];
}

/**
 * Canonical ordered era list for connected AIs: chronological, deduped,
 * corrected titles, chapters attached, only user-created playlists,
 * not-owned names stripped. The single answer to "what chapters of my
 * life do you know?" — search results alone fragment the narrative.
 */
export async function mcpGetEras(
  ctx: McpAuthContext,
  input: GetErasInput
): Promise<McpToolResult<CanonicalEraList>> {
  return withAudit(ctx, 'get_eras', input, async () => {
    const [eras, chapters] = await Promise.all([
      narrativeLifeEraService.listEras(ctx.user.id, { limit: 500 }),
      narrativeStoryChapterService.listChapters(ctx.user.id, { limit: 5000 }),
    ]);
    const canonical = buildCanonicalEraList(eras, chapters);
    const provenance = bundleFromSources(
      canonical.eras.map((era) => ({
        artifact_type: 'narrative_life_era',
        artifact_id: era.id,
        relation: 'canonical_era',
        excerpt: era.title,
        occurred_at: era.time_start ?? undefined,
      }))
    );
    return {
      result: wrapResult(ctx, canonical, provenance),
      artifactIds: canonical.eras.map((era) => era.id),
    };
  });
}

/**
 * Entity References for connected AIs: linked stories in chronology order
 * with occurred dates + provenance citations. Archived entities are hidden
 * here (mirrors search_entities excludeArchived); the owner still sees and
 * can restore them in-app. Cite citationId + provenance in answers.
 */
export async function mcpGetEntityReferences(
  ctx: McpAuthContext,
  input: { id: string; limit?: number; _version?: string }
): Promise<McpToolResult<{ references: Record<string, unknown> | null }>> {
  return withAudit(ctx, 'get_entity_references', input, async () => {
    const rawId = input.id.replace(/^(char_|omega_)/, '');
    if (!UUID_RE.test(rawId)) {
      return { result: wrapResult(ctx, { references: null }, emptyProvenance()) };
    }
    const { loadEntityReferences } = await import(
      '../services/entities/entityReferencesService'
    );
    const { referencesVisibleToConnectedAi } = await import(
      '../services/entities/entityReferences'
    );
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
    const loaded = await loadEntityReferences(ctx.user.id, rawId, { limit });
    if (!loaded || !referencesVisibleToConnectedAi(loaded.entity)) {
      return { result: wrapResult(ctx, { references: null }, emptyProvenance()) };
    }
    const provenance = bundleFromSources(
      loaded.references.map((ref) => ({
        artifact_type: 'journal_entry',
        artifact_id: ref.citationId,
        relation: 'entity_reference',
        excerpt: ref.excerpt || ref.title,
        occurred_at: ref.occurredAt ?? undefined,
      }))
    );
    return {
      result: wrapResult(
        ctx,
        { references: loaded as unknown as Record<string, unknown> },
        provenance
      ),
      artifactIds: loaded.references.map((ref) => ref.citationId),
    };
  });
}
