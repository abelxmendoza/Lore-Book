import {
  universalBookQueryRequestSchema,
  type UniversalBookQueryResponse,
} from '@lorebook/api-contracts';
import { Router } from 'express';

import { queryEngine } from '../cognition/query/QueryEngine';
import type { TraversalResult } from '../cognition/query/QueryTypes';
import { inferPlaceType } from '../constants/placeTypes';
import { logger } from '../logger';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';
import { asyncHandler } from '../middleware/errorHandler';
import { embeddingService } from '../services/embeddingService';
import {
  queryBookEntities,
  type BookEntityType,
} from '../services/entities/bookEntityQueryService';
import {
  listMentionableEntities,
  matchMentionableEntitiesInText,
} from '../services/entities/entityMentionIndexService';
import {
  BOOK_QUERY_REGISTRY,
  queryBooksForUser,
} from '../services/query/bookQueryRegistry';
import { isGraphBookQueryRequest } from '../services/query/bookQueryIntent';
import { searchEntities } from '../services/search/entitySearchService';
import type { EntitySearchType } from '../services/search/entitySearchTypes';
import { supabaseAdmin } from '../services/supabaseClient';

const router = Router();

const BOOK_ENTITY_TYPES = new Set<BookEntityType>([
  'character',
  'location',
  'organization',
  'skill',
  'project',
  'quest',
  'family',
]);

/**
 * GET /api/entities/book-index?q=&types=&limit=&offset=
 * Shared bounded discovery layer for Books and chatbot entity lookup.
 */
router.get(
  '/book-index',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const types = String(req.query.types ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter((value): value is BookEntityType => BOOK_ENTITY_TYPES.has(value as BookEntityType));
    const limit = Number.parseInt(String(req.query.limit ?? '50'), 10);
    const offset = Number.parseInt(String(req.query.offset ?? '0'), 10);
    const result = await queryBookEntities(req.user!.id, {
      types: types.length ? types : undefined,
      search: String(req.query.q ?? ''),
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.set('Cache-Control', 'private, max-age=15');
    res.json(result);
  }),
);

/**
 * GET /api/entities/query-registry
 * Canonical capabilities behind every "Ask this Book" surface.
 */
router.get('/query-registry', requireAuth, (_req, res) => {
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ books: BOOK_QUERY_REGISTRY });
});

/**
 * POST /api/entities/query
 * Grounded query across one or more Books with normalized provenance.
 */
router.post(
  '/query',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const parsed = universalBookQueryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid book query',
        details: parsed.error.flatten(),
      });
    }
    let result: UniversalBookQueryResponse;
    if (isGraphBookQueryRequest(parsed.data.query)) {
      const execution = await queryEngine.run({
        userId: req.user!.id,
        message: parsed.data.query,
      });
      const bookResult = execution.results.find((item) => item.source === 'books' && !item.skipped);
      result = (bookResult?.raw as UniversalBookQueryResponse | undefined)
        ?? await queryBooksForUser(req.user!.id, parsed.data);
      const graphResult = execution.results.find((item) => item.source === 'graph' && !item.skipped);
      const traversal = graphResult?.raw as TraversalResult | undefined;
      const graphConnections = (traversal?.paths ?? []).map((path) => ({
        fromId: path.nodes[0]?.id ?? '',
        toId: path.nodes.at(-1)?.id ?? '',
        relation: 'graph path',
        reason: path.edges.map((edge, index) =>
          `${path.nodes[index]?.name ?? edge.fromId} —[${edge.type}]→ ${path.nodes[index + 1]?.name ?? edge.toId}`)
          .join(' · '),
      })).filter((connection) => connection.fromId && connection.toId);
      const connections = new Map(
        [...result.connections, ...graphConnections].map((connection) => [
          `${connection.fromId}:${connection.toId}:${connection.relation}`,
          connection,
        ]),
      );
      result = {
        ...result,
        connections: [...connections.values()],
        warnings: graphResult?.error
          ? [...result.warnings, 'Some graph sources were unavailable; only grounded paths from available sources are shown.']
          : result.warnings,
      };
    } else {
      result = await queryBooksForUser(req.user!.id, parsed.data);
    }
    res.json({ success: true, result });
  }),
);

/**
 * GET /api/entities/certified-index
 * Confirmed book entities + pending suggestions — indexed by stable id + mention keys.
 */
router.get(
  '/certified-index',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const entities = await listMentionableEntities(userId);
    res.json({ entities, count: entities.length });
  })
);

const SEARCH_TYPES = new Set<EntitySearchType>([
  'person',
  'organization',
  'place',
  'group',
  'community',
  'skill',
  'event',
  'project',
]);

/**
 * GET /api/entities/search?q=&types=&limit=
 * Search LoreBook entities for correction popover link picker.
 */
router.get(
  '/search',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const q = String(req.query.q ?? '').trim();
    const limitRaw = parseInt(String(req.query.limit ?? '10'), 10);
    const limit = Number.isFinite(limitRaw) ? limitRaw : 10;
    const typesParam = String(req.query.types ?? '')
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t): t is EntitySearchType => SEARCH_TYPES.has(t as EntitySearchType));

    const preferredPreviewType = req.query.previewType
      ? String(req.query.previewType).toUpperCase()
      : undefined;

    const result = await searchEntities({
      userId,
      query: q,
      types: typesParam.length ? typesParam : undefined,
      limit,
      preferredPreviewType,
    });

    res.json(result);
  })
);

/**
 * POST /api/entities/match
 * Match mentionable entities in composer text (server-side validation).
 */
router.post(
  '/match',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const text = String(req.body?.text ?? '').slice(0, 5000);
    const index = await listMentionableEntities(userId);
    const matches = matchMentionableEntitiesInText(text, index);
    res.json({ matches });
  })
);

/**
 * POST /api/entities/auto-update
 * Auto-detect and update entities from conversation
 */
router.post(
  '/auto-update',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { entity_type, entity_id, conversation } = req.body;

    if (!entity_type || !entity_id || !conversation) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
      const { user_message, assistant_message } = conversation;
      const combinedText = `${user_message} ${assistant_message}`;

      // Extract entities from conversation
      const detectedEntities = await extractEntities(combinedText, req.user!.id);

      // Update the main entity based on conversation
      if (entity_type === 'character') {
        await updateCharacterFromConversation(req.user!.id, entity_id, combinedText, detectedEntities);
      } else if (entity_type === 'location') {
        await updateLocationFromConversation(req.user!.id, entity_id, combinedText, detectedEntities);
      } else if (entity_type === 'memory') {
        await updateMemoryFromConversation(req.user!.id, entity_id, combinedText, detectedEntities);
      }

      // Create/update related entities mentioned in conversation
      for (const entity of detectedEntities) {
        if (entity.type === 'character') {
          await ensureCharacterExists(req.user!.id, entity.name, combinedText);
        } else if (entity.type === 'location') {
          await ensureLocationExists(req.user!.id, entity.name, combinedText);
        }
      }

      res.json({
        updated: true,
        entities: detectedEntities
      });
    } catch (error) {
      logger.error({ error }, 'Error auto-updating entities');
      res.status(500).json({ error: 'Failed to update entities' });
    }
  })
);

/**
 * Extract entities from text
 */
async function extractEntities(text: string, userId: string): Promise<Array<{ name: string; type: 'character' | 'location' }>> {
  const entities: Array<{ name: string; type: 'character' | 'location' }> = [];

  // Simple pattern-based extraction (can be enhanced with AI)
  // Character patterns
  const characterPatterns = [
    /\b([A-Z][a-z]+ [A-Z][a-z]+)\b/g, // Full names
    /\b([A-Z][a-z]+)\b/g // Capitalized words
  ];

  // Location patterns
  const locationPatterns = [
    /\b(?:in|at|to|from|near|by)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b/g,
    /\b([A-Z][a-z]+ (?:Street|Avenue|Road|Park|Beach|City|State|Country))\b/g
  ];

  for (const pattern of characterPatterns) {
    const matches = text.matchAll(pattern);
    for (const match of matches) {
      const name = (match[1] || match[0]).trim();
      if (name.length > 2 && !entities.find(e => e.name === name)) {
        entities.push({ name, type: 'character' });
      }
    }
  }

  for (const pattern of locationPatterns) {
    const matches = text.matchAll(pattern);
    for (const match of matches) {
      const name = (match[1] || match[0]).trim();
      if (name.length > 2 && !entities.find(e => e.name === name)) {
        entities.push({ name, type: 'location' });
      }
    }
  }

  return entities;
}

/**
 * Update character from conversation
 */
async function updateCharacterFromConversation(
  userId: string,
  characterId: string,
  conversationText: string,
  detectedEntities: Array<{ name: string; type: string }>
) {
  // Extract character info from conversation
  const summary = conversationText.substring(0, 500);
  
  // Get embedding for semantic search
  const embedding = await embeddingService.embedText(conversationText);

  await supabaseAdmin
    .from('characters')
    .update({
      summary: summary,
      embedding: embedding,
      updated_at: new Date().toISOString()
    })
    .eq('id', characterId)
    .eq('user_id', userId);
}

/**
 * Update location from conversation
 */
async function updateLocationFromConversation(
  userId: string,
  locationId: string,
  conversationText: string,
  detectedEntities: Array<{ name: string; type: string }>
) {
  const description = conversationText.substring(0, 500);
  const embedding = await embeddingService.embedText(conversationText);

  await supabaseAdmin
    .from('locations')
    .update({
      description: description,
      embedding: embedding,
      updated_at: new Date().toISOString()
    })
    .eq('id', locationId)
    .eq('user_id', userId);
}

/**
 * Update memory from conversation
 */
async function updateMemoryFromConversation(
  userId: string,
  memoryId: string,
  conversationText: string,
  detectedEntities: Array<{ name: string; type: string }>
) {
  // Extract tags and metadata
  const tags: string[] = [];
  detectedEntities.forEach(entity => {
    if (entity.type === 'character' || entity.type === 'location') {
      tags.push(entity.name.toLowerCase());
    }
  });

  await supabaseAdmin
    .from('journal_entries')
    .update({
      tags: tags,
      updated_at: new Date().toISOString()
    })
    .eq('id', memoryId)
    .eq('user_id', userId);
}

/**
 * Ensure character exists, create if not
 */
async function ensureCharacterExists(userId: string, name: string, context: string) {
  const { data: existing } = await supabaseAdmin
    .from('characters')
    .select('id')
    .eq('user_id', userId)
    .eq('name', name)
    .single();

  if (!existing) {
    const embedding = await embeddingService.embedText(name);
    await supabaseAdmin
      .from('characters')
      .insert({
        user_id: userId,
        name: name,
        summary: `Mentioned in: ${context.substring(0, 200)}`,
        embedding: embedding
      });
  }
}

/**
 * Ensure location exists, create if not
 */
async function ensureLocationExists(userId: string, name: string, context: string) {
  const normalizedName = name.toLowerCase().trim();
  
  const { data: existing } = await supabaseAdmin
    .from('locations')
    .select('id')
    .eq('user_id', userId)
    .eq('normalized_name', normalizedName)
    .single();

  if (!existing) {
    const embedding = await embeddingService.embedText(name);
    const inferredType = inferPlaceType(name, context);
    const { data: created } = await supabaseAdmin
      .from('locations')
      .insert({
        user_id: userId,
        name: name,
        normalized_name: normalizedName,
        type: inferredType,
        metadata: { description: `Mentioned in: ${context.substring(0, 200)}` },
        embedding: embedding,
      })
      .select('id')
      .single();

    if (created?.id) {
      const { placeEnrichmentService } = await import('../services/placeEnrichmentService');
      await placeEnrichmentService.enrichFromText(userId, created.id, `${name} ${context}`).catch(() => {});
    }
  } else {
    const { placeEnrichmentService } = await import('../services/placeEnrichmentService');
    await placeEnrichmentService.enrichFromText(userId, existing.id, `${name} ${context}`).catch(() => {});
  }
}

/**
 * GET /api/entities/:id/references
 * References panel data: linked stories/memories in chronology order with
 * occurred dates + provenance citations, mention count/range, related
 * entities (recorded labels only), aliases/handles, identity warnings.
 * Owner view includes archived entities so they can be restored in-app;
 * connected AIs get the archived-hidden MCP surface instead.
 */
router.get(
  '/:id/references',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const entityId = String(req.params.id);
    const limitRaw = parseInt(String(req.query.limit ?? '100'), 10);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(limitRaw, 1), 200)
      : 100;
    const { loadEntityReferences } = await import(
      '../services/entities/entityReferencesService'
    );
    const result = await loadEntityReferences(req.user!.id, entityId, { limit });
    if (!result) {
      return res.status(404).json({ error: 'Entity not found' });
    }
    res.json({ success: true, ...result });
  }),
);

/**
 * GET /api/entities/sweep/proposals
 * Character sweep confirm queue: Wisp 👻 proposes retypes, duplicate
 * merges, junk archives, relationship signals (blocked / one-night /
 * ended — known lore, kept out of people-who-matter), and subtitle fixes.
 * Read-only: nothing mutates until the owner approves a proposal.
 */
router.get(
  '/sweep/proposals',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { loadSweepProposals } = await import(
      '../services/characters/characterSweepService'
    );
    const proposals = await loadSweepProposals(req.user!.id);
    const { summarizeSweepProposals } = await import(
      '../services/characters/characterSweep'
    );
    res.json({
      success: true,
      proposals,
      count: proposals.length,
      summary: summarizeSweepProposals(proposals),
    });
  }),
);

/**
 * POST /api/entities/sweep/decide { proposalId, decision, editedValue? }
 * The owner's tap is the only mutation path. Proposals are regenerated
 * server-side and matched by id; client payloads are never trusted beyond
 * a validated edited value. Decisions record an audit snapshot for undo.
 */
router.post(
  '/sweep/decide',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const proposalId = String(req.body?.proposalId ?? '');
    const decision = String(req.body?.decision ?? '');
    if (!proposalId || !['approve', 'reject', 'edit'].includes(decision)) {
      return res.status(400).json({ error: 'proposalId and decision (approve|reject|edit) required' });
    }
    const editedValue =
      typeof req.body?.editedValue === 'string' ? req.body.editedValue : undefined;
    const { decideSweepProposal } = await import(
      '../services/characters/characterSweepService'
    );
    const result = await decideSweepProposal(
      req.user!.id,
      proposalId,
      decision as 'approve' | 'reject' | 'edit',
      editedValue,
    );
    if (!result) {
      return res.status(404).json({ error: 'Proposal not found or already decided' });
    }
    res.json({ success: true, ...result });
  }),
);

/**
 * POST /api/entities/sweep/undo { proposalId }
 * Restores the pre-decision snapshot recorded at decide time.
 */
router.post(
  '/sweep/undo',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const proposalId = String(req.body?.proposalId ?? '');
    if (!proposalId) {
      return res.status(400).json({ error: 'proposalId required' });
    }
    const { undoSweepDecision } = await import(
      '../services/characters/characterSweepService'
    );
    const result = await undoSweepDecision(req.user!.id, proposalId);
    if (!result) {
      return res.status(404).json({ error: 'No decision to undo for this proposal' });
    }
    res.json({ success: true, ...result });
  }),
);

/**
 * POST /api/entities/sweep/decide-batch
 * One tap applies STRUCTURAL fixes only (confidence high: mechanical
 * type/duplicate/fragment). Truth judgments (relationship, subtitle,
 * employer evidence) are never bulk-applied — they stay manual.
 * Server regenerates proposals; client sends nothing to trust.
 */
router.post(
  '/sweep/decide-batch',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { decideSweepBatchObvious } = await import(
      '../services/characters/characterSweepService'
    );
    const result = await decideSweepBatchObvious(req.user!.id);
    res.json({ success: true, ...result });
  }),
);

/** POST /api/entities/sweep/undo-batch { batchId } */
router.post(
  '/sweep/undo-batch',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const batchId = String(req.body?.batchId ?? '');
    if (!batchId) return res.status(400).json({ error: 'batchId required' });
    const { undoSweepBatch } = await import(
      '../services/characters/characterSweepService'
    );
    const result = await undoSweepBatch(req.user!.id, batchId);
    res.json({ success: true, ...result });
  }),
);

/**
 * GET /api/entities/sweep/history
 * Every recorded sweep decision, newest first — undo is not limited to
 * the last in-session decision. Read-only.
 */
router.get(
  '/sweep/history',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { loadSweepDecisionHistory } = await import(
      '../services/characters/characterSweepService'
    );
    const history = await loadSweepDecisionHistory(req.user!.id);
    res.json({ success: true, history, count: history.length });
  }),
);

/**
 * POST /api/entities/sweep/repair-reflections
 * Owner-tapped, idempotent repair: replay approved archive/retype
 * decisions so Groups/People/Places match them (approvals recorded
 * before the reflection contract only stamped sweep metadata).
 * Archive only, never delete.
 */
router.post(
  '/sweep/repair-reflections',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { repairSweepReflections } = await import(
      '../services/characters/characterSweepService'
    );
    const result = await repairSweepReflections(req.user!.id);
    res.json({ success: true, ...result });
  }),
);

export default router;
