// =====================================================
// CONVERSATION INGESTION PIPELINE
// Purpose: Process messages through full pipeline
// =====================================================

import { logger } from '../../logger';
import { retryWithExponentialBackoff } from '../../lib/openaiRetry';
import { config } from '../../config';
import { isIndividualPersonName } from '../../utils/personNameValidation';
import { detectAIUncertainty } from '../../utils/aiUncertainty';
import { supabaseAdmin } from '../supabaseClient';
import { memoryFeedbackBus, type MemoryFeedbackEvent } from '../memoryFeedbackBus';
import { normalizationService } from './normalizationService';
import { semanticExtractionService } from './semanticExtractionService';
import { eventAssemblyService } from './eventAssemblyService';
import { pipelineRunService } from '../ingestion/pipelineRunService';
import { multiEventSplittingService } from './multiEventSplittingService';
import { correctionResolutionService } from './correctionResolutionService';
import { entryEnrichmentService } from '../entryEnrichmentService';
import { knowledgeTypeEngineService } from '../knowledgeTypeEngineService';
import { irCompiler } from '../compiler/irCompiler';
import { dependencyGraph } from '../compiler/dependencyGraph';
import { memoryConsolidationService } from '../compiler/memoryConsolidationService';
import { entityRegistry } from '../entityRegistry';
import { buildMessageLexicalSignals } from '../ontology/messageLexicalMetadataService';
import { semanticConversionService } from './semanticConversion';
import {
  linkContextualEvents,
  resolveAmbiguousEntity,
  updateHouseholdHypotheses,
  learnAlias,
} from './contextualIntelligence';
import { eventImpactDetector } from './eventImpactDetector';
import { eventCausalDetector } from './eventCausalDetector';
import { entityAttributeDetector } from './entityAttributeDetector';
import { skillNetworkBuilder } from './skillNetworkBuilder';
import { groupNetworkBuilder } from './groupNetworkBuilder';
import { romanticRelationshipDetector } from './romanticRelationshipDetector';
import { ingestRomanticLexicalFromMessage } from '../romanticLexicalIngestionService';
import { ingestRelationshipPeripheralsFromMessage } from '../relationshipPeripheralService';
import { hasRomanticSignals } from '../ontology/romanticIntelligence';
import {
  hasQuestSignal,
  hasProgressSignal,
  hasSkillSignal,
  hasProjectSignal,
  hasInterestSignal,
  hasLifeChangeSignal,
  hasSelfAttributeSignal,
  hasWorkoutSignal,
  hasBiometricSignal,
} from './extractionSignals';
import { hasVicariousRelationshipSignals } from '../ontology/vicariousRelationshipIntelligence';
import { relationshipDriftDetector } from './relationshipDriftDetector';
import { relationshipCycleDetector } from './relationshipCycleDetector';
import { breakupDetector } from './breakupDetector';
import { extractAndLogInteraction } from './romanticInteractionExtractor';
import {
  organizationTimelineBuilder,
  locationTimelineBuilder,
  getOrganizationIdsForCharacters,
} from './entityTimelineBuilder';
import { workoutEventDetector } from './workoutEventDetector';
import { biometricExtractor } from './biometricExtractor';
import { gymSocialDetector } from './gymSocialDetector';
import { interestDetector } from './interestDetector';
import { interestTracker } from './interestTracker';
import { queueExtractedUnitForReview } from './ingestionMemoryBridge';
import type { Message, Utterance, ExtractedUnit, NormalizationResult } from '../../types/conversationCentered';
import { questExtractor } from '../quests/questExtractor';
import { skillExtractionService } from '../skills/skillExtractionService';
import { questService } from '../quests/questService';
import { ingestConversationER } from '../unifiedErIngestion';
import { eventCandidateService } from '../eventCandidates/eventCandidateService';
import { dayOccasionService } from '../continuityRuntime/arcs/dayOccasionService';
import { narrativeContinuityService } from '../narrativeContinuityService';
import { groupCandidateService } from '../groupCandidateService';
import { shadowModeOrchestrator } from '../ingestion/shadowMode';
import { hybridExtractor, type HybridExtractionResult } from './hybridExtractor';
import { IngestionCostMeter } from '../ingestion/ingestionCostMeter';
import { evaluateEntityCandidates } from '../ontology/entityCandidateGate';
import { classifyIngestionScope, isLoreBookProductName } from '../chat/metaConversationClassifier';
import { StageTimer } from '../../lib/stageTimer';
import { resolveAllTemporalAnchorsInTimezone } from '../../utils/temporalAnchorResolver';
import {
  collectAdditionalTemporalReferences,
  mapTemporalWindowToIngestionRef,
} from '../../utils/temporalResolver';
import { scanTemporalMentionsInTimezone, hasHistoricalDistanceCue } from '../ontology/temporalLexicon';
import { temporalAnchorProfileService } from '../temporal/temporalAnchorProfileService';
import {
  resolveEventRelativeAnchor,
  hasEventRelativeCue,
  type DatedEvent,
} from '../../utils/eventRelativeResolver';
import { episodeSegmentationTrigger } from './episodeSegmentationTrigger';
import { selfCharacterService } from '../selfCharacterService';

export function eventContextFromChatMessageMetadata(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const loreContext = (metadata as Record<string, unknown>).lore_context;
  if (!loreContext || typeof loreContext !== 'object') return undefined;
  const focus = (loreContext as Record<string, unknown>).focus;
  if (!focus || typeof focus !== 'object') return undefined;
  const focusRecord = focus as Record<string, unknown>;
  if (focusRecord.entityType !== 'event') return undefined;
  const entityId = typeof focusRecord.entityId === 'string' ? focusRecord.entityId.trim() : '';
  return entityId || undefined;
}

/** Imported lore carries its real occurrence date in metadata; honor it. */
export function occurredAtFromChatMessageMetadata(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const v = (metadata as Record<string, unknown>).occurredAt;
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isFinite(t) && t <= Date.now() ? new Date(t).toISOString() : undefined;
}

type IngestionFocusContext = {
  id: string;
  name: string;
  type: 'character' | 'location' | 'organization';
  aliases: string[];
};

function focusRefFromChatMessageMetadata(metadata: unknown): {
  entityId: string;
  entityType: string;
} | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const loreContext = (metadata as Record<string, unknown>).lore_context;
  if (!loreContext || typeof loreContext !== 'object') return null;
  const focus = (loreContext as Record<string, unknown>).focus;
  if (!focus || typeof focus !== 'object') return null;
  const record = focus as Record<string, unknown>;
  const entityId = typeof record.entityId === 'string' ? record.entityId.trim() : '';
  const entityType = typeof record.entityType === 'string' ? record.entityType.toLowerCase() : '';
  return entityId ? { entityId, entityType } : null;
}

async function resolveTenantOwnedIngestionFocus(
  userId: string,
  metadata: unknown,
): Promise<IngestionFocusContext | null> {
  const ref = focusRefFromChatMessageMetadata(metadata);
  if (!ref || !['character', 'location', 'organization'].includes(ref.entityType)) return null;
  const table = ref.entityType === 'character'
    ? 'characters'
    : ref.entityType === 'location'
      ? 'locations'
      : 'organizations';
  const aliasColumn = ref.entityType === 'character' ? 'alias' : 'aliases';
  const { data, error } = await supabaseAdmin
    .from(table)
    .select(`id, name, ${aliasColumn}`)
    .eq('user_id', userId)
    .eq('id', ref.entityId)
    .maybeSingle();
  if (error || !data?.id || !data?.name) return null;
  const aliases = Array.isArray((data as Record<string, unknown>)[aliasColumn])
    ? ((data as Record<string, unknown>)[aliasColumn] as unknown[]).filter((value): value is string => typeof value === 'string')
    : [];
  return {
    id: data.id as string,
    name: data.name as string,
    type: ref.entityType as IngestionFocusContext['type'],
    aliases,
  };
}

/**
 * Main ingestion pipeline for conversation messages
 */
export class ConversationIngestionPipeline {
  /**
   * Ingest a message from chat_messages table (fire-and-forget compatible)
   * This is the primary entry point for chat integration
   */
  async ingestFromChatMessage(
    userId: string,
    chatMessageId: string,
    sessionId: string,
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
    force?: boolean,
    // Optional: only the queue worker has a pipeline_runs row to record
    // async event-assembly failures against (see ingestMessageCore's use of
    // this). Callers without one (e.g. conversationalOrchestrationService)
    // simply omit it — failures there stay logger-only, as before.
    runId?: string
  ): Promise<{ entityResolutionFailed?: boolean }> {
    const pipelineStart = Date.now();
    try {
      // Get the chat message
      const { data: chatMessage, error: msgError } = await supabaseAdmin
        .from('chat_messages')
        .select('*')
        .eq('id', chatMessageId)
        .eq('user_id', userId)
        .single();

      if (msgError || !chatMessage) {
        logger.warn({ error: msgError, chatMessageId, userId }, 'Chat message not found for ingestion');
        return {};
      }

      // Nothing to extract from an empty/whitespace message — skip before doing
      // any session mapping or downstream scheduling.
      if (typeof chatMessage.content !== 'string' || chatMessage.content.trim().length === 0) {
        logger.debug({ chatMessageId, userId }, 'Chat message has no content; skipping ingestion');
        return {};
      }

      // Prefer the durable row's session_id over the job payload. Recovery /
      // requeue paths historically enqueued with sessionId: '' which would
      // otherwise create a shadow conversation_session or attach to the wrong
      // thread when mapping chat → conversation.
      const rowSessionId =
        typeof chatMessage.session_id === 'string' ? chatMessage.session_id.trim() : '';
      const jobSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
      const resolvedSessionId = rowSessionId || jobSessionId;
      if (!resolvedSessionId) {
        logger.warn(
          { chatMessageId, userId },
          'Chat message has no session_id; skipping ingestion to avoid orphan session mapping',
        );
        return {};
      }
      if (jobSessionId && rowSessionId && jobSessionId !== rowSessionId) {
        logger.warn(
          { chatMessageId, userId, jobSessionId, rowSessionId },
          'Ingestion job sessionId mismatches chat_messages.session_id; using row value',
        );
      }

      // Bind an explicit "my stage name is X" claim to the protagonist before
      // generic entity extraction sees X and risks creating a duplicate person.
      await selfCharacterService.captureExplicitStageName(
        userId,
        chatMessage.content,
        chatMessageId,
      );
      await selfCharacterService.capturePreferredStageNameCorrection(
        userId,
        chatMessage.content,
        chatMessageId,
      );

      // Check if already ingested (avoid duplicate processing). Skipped on a
      // forced re-ingest (a correction) — the caller has already tombstoned the
      // stale derivations and wants fresh ones from the corrected text.
      if (!force) {
        const { data: existing } = await supabaseAdmin
          .from('conversation_messages')
          .select('id')
          .eq('metadata->>chat_message_id', chatMessageId)
          .single();

        if (existing) {
          logger.debug({ chatMessageId, conversationMessageId: existing.id }, 'Message already ingested');
          return {};
        }
      }

      // Map chat session to conversation session
      const conversationSessionId = await this.ensureConversationSession(userId, resolvedSessionId);

      // Map sender
      const sender: 'USER' | 'AI' = chatMessage.role === 'user' ? 'USER' : 'AI';
      const eventContext = eventContextFromChatMessageMetadata(chatMessage.metadata);
      const ingestionFocus = await resolveTenantOwnedIngestionFocus(userId, chatMessage.metadata);
      const focusedEntityContext = ingestionFocus
        ? {
            type: ingestionFocus.type === 'character'
              ? 'CHARACTER' as const
              : ingestionFocus.type === 'location'
                ? 'LOCATION' as const
                : 'ENTITY' as const,
            id: ingestionFocus.id,
          }
        : undefined;

      // Ingest the message (with chat_message_id in metadata for linking)
      const result = await this.ingestMessage(
        userId,
        conversationSessionId,
        sender,
        chatMessage.content,
        conversationHistory,
        eventContext,
        focusedEntityContext,
        { chatMessageId, sourceCreatedAt: occurredAtFromChatMessageMetadata(chatMessage.metadata) ?? chatMessage.created_at, focus: ingestionFocus ?? undefined },
        runId
      );

      // Compare direct user corrections and focus statements against the
      // canonical Projects Book after evidence ingestion. This is intentionally
      // narrow: it updates owned existing projects only, never creates entities,
      // and records unresolved focus labels instead of guessing.
      if (chatMessage.role === 'user') {
        const stateStartedAt = Date.now();
        try {
          const { applyCanonicalStateFromMessage } = await import('../canonicalState');
          const stateResult = await applyCanonicalStateFromMessage({
            userId,
            sourceMessageId: chatMessageId,
            text: chatMessage.content,
            now: chatMessage.created_at ?? new Date().toISOString(),
          });
          const { cognitiveObservatory } = await import('../cognitiveObservatory');
          const observedAt = chatMessage.created_at ?? new Date().toISOString();
          cognitiveObservatory.recordStage({
            userId,
            sourceId: chatMessageId,
            trace: {
              stage: 'SEMANTIC_EXTRACTION',
              status: result.unitIds.length <= 6 ? 'PASS' : 'WARN',
              startedAt: observedAt,
              durationMs: 0,
              counts: { inputs: 1, outputs: result.unitIds.length },
              decisions: [result.unitIds.length <= 6 ? 'BOUNDED_UNITS' : 'HIGH_UNIT_COUNT'],
              downstreamEffects: ['ASSERTION_CANDIDATES_READY'],
            },
          });
          cognitiveObservatory.recordStage({
            userId,
            sourceId: chatMessageId,
            trace: {
              stage: 'GOVERNANCE',
              status: stateResult.quality.legacyNonAtomicWrites > 0 ? 'WARN' : stateResult.governance.length > 0 ? 'PASS' : 'SKIPPED',
              startedAt: observedAt,
              durationMs: 0,
              counts: {
                inputs: stateResult.governance.length,
                outputs: stateResult.quality.governanceAutomatic,
                discarded: stateResult.quality.governanceReviewRequired,
              },
              decisions: stateResult.governance.map((decision) => `${decision.envelope.intent}:${decision.envelope.category}:${decision.outcome}`),
              downstreamEffects: stateResult.governance.flatMap((decision) =>
                decision.envelope.affectedProjections.map((projection) => `AFFECTS_AFTER_APPLY:${projection}`),
              ),
              error: stateResult.quality.legacyNonAtomicWrites > 0
                ? 'Compatibility writes are policy-authorized but not yet mutation+audit atomic.'
                : undefined,
            },
          });
          cognitiveObservatory.recordStage({
            userId,
            sourceId: chatMessageId,
            trace: {
              stage: 'ENTITY_RESOLUTION',
              status: result.entityResolutionFailed ? 'WARN' : 'PASS',
              startedAt: observedAt,
              durationMs: 0,
              counts: {
                outputs: result.resolvedEntityIds.length + result.resolvedLocationIds.length,
                reused: result.resolvedEntityIds.length + result.resolvedLocationIds.length,
                created: result.promotedEntities.filter((entity) => entity.created).length,
              },
              decisions: result.entityResolutionFailed ? ['DEGRADED_BOOK_MATCH_FALLBACK'] : ['CANONICAL_RESOLUTION'],
              downstreamEffects: ['ENTITY_LINKS_READY'],
            },
          });
          cognitiveObservatory.recordStage({
            userId,
            sourceId: chatMessageId,
            trace: {
              stage: 'CANONICAL_STATE',
              status: stateResult.failed.length > 0 ? 'WARN' : stateResult.transitions.length > 0 ? 'PASS' : 'SKIPPED',
              startedAt: observedAt,
              durationMs: Date.now() - stateStartedAt,
              counts: {
                inputs: stateResult.transitions.length,
                outputs: stateResult.applied.length + stateResult.unchanged.length,
                updated: stateResult.quality.stateTransitionsApplied,
                reused: stateResult.quality.canonicalProjectsReused,
                discarded: stateResult.failed.length,
              },
              decisions: stateResult.transitions.map((transition) => `${transition.type}:${transition.subject}`),
              downstreamEffects: stateResult.applied.map((transition) => `${transition.before ?? 'none'} -> ${transition.after}`),
            },
          });
          if (runId && (stateResult.transitions.length > 0 || stateResult.failed.length > 0)) {
            await pipelineRunService.recordStep(runId, {
              step: 'CANONICAL_STATE',
              success: stateResult.failed.length === 0,
              duration_ms: Date.now() - stateStartedAt,
              row_count: stateResult.quality.stateTransitionsApplied,
              metadata: stateResult.quality,
            }).catch((stepError) => {
              logger.warn({ stepError, runId }, 'Could not append canonical-state diagnostic step');
            });
          }
        } catch (err) {
          logger.warn({ err, userId, chatMessageId }, 'Canonical state update failed without blocking ingestion');
          if (runId) {
            await pipelineRunService.recordStep(runId, {
              step: 'CANONICAL_STATE',
              success: false,
              duration_ms: Date.now() - stateStartedAt,
              error: err instanceof Error ? err.message : String(err),
            }).catch((stepError) => {
              logger.warn({ stepError, runId }, 'Could not append canonical-state failure diagnostic');
            });
          }
        }
      }

      // Blueprint 15 — shadow-only cognitive update evaluation. This compares
      // the new evidence against conservative transition rules and produces a
      // projection-impact plan. It never writes canon, refreshes projections,
      // or delays ingestion; promotion requires evaluation first.
      if (chatMessage.role === 'user') {
        setImmediate(() => {
          void import('../cognitiveUpdate')
            .then(({ runCognitiveUpdateShadow }) =>
              runCognitiveUpdateShadow({
                evidenceId: chatMessageId,
                userId,
                content: chatMessage.content,
                source: 'chat_message',
                authorRole: 'user',
                recordedAt: chatMessage.created_at ?? new Date().toISOString(),
                entityIds: result.resolvedEntityIds,
                unitIds: result.unitIds,
                confidence: result.entityResolutionFailed ? 0.55 : 0.8,
              }),
            )
            .catch((err) => {
              logger.debug({ err, userId, chatMessageId }, 'Cognitive update shadow skipped');
            });
        });
      }

      // Link conversation message back to chat message via metadata
      await supabaseAdmin
        .from('conversation_messages')
        .update({
          metadata: {
            chat_message_id: chatMessageId,
            chat_session_id: resolvedSessionId,
            ...(eventContext ? { event_context_id: eventContext } : {}),
          },
        })
        .eq('id', result.messageId);

      // Carry resolved entity/location ids + lexical signals onto chat_messages.
      const existingMeta = (chatMessage.metadata as Record<string, unknown> | null) ?? {};
      const lexicalSignals = buildMessageLexicalSignals(chatMessage.content);
      const shouldUpdateMeta =
        result.resolvedEntityIds.length > 0 ||
        result.resolvedLocationIds.length > 0 ||
        lexicalSignals != null ||
        Object.prototype.hasOwnProperty.call(existingMeta, 'lexical_signals');

      if (shouldUpdateMeta) {
        await supabaseAdmin
          .from('chat_messages')
          .update({
            metadata: {
              ...existingMeta,
              ...(result.resolvedEntityIds.length > 0 ? { entity_ids: result.resolvedEntityIds } : {}),
              ...(result.resolvedLocationIds.length > 0 ? { location_ids: result.resolvedLocationIds } : {}),
              lexical_signals: lexicalSignals,
            },
          })
          .eq('id', chatMessageId)
          .eq('user_id', userId);
      }

      // Publish feedback so the polling endpoint can surface it to the UI
      setImmediate(() => {
        this.buildAndPublishFeedback(
          userId,
          chatMessageId,
          result.utteranceIds,
          pipelineStart,
          result.promotedEntities
        ).catch(err => {
          logger.warn({ err, chatMessageId }, 'Failed to build memory feedback (non-critical)');
        });
      });

      // Persist newly-created entities onto the assistant reply's own row —
      // the memory feedback bus above only updates the live client view, so a
      // page reload (or a different session) would otherwise keep showing the
      // stale/incomplete mentionedEntities this turn was generated with.
      if (result.promotedEntities.length > 0) {
        void this.patchAssistantMentionedEntities(
          userId,
          (chatMessage as { session_id?: string }).session_id,
          (chatMessage as { turn_number?: number | null }).turn_number ?? null,
          result.promotedEntities.map((e) => ({
            id: e.characterId,
            name: e.name,
            type: 'character' as const,
            confidence: 1,
            provenance: 'character_book' as const,
          }))
        );
      }

      // Debounced lore inference (graph, places, orgs, public figures, standing).
      const { inferenceOrchestrator } = await import('../inference/inferenceOrchestrator');
      inferenceOrchestrator.schedule(userId, 'chat_message');
      episodeSegmentationTrigger.schedule(userId, conversationSessionId);

      // Association graph: accumulate evidence-gated ties (association before
      // membership). Fire-and-forget + env-gated; never blocks ingestion.
      setImmediate(() => {
        void import('../associations/associationIngestionService')
          .then(({ associationIngestionService }) =>
            associationIngestionService.ingestMessage({
              userId,
              text: chatMessage.content,
              messageId: chatMessageId,
            }),
          )
          .catch((err) => logger.debug({ err, chatMessageId }, 'association ingestion skipped'));
      });

      return { entityResolutionFailed: result.entityResolutionFailed };
    } catch (error) {
      // This runs in the durable background worker, not on the response path.
      // Re-throw so the job is marked retryable/dead instead of falsely
      // reporting COMPLETED when no lore was stored.
      logger.error(
        { error, chatMessageId, userId, sessionId },
        'Failed to ingest chat message'
      );
      throw error;
    }
  }

  /**
   * Merge newly-created entities into the assistant reply paired with this user
   * message (same session_id + turn_number, role='assistant'), so the chip/pill
   * highlighting is correct on reload — not just in the live client session that
   * happened to be open when the entity was created moments after the reply
   * already streamed. Best-effort: never throws into the ingestion job.
   */
  private async patchAssistantMentionedEntities(
    userId: string,
    sessionId: string | undefined,
    turnNumber: number | null,
    newEntities: Array<{ id: string; name: string; type: 'character' | 'event'; confidence: number; provenance: string }>
  ): Promise<void> {
    if (!sessionId || turnNumber == null || newEntities.length === 0) return;
    try {
      const { data: assistantRow } = await supabaseAdmin
        .from('chat_messages')
        .select('id, metadata')
        .eq('user_id', userId)
        .eq('session_id', sessionId)
        .eq('turn_number', turnNumber)
        .eq('role', 'assistant')
        .maybeSingle();
      if (!assistantRow) return;

      const existingMeta = (assistantRow.metadata as Record<string, unknown> | null) ?? {};
      const existingEntities = Array.isArray(existingMeta.mentionedEntities)
        ? (existingMeta.mentionedEntities as Array<{ id: string }>)
        : [];
      const byId = new Map(existingEntities.map((e) => [e.id, e]));
      for (const entity of newEntities) {
        if (!byId.has(entity.id)) byId.set(entity.id, entity);
      }

      await supabaseAdmin
        .from('chat_messages')
        .update({ metadata: { ...existingMeta, mentionedEntities: [...byId.values()] } })
        .eq('id', assistantRow.id);
    } catch (err) {
      logger.warn(
        { err, userId, sessionId, turnNumber },
        'Failed to patch assistant mentionedEntities (non-critical)'
      );
    }
  }

  /**
   * Query what the pipeline just extracted and publish it to the MemoryFeedbackBus
   * so the client-side cognition panel can display it.
   * All DB errors are swallowed — this is observability, not load-bearing.
   */
  private async buildAndPublishFeedback(
    userId: string,
    chatMessageId: string,
    utteranceIds: string[],
    startedAt: number,
    promotedEntities: Array<{ entityId: string; characterId: string; name: string; created: boolean }> = []
  ): Promise<void> {
    if (utteranceIds.length === 0) return;

    const promotionByEntityId = new Map(promotedEntities.map(p => [p.entityId, p]));

    // Query knowledge units created for this message (linked via utterance_id)
    const { data: kuRows } = await supabaseAdmin
      .from('knowledge_units')
      .select('knowledge_type, content, confidence, emotions, entities, certainty_source, temporal_scope')
      .in('utterance_id', utteranceIds)
      .limit(20) as { data: any[] | null };

    // Query utterances for emotional metadata
    const { data: uttRows } = await supabaseAdmin
      .from('utterances')
      .select('metadata')
      .in('id', utteranceIds) as { data: any[] | null };

    // Check for very-recent contradictions surfaced by the pipeline
    const { data: corrections } = await supabaseAdmin
      .from('correction_records')
      .select('correction_text')
      .eq('user_id', userId)
      .gte('created_at', new Date(startedAt - 5000).toISOString()) // within pipeline run
      .order('created_at', { ascending: false })
      .limit(3) as { data: any[] | null };

    // — Emotional signals ——————————————————————————————————
    const emotions: string[] = [];
    let intensity: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW';
    let isVenting = false;

    for (const u of uttRows ?? []) {
      const meta = u?.metadata ?? {};
      if (Array.isArray(meta.emotions)) emotions.push(...meta.emotions);
      if (meta.intensity === 'HIGH') intensity = 'HIGH';
      else if (meta.intensity === 'MEDIUM' && intensity === 'LOW') intensity = 'MEDIUM';
      if (meta.is_venting) isVenting = true;
    }

    // — Knowledge units ———————————————————————————————————
    const knowledgeUnits = (kuRows ?? []).map((ku: any) => ({
      type: ku.knowledge_type as MemoryFeedbackEvent['knowledgeUnits'][0]['type'],
      content: String(ku.content ?? '').slice(0, 120),
      confidence: Number(ku.confidence ?? 0.5),
      certaintySource: String(ku.certainty_source ?? 'UNKNOWN'),
      temporalScope: (ku.temporal_scope ?? 'UNKNOWN') as MemoryFeedbackEvent['knowledgeUnits'][0]['temporalScope'],
    }));

    // — Entities ——————————————————————————————————————————
    const seenIds = new Set<string>();
    const entitiesDetected: MemoryFeedbackEvent['entitiesDetected'] = [];
    for (const ku of kuRows ?? []) {
      for (const e of (ku.entities ?? []) as any[]) {
        if (e?.id && !seenIds.has(e.id)) {
          seenIds.add(e.id);
          const promotion = promotionByEntityId.get(e.id);
          entitiesDetected.push({
            name: String(e.name ?? ''),
            type: String(e.type ?? 'UNKNOWN'),
            ...(promotion ? { entityId: promotion.characterId, created: promotion.created } : {}),
          });
        }
      }
    }
    // Promoted entities not already surfaced via knowledge_units.entities
    // (e.g. no KU was created for this turn) still need to reach the client.
    for (const p of promotedEntities) {
      if (!seenIds.has(p.entityId)) {
        seenIds.add(p.entityId);
        entitiesDetected.push({ name: p.name, type: 'PERSON', entityId: p.characterId, created: p.created });
      }
    }

    // — Temporal anchor ———————————————————————————————————
    const hasTemporalScope = (kuRows ?? []).some(
      (ku: any) => ku.temporal_scope && ku.temporal_scope !== 'UNKNOWN'
    );

    const feedback: MemoryFeedbackEvent = {
      chatMessageId,
      userId,
      timestamp: new Date().toISOString(),
      processingTimeMs: Date.now() - startedAt,
      pipelineComplete: true,
      knowledgeUnits,
      emotionalSignals: {
        emotions: [...new Set(emotions)].slice(0, 6),
        intensity: emotions.length > 0 ? intensity : null,
        isVenting,
      },
      entitiesDetected: entitiesDetected.slice(0, 8),
      temporalAnchor: { detected: hasTemporalScope },
      contradictionsDetected: (corrections ?? []).map((c: any) => ({
        description: String(c.correction_text ?? 'Potential contradiction detected'),
      })),
    };

    memoryFeedbackBus.publish(chatMessageId, feedback);
    logger.debug({ chatMessageId, knowledgeUnitCount: knowledgeUnits.length }, 'Memory feedback published');
  }

  /** Post-detection hooks shared by lexical + LLM romantic paths. */
  private runRomanticRelationshipFollowUps(
    userId: string,
    rawText: string,
    messageId: string,
    rel: {
      relationshipId: string;
      personId: string;
      personType: 'character' | 'omega_entity';
    },
    options?: { logInteraction?: boolean }
  ): void {
    const { relationshipId, personId } = rel;

    const dateEventPromise = romanticRelationshipDetector
      .detectDateEvent(userId, rawText, relationshipId, personId, messageId);
    void dateEventPromise.catch(err => {
      logger.warn({ err }, 'Date event detection failed');
    });

    const breakupPromise = breakupDetector
      .detectBreakup(userId, rawText, relationshipId, personId, messageId);
    void breakupPromise.then(breakup => {
      if (breakup) {
        logger.debug({ userId, relationshipId }, 'Detected breakup');
      }
    }).catch(err => {
      logger.warn({ err }, 'Breakup detection failed');
    });

    const loveDeclarationPromise = breakupDetector
      .detectLoveDeclaration(userId, rawText, relationshipId, personId, messageId);
    void loveDeclarationPromise.catch(err => {
      logger.warn({ err }, 'Love declaration detection failed');
    });

    if (Math.random() < 0.1) {
      const driftPromise = relationshipDriftDetector
        .detectDrift(userId, relationshipId, personId, rel.personType);
      void driftPromise.then(drift => {
        if (drift) {
          logger.debug(
            { userId, relationshipId, driftType: drift.driftType },
            'Detected relationship drift'
          );
        }
      }).catch(err => {
        logger.warn({ err }, 'Drift detection failed');
      });
    }

    if (Math.random() < 0.05) {
      const cyclesPromise = relationshipCycleDetector
        .detectCycles(userId, relationshipId, personId, rel.personType);
      void cyclesPromise.then(cycles => {
        if (cycles.length > 0) {
          logger.debug(
            { userId, relationshipId, cyclesFound: cycles.length },
            'Detected relationship cycles'
          );
        }
      }).catch(err => {
        logger.warn({ err }, 'Cycle detection failed');
      });
    }

    if (options?.logInteraction !== false) {
      void extractAndLogInteraction(userId, relationshipId, rawText, messageId).catch(err => {
        logger.warn({ err }, 'Interaction extraction failed (non-blocking)');
      });
    }
  }

  /** Detect romantic relationships asynchronously (non-blocking). */
  private async detectRomanticRelationshipsAsync(
    userId: string,
    rawText: string,
    unitIds: string[],
    messageId: string
  ): Promise<void> {
    try {
      const resolved = unitIds.length > 0
        ? await entityRegistry.resolveManyById(unitIds, userId)
        : [];
      const validEntities = resolved
        .map(e => ({
          id: e.id,
          name: e.name,
          type: (e.source === 'character' ? 'character' : 'omega_entity') as 'character' | 'omega_entity',
        }))
        .filter(e => isIndividualPersonName(e.name));

      const scoreRelationships = () => {
        void import('./romanticRelationshipScoring')
          .then(({ romanticRelationshipScoring }) => romanticRelationshipScoring.scoreAllForUser(userId))
          .catch(err => logger.debug({ err, userId }, 'Relationship scoring failed'));
      };

      // Phase 1: lexical fast path — glossary + ontology, no LLM.
      const lexicalResult = await ingestRomanticLexicalFromMessage(
        userId,
        rawText,
        messageId,
        validEntities
      );

      if (lexicalResult.saved > 0) {
        logger.debug(
          { userId, relationshipsFound: lexicalResult.saved },
          'Lexical romantic relationships ingested from live chat'
        );
        scoreRelationships();
        for (const rel of lexicalResult.relationships) {
          this.runRomanticRelationshipFollowUps(
            userId,
            rawText,
            messageId,
            {
              relationshipId: rel.relationshipId,
              personId: rel.personId,
              personType: rel.personType,
            },
            { logInteraction: false }
          );
        }
      }

      // Phase 2: LLM refinement when people are mentioned in knowledge units.
      if (validEntities.length > 0) {
        const relationships = await romanticRelationshipDetector.detectRelationships(
          userId,
          rawText,
          validEntities,
          messageId
        );

        if (relationships.length > 0) {
          logger.debug(
            { userId, relationshipsFound: relationships.length },
            'Detected romantic relationships (LLM)'
          );

          scoreRelationships();

          for (const rel of relationships) {
            const relationshipResult = await supabaseAdmin
              .from('romantic_relationships')
              .select('id')
              .eq('user_id', userId)
              .eq('person_id', rel.personId)
              .eq('person_type', rel.personType)
              .eq('relationship_type', rel.relationshipType)
              .eq('status', rel.status)
              .single();

            const relationship = relationshipResult.data;

            if (relationship) {
              this.runRomanticRelationshipFollowUps(userId, rawText, messageId, {
                relationshipId: relationship.id,
                personId: rel.personId,
                personType: rel.personType,
              });
            }
          }
        }
      }

      // Phase 3: vicarious romantic periphery — other partners of relationship subjects.
      const anchorNames = [
        ...lexicalResult.relationships.map((r) => r.partnerName),
        ...validEntities.map((e) => e.name),
      ];
      await ingestRelationshipPeripheralsFromMessage(userId, rawText, messageId, anchorNames, validEntities);
    } catch (err) {
      logger.warn({ err }, 'Romantic relationship detection failed (non-blocking)');
    }
  }

  /**
   * Ingest a message through the full pipeline
   * @param eventContext - Optional event ID if this message is scoped to a specific event
   * @param entityContext - Optional entity context (character_id, location_id, perception_id, memory_id, etc.)
   */
  async ingestMessage(
    userId: string,
    threadId: string,
    sender: 'USER' | 'AI',
    rawText: string,
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
    eventContext?: string,
    entityContext?: {
      type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP';
      id: string;
    },
    ingestOptions?: { chatMessageId?: string; sourceCreatedAt?: string; focus?: IngestionFocusContext },
    runId?: string
  ): Promise<{
    messageId: string;
    utteranceIds: string[];
    unitIds: string[];
    resolvedEntityIds: string[];
    resolvedLocationIds: string[];
    entityResolutionFailed?: boolean;
    promotedEntities: Array<{ entityId: string; characterId: string; name: string; created: boolean }>;
  }> {
    // Defensive validation — these are required, non-optional inputs. A missing
    // userId/threadId is a programming error upstream, not user content, so fail
    // loudly rather than silently writing orphaned rows.
    if (!userId || typeof userId !== 'string') {
      throw new TypeError('ingestMessage: userId is required');
    }
    if (!threadId || typeof threadId !== 'string') {
      throw new TypeError('ingestMessage: threadId is required');
    }
    if (sender !== 'USER' && sender !== 'AI') {
      throw new TypeError(`ingestMessage: sender must be 'USER' or 'AI', got ${String(sender)}`);
    }

    // Empty / whitespace-only messages carry no extractable content. Skip them
    // cleanly instead of creating empty utterances and firing the whole cluster.
    if (typeof rawText !== 'string' || rawText.trim().length === 0) {
      logger.debug({ userId, threadId }, 'ingestMessage: skipping empty message');
      return {
        messageId: '',
        utteranceIds: [],
        unitIds: [],
        resolvedEntityIds: [],
        resolvedLocationIds: [],
        promotedEntities: [],
      };
    }

    try {
      return await this.ingestMessageCore(
        userId,
        threadId,
        sender,
        rawText,
        conversationHistory,
        eventContext,
        entityContext,
        ingestOptions,
        runId
      );
    } catch (err) {
      logger.error({ error: err, userId, threadId }, 'Failed to ingest message');
      throw err;
    }
  }

  /**
   * Extract temporal references from text using TimeEngine
   */
  private async extractTemporalReferences(
    userId: string,
    normalizedText: string,
    originalText: string,
    referenceDate: Date = new Date(),
  ): Promise<Array<{
    timestamp: Date;
    endTimestamp?: Date;
    precision: import('../timeEngine').TimePrecision;
    confidence: number;
    originalText?: string;
    label?: string;
  }>> {
    const { resolveUserTimezone, clampOccurrenceDate } = await import('../../utils/temporalOccurrence');
    const timezone = await resolveUserTimezone(userId);
    const now = Number.isFinite(referenceDate.getTime()) ? referenceDate : new Date();
    // Per-user birth-year anchor (cached) so "when I was 19" / "in high school"
    // resolve to absolute years instead of defaulting to ingest-time.
    const anchorProfile = await temporalAnchorProfileService.getProfile(userId);
    const text = originalText || normalizedText;
    const references: Array<{
      timestamp: Date;
      endTimestamp?: Date;
      precision: import('../timeEngine').TimePrecision;
      confidence: number;
      originalText?: string;
      label?: string;
    }> = [];

    const seenLabels = new Set<string>();

    for (const mention of scanTemporalMentionsInTimezone(text, now, timezone, anchorProfile)) {
      if (!mention.window) continue;
      const label = mention.window.label;
      if (seenLabels.has(label)) continue;
      seenLabels.add(label);

      const mapped = mapTemporalWindowToIngestionRef(mention.window, mention.phrase);
      references.push({
        timestamp: clampOccurrenceDate(mapped.timestamp, now) ?? now,
        endTimestamp: mapped.endTimestamp
          ? clampOccurrenceDate(mapped.endTimestamp, now) ?? undefined
          : undefined,
        precision: mapped.precision,
        confidence: mapped.confidence,
        originalText: mapped.originalText,
        label: mapped.label,
      });
    }

    for (const mapped of collectAdditionalTemporalReferences(text, now, seenLabels, timezone)) {
      references.push({
        timestamp: clampOccurrenceDate(mapped.timestamp, now) ?? now,
        endTimestamp: mapped.endTimestamp
          ? clampOccurrenceDate(mapped.endTimestamp, now) ?? undefined
          : undefined,
        precision: mapped.precision,
        confidence: mapped.confidence,
        originalText: mapped.originalText,
        label: mapped.label,
      });
    }

    if (references.length === 0) {
      const anchor = resolveAllTemporalAnchorsInTimezone(text, now, timezone);
      if (anchor) {
        const mapped = mapTemporalWindowToIngestionRef(anchor);
        references.push({
          timestamp: clampOccurrenceDate(mapped.timestamp, now) ?? now,
          endTimestamp: mapped.endTimestamp
            ? clampOccurrenceDate(mapped.endTimestamp, now) ?? undefined
            : undefined,
          precision: mapped.precision,
          confidence: mapped.confidence,
          originalText: mapped.originalText,
          label: mapped.label,
        });
      }
    }

    if (references.length === 0) {
      const presentTenseIndicators = /\b(just|recently|now|currently|happening|happened|occurred)\b/gi;
      if (presentTenseIndicators.test(normalizedText)) {
        references.push({
          timestamp: new Date(),
          precision: 'minute',
          confidence: 0.7,
          originalText: 'current time',
        });
      }
    }

    return references.sort((a, b) => b.confidence - a.confidence);
  }

  /**
   * Build temporal_context when no concrete date resolved (extractTemporalReferences
   * returned empty). Honest-occurrence policy:
   *  - Historical-but-undated ("used to", "back then") → DO NOT stamp ingest-time as
   *    the occurrence. Leave start_time absent (consumers like eventAssemblyService
   *    already fall back to created_at = recorded date) and flag occurrence_unknown.
   *  - Otherwise leave occurrence unknown. created_at is the reference clock for
   *    relative parsing, never evidence that the event occurred at ingestion time.
   */
  private async buildUnresolvedTemporalContext(
    userId: string,
    text: string,
    base: Record<string, any>
  ): Promise<Record<string, any>> {
    // 1. Event-relative bound ("before the move") — turns an otherwise-undated
    //    statement into a one-sided ordering bound against a known dated event.
    //    Checked first: "before the move" is neither a historical-distance cue nor
    //    present-tense, so without this it would wrongly default to ingest-time.
    if (hasEventRelativeCue(text)) {
      const events = await this.getDatedEvents(userId);
      const anchor = events.length ? resolveEventRelativeAnchor(text, events) : null;
      if (anchor) {
        return {
          ...base,
          // No start_time (this is a bound, not a point); consumers fall back to
          // created_at for ordering, but the bounds drive biography sequencing.
          ...(anchor.occurredBefore ? { occurred_before: anchor.occurredBefore } : {}),
          ...(anchor.occurredAfter ? { occurred_after: anchor.occurredAfter } : {}),
          relative_to_event_id: anchor.matchedEventId,
          relative_to_event: anchor.matchedEventTitle,
          relation: anchor.relation,
          precision: 'relative',
          confidence: anchor.confidence,
          source: 'event_relative',
        };
      }
    }

    // 2. Historical-but-undated → honest unknown (no fabricated date).
    if (hasHistoricalDistanceCue(text)) {
      return {
        ...base,
        precision: 'unknown',
        confidence: 0.1,
        occurrence_unknown: true,
        source: 'unresolved_past',
      };
    }

    // 3. No temporal expression: preserve an honest unanchored occurrence.
    return {
      ...base,
      precision: 'unknown',
      confidence: 0.1,
      occurrence_unknown: true,
      source: 'unresolved',
    };
  }

  private datedEventsCache = new Map<string, { events: DatedEvent[]; at: number }>();

  /** User's dated resolved events for event-relative anchoring (cached 5 min). */
  private async getDatedEvents(userId: string): Promise<DatedEvent[]> {
    const cached = this.datedEventsCache.get(userId);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.events;
    try {
      const { data } = await supabaseAdmin
        .from('resolved_events')
        .select('id, title, summary, start_time, end_time')
        .eq('user_id', userId)
        .not('start_time', 'is', null)
        .order('start_time', { ascending: false })
        .limit(500);
      const events = (data ?? []) as DatedEvent[];
      this.datedEventsCache.set(userId, { events, at: Date.now() });
      return events;
    } catch {
      return [];
    }
  }

  /**
   * Ensure conversation session exists (map from chat_session if needed)
   */
  private async ensureConversationSession(
    userId: string,
    chatSessionId: string
  ): Promise<string> {
    // If the id is already a conversation_sessions row (a UI thread), use it
    // directly — this keeps ingested memories attached to the thread the user
    // is actually chatting in instead of a parallel shadow session.
    const { data: directRows } = await supabaseAdmin
      .from('conversation_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('id', chatSessionId)
      .limit(1);
    if (directRows?.[0]?.id) {
      return directRows[0].id;
    }

    // Check if conversation session already exists for this chat session.
    // Use limit(1) instead of .single() — multiple duplicate sessions can exist
    // due to prior race conditions, and .single() throws on >1 rows which
    // causes existing to be null and creates yet another duplicate.
    const { data: existingRows } = await supabaseAdmin
      .from('conversation_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('metadata->>chat_session_id', chatSessionId)
      .order('created_at', { ascending: true })
      .limit(1);

    const existing = existingRows?.[0] ?? null;
    if (existing && existing.id) {
      return existing.id;
    }

    // Get chat session details
    const { data: chatSession } = await supabaseAdmin
      .from('chat_sessions')
      .select('*')
      .eq('session_id', chatSessionId)
      .eq('user_id', userId)
      .single();

    // Create conversation session
    const { data: conversationSession, error } = await supabaseAdmin
      .from('conversation_sessions')
      .insert({
        user_id: userId,
        title: chatSession?.metadata?.title || null,
        metadata: {
          chat_session_id: chatSessionId,
          ...(chatSession?.metadata || {}),
        },
      })
      .select('id')
      .single();

    if (error) {
      // 23505 = unique_violation on conversation_sessions_user_chat_session_uidx — lost a
      // race against a concurrent ingestion call that inserted first. Reselect its row
      // instead of failing the job; this is the expected/handled case, not a real error.
      if (error.code === '23505') {
        const { data: raced } = await supabaseAdmin
          .from('conversation_sessions')
          .select('id')
          .eq('user_id', userId)
          .eq('metadata->>chat_session_id', chatSessionId)
          .order('created_at', { ascending: true })
          .limit(1);
        if (raced?.[0]?.id) {
          return raced[0].id;
        }
      }
      throw error;
    }

    if (!conversationSession || !conversationSession.id) {
      throw new Error('Failed to create conversation session: no ID returned');
    }

    return conversationSession.id;
  }

  /**
   * Ensure message is saved (or get existing ID)
   */
  private async ensureMessageSaved(
    userId: string,
    threadId: string,
    sender: 'USER' | 'AI',
    rawText: string
  ): Promise<string> {
    // Check if message already exists (by content and thread)
    const { data: existing } = await supabaseAdmin
      .from('conversation_messages')
      .select('id')
      .eq('session_id', threadId)
      .eq('user_id', userId)
      .eq('content', rawText)
      .eq('role', sender.toLowerCase())
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (existing && existing.id) {
      return existing.id;
    }

    // Create new message
    const { data: message, error } = await supabaseAdmin
      .from('conversation_messages')
      .insert({
        session_id: threadId,
        user_id: userId,
        role: sender.toLowerCase(),
        content: rawText,
      })
      .select('id')
      .single();

    if (error) {
      throw error;
    }

    if (!message || !message.id) {
      throw new Error('Failed to create conversation message: no ID returned');
    }

    return message.id;
  }

  /**
   * Save normalized utterance with enrichment metadata
   */
  private async saveUtterance(
    userId: string,
    messageId: string,
    originalText: string,
    normalized: NormalizationResult,
    enrichment?: import('../entryEnrichmentService').EnrichedEntryMetadata
  ): Promise<Utterance> {
    const { data: utterance, error } = await supabaseAdmin
      .from('utterances')
      .insert({
        message_id: messageId,
        user_id: userId,
        normalized_text: normalized.normalized_text,
        original_text: originalText, // Always preserve original
        language: normalized.language,
        metadata: {
          ...(enrichment ? {
            emotions: enrichment.emotions,
            themes: enrichment.themes,
            people: enrichment.people,
            intensity: enrichment.intensity,
            is_venting: enrichment.is_venting,
          } : {}),
          refinement_level: normalized.refinement_level || 'light',
          original_preserved: normalized.original_preserved !== false,
          corrections: normalized.corrections,
          spanish_terms: normalized.spanish_terms,
        },
      })
      .select('*')
      .single();

    if (error) {
      throw error;
    }

    return utterance;
  }

  /**
   * Detect AI uncertainty markers in text.
   * Delegates to the pure {@link detectAIUncertainty} util (unit-tested).
   */
  private detectAIUncertainty(text: string): {
    uncertainty_markers: string[];
    context_quality: 'high' | 'medium' | 'low';
  } {
    return detectAIUncertainty(text);
  }

  /**
   * Save extracted unit
   */
  private async saveExtractedUnit(
    userId: string,
    utteranceId: string,
    unit: {
      type: string;
      content: string;
      confidence: number;
      temporal_context?: Record<string, any>;
      entity_ids?: string[];
    },
    normalized: NormalizationResult,
    additionalMetadata?: Record<string, any>
  ): Promise<ExtractedUnit> {
    const { data: extractedUnit, error } = await supabaseAdmin
      .from('extracted_units')
      .insert({
        utterance_id: utteranceId,
        user_id: userId,
        type: unit.type,
        content: unit.content,
        confidence: unit.confidence,
        temporal_context: unit.temporal_context || {},
        entity_ids: unit.entity_ids || [],
        metadata: {
          ...additionalMetadata,
          refinement_level: normalized.refinement_level,
          original_preserved: normalized.original_preserved,
          language: normalized.language,
          spanish_terms: normalized.spanish_terms,
        },
      })
      .select('*')
      .single();

    if (error) {
      throw error;
    }

    return extractedUnit;
  }


  /**
   * Enqueue for memory review if needed
   */
  private async enqueueMemoryReviewIfNeeded(
    userId: string,
    unit: ExtractedUnit,
    sourceText?: string
  ): Promise<void> {
    try {
      await queueExtractedUnitForReview(userId, unit, sourceText);
    } catch (error) {
      logger.warn({ error, unitId: unit.id }, 'Failed to queue unit for review');
    }
  }

  /**
   * Link extracted unit to an event
   */
  private async linkUnitToEvent(unitId: string, eventId: string): Promise<void> {
    try {
      await supabaseAdmin
        .from('event_unit_links')
        .upsert(
          { event_id: eventId, unit_id: unitId },
          { onConflict: 'event_id,unit_id', ignoreDuplicates: true }
        );
    } catch (error) {
      logger.warn({ error, unitId, eventId }, 'Failed to link unit to event');
    }
  }

  /**
   * Link extracted unit to an entity (character, location, perception, memory, etc.)
   * Stores in metadata for now, can be migrated to a proper table later
   */
  private async linkUnitToEntity(
    unitId: string,
    entityContext: { type: string; id: string }
  ): Promise<void> {
    try {
      // Update unit metadata to include entity context
      const { data: unit } = await supabaseAdmin
        .from('extracted_units')
        .select('metadata')
        .eq('id', unitId)
        .single();

      const updatedMetadata = {
        ...(unit?.metadata || {}),
        entity_context: {
          type: entityContext.type,
          id: entityContext.id,
          linked_at: new Date().toISOString(),
        },
      };

      await supabaseAdmin
        .from('extracted_units')
        .update({ metadata: updatedMetadata })
        .eq('id', unitId);
    } catch (error) {
      logger.warn({ error, unitId, entityContext }, 'Failed to link unit to entity');
    }
  }

  /**
   * Update thread timestamp
   */
  private async updateThreadTimestamp(threadId: string): Promise<void> {
    await supabaseAdmin
      .from('conversation_sessions')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', threadId)
      .then(({ error }) => {
        if (error) {
          logger.warn({ error, threadId }, 'Failed to update thread timestamp');
        }
      });
  }

  /** Core ingestion logic. Extracted to avoid esbuild parse errors on large try block. */
  private async ingestMessageCore(
    userId: string,
    threadId: string,
    sender: 'USER' | 'AI',
    rawText: string,
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
    eventContext?: string,
    entityContext?: { type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP'; id: string },
    ingestOptions?: { chatMessageId?: string; sourceCreatedAt?: string; focus?: IngestionFocusContext },
    runId?: string
  ): Promise<{
    messageId: string;
    utteranceIds: string[];
    unitIds: string[];
    resolvedEntityIds: string[];
    resolvedLocationIds: string[];
    entityResolutionFailed?: boolean;
    promotedEntities: Array<{ entityId: string; characterId: string; name: string; created: boolean }>;
  }> {
      // Collector for shadow mode baseline — populated by synchronous pipeline steps below
      const _shadowBaseline = {
        entities:        [] as Array<{ name: string; type: string }>,
        relationships:   [] as Array<{ from: string; to: string; type: string }>,
        interests:       [] as Array<{ name: string; category?: string }>,
        romanticSignals: [] as Array<{ person_name: string; signal_type: string }>,
        experiences:     [] as Array<{ content: string; type: string }>,
      };

      // Thread-intelligence collector (Phase 2): resolved entity names this turn,
      // folded into conversation_sessions.metadata.threadMeta after Step 12.
      const _threadMetaTurn = { people: [] as string[], places: [] as string[] };
      // Populated when a PERSON/CHARACTER entity is promoted below — lets
      // buildAndPublishFeedback tell the client whether each mentioned entity
      // was just created (new chip on the response) or already existed
      // (focus chip in the composer instead) without a second DB round-trip.
      const _promotedEntities: Array<{ entityId: string; characterId: string; name: string; created: boolean }> = [];
      const _resolvedEntityIds: string[] = [];
      const _resolvedLocationIds: string[] = [];
      // Set when the entity-resolution block below throws (e.g. the OpenAI call
      // behind extractEntitiesUncached fails). Surfaced in the return value so
      // callers can distinguish "resolved zero entities" from "resolution never
      // ran" instead of a step that silently reports success either way.
      let _entityResolutionFailed = false;
      // Phase B single-pass: the message-level extract+resolve below is the
      // authoritative entity set for this message. The unit text fed to per-unit
      // conversion is always a subset of the message text, so its entities are a
      // subset of these. We thread this set into semantic conversion so per-unit
      // stages reuse it instead of re-running extractEntities + resolveEntities.
      // Stays empty (not undefined) when resolution runs but finds nothing —
      // that's a meaningful "no entities" signal, distinct from "never ran".
      let _messageResolvedEntities: Array<{ id: string; type: string; name: string }> | undefined;

      // Step 1: Save message (if not already saved)
      // Note: In practice, message might already be saved by chat service
      // This is a placeholder - adjust based on your chat service implementation
      const messageId = await this.ensureMessageSaved(userId, threadId, sender, rawText);

      const costMeter = new IngestionCostMeter(userId, messageId);
      const stageTimer = new StageTimer('ingestion.message', { userId, messageId });

      // Product-only messages: capture what the user said about LoreBook, skip biography extraction.
      if (sender === 'USER') {
        const ingestionScope = classifyIngestionScope(rawText);
        if (ingestionScope === 'product_only') {
          const { tagProductObservation } = await import('../chat/productConversationService');
          await tagProductObservation(userId, messageId, threadId, rawText, 'product_only');
          costMeter.record('ingestion_scope', { eligible: true, invoked: true, productive: true });
          try {
            await this.updateThreadTimestamp(threadId);
          } catch (err) {
            logger.warn({ err, userId, threadId }, 'Failed to update thread timestamp (product-only)');
          }
          costMeter.flush();
          stageTimer.flush();
          return {
            messageId,
            utteranceIds: [],
            unitIds: [],
            resolvedEntityIds: [],
            resolvedLocationIds: [],
            promotedEntities: [],
          };
        }
        if (ingestionScope === 'mixed') {
          const { tagProductObservation } = await import('../chat/productConversationService');
          void tagProductObservation(userId, messageId, threadId, rawText, 'mixed');
        }
      }

      // Cost meter: records which per-message LLM steps were eligible / invoked /
      // productive. Flushed once at the end as `ingestion.cost`. See plan: measure
      // skip-rate and waste-rate before further detector consolidation.

      // Capture a stated birth year ("born in 1995", "I'm 28") to the self
      // character so later life-stage/age phrases resolve to absolute years.
      // Cheap when absent (regex only); fire-and-forget so it never blocks ingest.
      if (sender === 'USER') {
        void temporalAnchorProfileService.captureFromText(userId, rawText).catch(() => {});
      }

      // Step 2: Split into utterances
      const utteranceTexts = normalizationService.splitIntoUtterances(rawText);

      // Step 3: Normalize each utterance
      // Use 'light' refinement for user messages (preserves original language, fixes critical issues)
      // Use 'standard' for AI messages (they're already well-formed)
      const refinementLevel = sender === 'USER' ? 'light' : 'standard';
      const normalizedUtterances = await Promise.all(
        utteranceTexts.map(text => normalizationService.normalizeText(text, refinementLevel))
      );

      // Step 3.5: Check for multi-event entries and split if needed
      // Process each normalized utterance for multi-event splitting
      const processedUtterances: Array<{
        original: string;
        normalized: NormalizationResult;
        splitEvents?: any[];
      }> = [];

      // Contextual lore bundle — multi-thread day decomposition for logging / MRQ metadata.
      let contextualBundleSummary: {
        threads: string[];
        dayMomentTitle: string | null;
        introducedNames: string[];
        groupNames: string[];
        milestoneTitles: string[];
      } | null = null;
      try {
        const { buildContextualKnowledgeBundle } = await import('../contextualLore');
        const joined = utteranceTexts.join('\n');
        const bundle = buildContextualKnowledgeBundle(joined);
        if (bundle.threads.length > 0) {
          contextualBundleSummary = {
            threads: bundle.threads,
            dayMomentTitle: bundle.dayMomentTitle,
            introducedNames: bundle.introducedEntities.map((e) => e.canonicalName),
            groupNames: bundle.groupProposals.map((g) => g.canonicalName),
            milestoneTitles: bundle.eventProposals.filter((e) => e.isMilestone).map((e) => e.title),
          };
          logger.info(
            { userId, messageId, threads: bundle.threads, dayMomentTitle: bundle.dayMomentTitle },
            '[ContextualLore] multi-knowledge turn detected',
          );
        }
      } catch (contextualErr) {
        logger.warn({ err: contextualErr, userId, messageId }, '[ContextualLore] ingest bundle skipped');
      }
      void contextualBundleSummary;

      for (let i = 0; i < normalizedUtterances.length; i++) {
        const normalized = normalizedUtterances[i];
        const original = utteranceTexts[i];

        // Check if this utterance contains multiple events
        const splitResult = await multiEventSplittingService.splitEntryIntoEvents(
          normalized.normalized_text,
          normalized.language
        );

        if (splitResult.events.length > 1) {
          // Multiple events detected - process each separately
          logger.debug(
            { userId, messageId, eventCount: splitResult.events.length },
            'Detected multi-event entry, splitting into separate events'
          );

          // Convert split events to extracted units format
          const splitUnits = multiEventSplittingService.convertToExtractedUnits(
            splitResult,
            {
              original_utterance: original,
              language: normalized.language,
              spanish_terms: normalized.spanish_terms || splitResult.spanish_terms,
            }
          );

          processedUtterances.push({
            original,
            normalized,
            splitEvents: splitUnits,
          });
        } else {
          // Single event - process normally
          processedUtterances.push({
            original,
            normalized,
          });
        }
      }

      // Step 4: Extract entities for enrichment (needed before saving utterances)
      const resolvedEntities: Array<{ id: string; type: string }> = [];
      try {
        // Get entities from semantic extraction or entity resolution.
        // Use the full message (all utterances joined) — a message like
        // "Had coffee with X. She's my old roommate." splits into two
        // utterances, and the relationship context lives in the second one.
        if (normalizedUtterances.length > 0) {
          const fullNormalizedText = normalizedUtterances.map(u => u.normalized_text).join(' ');
          const { omegaMemoryService } = await import('../omegaMemoryService');
          const { resolveMessageEntitiesForDisplay } = await import('../chat/messageEntityDisplayService');
          const { mergeCanonicalEntityCandidates } = await import('./canonicalEntityCandidateService');
          // Known tenant-owned book entities participate before candidate
          // creation, not only as a fallback after provider failure.
          const bookMatches = (await resolveMessageEntitiesForDisplay(userId, rawText)).filter(
            (entity) => entity.type !== 'event',
          );
          if (ingestOptions?.focus && !bookMatches.some((entity) => entity.id === ingestOptions.focus!.id)) {
            bookMatches.unshift({
              id: ingestOptions.focus.id,
              name: ingestOptions.focus.name,
              type: ingestOptions.focus.type,
              confidence: 1,
              provenance:
                ingestOptions.focus.type === 'character'
                  ? 'character_book'
                  : ingestOptions.focus.type === 'location'
                    ? 'location_book'
                    : 'organization_book',
              mentionStatus: 'confirmed',
              lifecycleStatus: 'RESOLVED',
            });
          }
          // Mirror the gate inside extractEntities so the meter can attribute the
          // skip to this message (same deterministic function — no divergence).
          const entityGateOpen = evaluateEntityCandidates(fullNormalizedText).hasCandidates;
          // Nothing has written yet at this point, so one bounded retry on a
          // transient failure (LLM rate limit, momentary DB blip) is safe and
          // cheap — without it, a single hiccup here becomes a hard
          // entity_resolution_failed dead end for the whole message with no
          // recovery, which is what previously left users like "can you
          // summarize what happened" stuck on "something went wrong."
          const { candidateEntities, resolved } = await retryWithExponentialBackoff(
            async () => {
              const extracted = (await omegaMemoryService.extractEntities(fullNormalizedText)).filter(
                (entity) => !isLoreBookProductName(entity.name)
              );
              const entities = mergeCanonicalEntityCandidates(extracted, bookMatches, {
                authoritativeFocus: ingestOptions?.focus
                  ? {
                      id: ingestOptions.focus.id,
                      name: ingestOptions.focus.name,
                      type: ingestOptions.focus.type,
                      aliases: ingestOptions.focus.aliases,
                    }
                  : undefined,
              });
              return { candidateEntities: entities, resolved: await omegaMemoryService.resolveEntities(userId, entities) };
            },
            {
              maxAttempts: 2,
              baseDelayMs: 400,
              shouldRetry: (err, attempt) => {
                logger.warn({ err, messageId, attempt }, 'Entity extraction/resolution failed, retrying once before giving up');
                return true;
              },
            },
          );
          costMeter.record('entity_extraction', {
            eligible: entityGateOpen,
            invoked: entityGateOpen,
            productive: resolved.length > 0,
          });
          resolvedEntities.push(...resolved.map(e => ({ id: e.id, type: e.type })));

          // Phase B: capture the authoritative message-level set (id+type+name)
          // to thread into per-unit semantic conversion (skips re-extraction).
          _messageResolvedEntities = resolved.map(e => ({
            id: e.id,
            type: e.type,
            name: ((e as any).primary_name as string | undefined) ?? '',
          }));

          for (const e of resolved) {
            if (e.type === 'LOCATION') {
              if (!_resolvedLocationIds.includes(e.id)) _resolvedLocationIds.push(e.id);
            } else {
              if (!_resolvedEntityIds.includes(e.id)) _resolvedEntityIds.push(e.id);
            }
          }

          // Collect resolved names for thread metadata (people vs places).
          // Scrub junk labels here so threadMeta never accumulates tools/dates/fragments.
          const { isPollutingPersonLabel, isPollutingPlaceLabel } = await import('../actors/entityLabelPollution');
          for (const e of resolved) {
            const name = (e as any).primary_name as string | undefined;
            if (!name?.trim()) continue;
            if (e.type === 'PERSON' || e.type === 'CHARACTER') {
              if (!isPollutingPersonLabel(name)) _threadMetaTurn.people.push(name.trim());
            } else if (e.type === 'LOCATION') {
              if (!isPollutingPlaceLabel(name)) _threadMetaTurn.places.push(name.trim());
            }
          }

          // Promote PERSON/CHARACTER entities to characters table so they appear
          // in the Characters Book. USER messages only — assistant/RAG text must
          // not queue entity questions the user never typed (e.g. Hell Fairy leaking
          // into an unrelated LoreBook thread).
          const personEntities = resolved.filter(
            e => e.type === 'PERSON' || e.type === 'CHARACTER'
          );
          if (sender === 'USER' && personEntities.length > 0) {
            const { characterFoundationService } = await import('../characterFoundationService');
            const promotedCharacterIds: string[] = [];
            for (const entity of personEntities) {
              try {
                const promotion = await characterFoundationService.promoteOmegaEntityToCharacter(
                  userId,
                  entity as any,
                  threadId,
                  { messageText: fullNormalizedText }
                );
                if (!promotion) continue;
                const characterId = promotion.characterId;
                promotedCharacterIds.push(characterId);
                _promotedEntities.push({
                  entityId: (entity as any).id,
                  characterId,
                  name: (entity as any).primary_name,
                  created: promotion.created,
                });
                if (threadId) {
                  const { entityConversationLinkService } = await import('./entityConversationLinkService');
                  await entityConversationLinkService
                    .linkEntity(userId, 'character', characterId, threadId, {
                      linkKind: 'mention',
                      entityName: (entity as any).primary_name,
                    })
                    .catch(() => {});
                }
                const { entityFactsService } = await import('../entityFactsService');
                entityFactsService
                  .extractAndPersistFacts(
                    userId,
                    characterId,
                    'character',
                    (entity as any).primary_name,
                    fullNormalizedText,
                    { sourceMessageId: messageId },
                  )
                  .catch((err) => logger.warn({ err }, 'Character facts extraction failed (non-blocking)'));
              } catch (err) {
                logger.warn({ err, name: (entity as any).primary_name }, 'Character promotion failed (non-blocking)');
              }
            }

            if (promotedCharacterIds.length > 0 || personEntities.length >= 2) {
              try {
                const { familyGraphInferenceService } = await import('../kinship/familyGraphInferenceService');
                const { householdInferenceService } = await import('../kinship/householdInferenceService');
                await familyGraphInferenceService.processMessage(
                  userId,
                  fullNormalizedText,
                  messageId,
                  promotedCharacterIds
                );
                await householdInferenceService.processMessage(
                  userId,
                  fullNormalizedText,
                  messageId,
                  promotedCharacterIds
                );
              } catch (err) {
                logger.warn({ err, messageId }, 'Kinship/household inference failed (non-blocking)');
              }
            }
          }

          if (threadId && resolved.length > 0) {
            import('./entityConversationLinkService').then(({ entityConversationLinkService }) => {
              entityConversationLinkService
                .linkResolvedEntities(userId, threadId, resolved as any[], { markOrigin: sender === 'USER' })
                .catch((err) => logger.warn({ err, threadId }, 'Entity-thread link failed (non-blocking)'));
            }).catch(() => {});
          }

          // Extract facts for ORG and LOCATION entities — fire-and-forget
          const utteranceText = fullNormalizedText;
          const orgEntities = resolved.filter(e => e.type === 'ORG');
          const locationEntities = resolved.filter(e => e.type === 'LOCATION');

          if (orgEntities.length > 0 || locationEntities.length > 0) {
            import('../entityFactsService').then(({ entityFactsService }) => {
              orgEntities.forEach(async (entity) => {
                try {
                  const name = (entity as any).primary_name as string;
                  if (!name) return;
                  const id = await entityFactsService.resolveOrgIdByName(userId, name);
                  if (!id) return;
                  entityFactsService.extractAndPersistFacts(userId, id, 'organization', name, utteranceText, {
                    sourceMessageId: messageId,
                  })
                    .catch(err => logger.warn({ err }, 'Org facts extraction failed (non-blocking)'));
                } catch { /* non-blocking */ }
              });

              locationEntities.forEach(async (entity) => {
                try {
                  const name = (entity as any).primary_name as string;
                  if (!name) return;
                  const id = await entityFactsService.resolveLocationIdByName(userId, name);
                  if (!id) return;
                  entityFactsService.extractAndPersistFacts(userId, id, 'location', name, utteranceText, {
                    sourceMessageId: messageId,
                  })
                    .catch(err => logger.warn({ err }, 'Location facts extraction failed (non-blocking)'));
                } catch { /* non-blocking */ }
              });
            }).catch(() => {});
          }
        }
      } catch (error) {
        _entityResolutionFailed = true;
        logger.warn({ error }, 'Failed to resolve entities for enrichment, using deterministic book matches');
        // LLM extraction can time out even though the message names characters
        // and places already present in the user's books. Preserve those exact,
        // tenant-scoped matches as a degraded floor so thread People/Places,
        // semantic conversion, and event assembly do not all become empty from
        // one provider failure. This does not create or guess new entities.
        try {
          const { resolveMessageEntitiesForDisplay } = await import(
            '../chat/messageEntityDisplayService'
          );
          const fallback = (await resolveMessageEntitiesForDisplay(userId, rawText)).filter(
            (entity) => entity.type !== 'event',
          );
          const typeMap = {
            character: 'PERSON',
            location: 'LOCATION',
            organization: 'ORG',
          } as const;
          _messageResolvedEntities = fallback.map((entity) => ({
            id: entity.id,
            type: typeMap[entity.type as keyof typeof typeMap],
            name: entity.name,
          }));
          for (const entity of _messageResolvedEntities) {
            resolvedEntities.push({ id: entity.id, type: entity.type });
            if (entity.type === 'LOCATION') {
              if (!_resolvedLocationIds.includes(entity.id)) _resolvedLocationIds.push(entity.id);
              _threadMetaTurn.places.push(entity.name);
            } else {
              if (!_resolvedEntityIds.includes(entity.id)) _resolvedEntityIds.push(entity.id);
              if (entity.type === 'PERSON') _threadMetaTurn.people.push(entity.name);
            }
          }
          logger.info(
            { userId, messageId, fallbackMatches: fallback.length },
            'Recovered known entities from deterministic book matches after extraction failure',
          );
        } catch (fallbackError) {
          logger.warn(
            { error: fallbackError, userId, messageId },
            'Deterministic entity fallback also failed; continuing without enrichment',
          );
        }
      }
      stageTimer.mark('entity_resolution');

      // Step 4.2: Resolve entity names (shadow baseline) + detect relationships/scopes
      // Sprint P (shadow-mode integrity): name resolution must run for ANY
      // resolved-entity count so `_shadowBaseline.entities` reflects what the
      // legacy pipeline actually found — including the 1-entity case, which
      // this gate used to skip entirely (silently logging an empty baseline
      // and producing trivially-perfect precision/recall/F1 downstream).
      // Relationship detection genuinely requires >= 2 named entities — that
      // gate is preserved below, unchanged, because a relationship needs two
      // parties; it is a real domain constraint, not a measurement shortcut.
      if (resolvedEntities.length >= 1) {
        try {
          // Map entity types to our EntityType format
          const entitiesForDetection = resolvedEntities.map(e => ({
            id: e.id,
            name: '', // Will be fetched if needed
            type: (e.type === 'PERSON' || e.type === 'CHARACTER' ? 'character' : 'omega_entity') as 'character' | 'omega_entity',
          }));

          const registryResults = await entityRegistry.resolveManyById(
            entitiesForDetection.map(e => e.id),
            userId
          );
          const registryById = new Map(registryResults.map(r => [r.id, r]));
          const entitiesWithNames = entitiesForDetection
            .map(e => ({ ...e, name: registryById.get(e.id)?.name ?? '' }))
            .filter(e => e.name);

          // Capture for shadow baseline (relationship writes use unified ER at Step 6.8)
          _shadowBaseline.entities = entitiesWithNames.map(e => ({ name: e.name, type: e.type }));

          const hasSelfReference =
            /\b(I|me|my|myself|I'm|I am|I've|I have|I don't|I didn't|I can't|I won't)\b/i.test(rawText);

          // Detect attributes when any named entity is present OR the narrator speaks in first person
          if (entitiesWithNames.length > 0 || hasSelfReference) {
            try {
              const attributes = await entityAttributeDetector.detectAttributes(
                userId,
                rawText,
                entitiesWithNames,
                messageId,
                undefined
              );

              if (hasSelfReference && hasSelfAttributeSignal(rawText)) {
                const selfChar = await entityAttributeDetector.ensureUserCharacter(userId);
                if (selfChar) {
                  const { entityFactsService } = await import('../entityFactsService');
                  entityFactsService
                    .extractAndPersistSelfFacts(userId, selfChar.id, rawText, {
                      sourceMessageId: messageId,
                    })
                    .catch(err => logger.warn({ err }, 'Self facts extraction failed (non-blocking)'));
                }
              }

              costMeter.record('attribute_detection', {
                eligible: true,
                invoked: true,
                productive: attributes.length > 0,
              });

              if (attributes.length > 0) {
                logger.debug(
                  { userId, attributesFound: attributes.length },
                  'Detected entity attributes'
                );
              }
            } catch (error) {
              logger.warn({ error }, 'Attribute detection failed, continuing');
            }
          }
        } catch (error) {
          logger.warn({ error }, 'Entity relationship detection failed (non-blocking)');
        }
      }
      stageTimer.mark('relationship_attribute_detection');

      // Solo first-person messages with no resolved entities still carry self knowledge
      const soloSelfReference =
        resolvedEntities.length === 0 &&
        /\b(I|me|my|myself|I'm|I am|I've|I have|I don't|I didn't|I can't|I won't)\b/i.test(rawText);
      if (soloSelfReference && hasSelfAttributeSignal(rawText)) {
        try {
          await entityAttributeDetector.detectAttributes(userId, rawText, [], messageId, undefined);
          const selfChar = await entityAttributeDetector.ensureUserCharacter(userId);
          if (selfChar) {
            const { entityFactsService } = await import('../entityFactsService');
            entityFactsService
              .extractAndPersistSelfFacts(userId, selfChar.id, rawText, {
                sourceMessageId: messageId,
              })
              .catch(err => logger.warn({ err }, 'Self facts extraction failed (non-blocking)'));
          }
        } catch (error) {
          logger.warn({ error }, 'Solo self-reference extraction failed (non-blocking)');
        }
      } else if (soloSelfReference) {
        costMeter.skipped('solo_self_attribute');
      }

      // Step 4.5: Save utterances with enrichment and compile to IR
      const utteranceIds: string[] = [];
      const irIds: string[] = [];
      
      for (let i = 0; i < utteranceTexts.length; i++) {
        // Enrich entry before saving
        const enrichment = await entryEnrichmentService.enrichEntry(
          utteranceTexts[i],
          resolvedEntities
        );

        const utterance = await this.saveUtterance(
          userId,
          messageId,
          utteranceTexts[i],
          normalizedUtterances[i],
          enrichment // Pass enrichment metadata
        );
        utteranceIds.push(utterance.id);

        // Step 4.6: Compile utterance to IR (LNC Phase 1)
        try {
          const ir = await irCompiler.compileUtteranceToIR(
            userId,
            utterance.id,
            utteranceTexts[i],
            threadId,
            utterance.created_at || new Date().toISOString()
          );
          irIds.push(ir.id);

          // Update dependency graph
          await dependencyGraph.updateDependencyGraph(ir);

          // Consolidate IR → journal_entry (non-blocking — never delays chat response)
          // This closes the cognition loop: every USER utterance becomes retrievable memory.
          if (sender === 'USER') {
            setImmediate(() => {
              memoryConsolidationService.consolidateEntry(userId, ir.id).catch(err => {
                logger.warn({ err, irId: ir.id, userId }, 'Memory consolidation failed; will retry via nightly sweep');
              });
            });
          }
        } catch (error) {
          logger.warn({ error, utteranceId: utterance.id }, 'Failed to compile utterance to IR, continuing');
        }
      }

      // Step 5: Extract semantic units from each utterance
      const unitIds: string[] = [];
      const hybridByIndex: Array<HybridExtractionResult | null> = new Array(utteranceIds.length).fill(null);
      const batchIndexes: number[] = [];
      const batchTexts: string[] = [];
      for (let i = 0; i < utteranceIds.length; i++) {
        const processed = processedUtterances[i];
        if (processed?.splitEvents && processed.splitEvents.length > 0) continue;
        batchIndexes.push(i);
        batchTexts.push(processed.normalized.normalized_text);
      }
      if (batchTexts.length > 0 && typeof hybridExtractor.extractBatch === 'function') {
        const batched = await hybridExtractor.extractBatch(
          batchTexts,
          conversationHistory,
          sender === 'AI'
        );
        batchIndexes.forEach((idx, j) => {
          hybridByIndex[idx] = batched[j] ?? null;
        });
      }
      for (let i = 0; i < utteranceIds.length; i++) {
        const processed = processedUtterances[i];
        const normalized = processed.normalized;

        // If this utterance was split into multiple events, use those instead
        if (processed.splitEvents && processed.splitEvents.length > 0) {
          // Save split events as extracted units
          for (const splitUnit of processed.splitEvents) {
            // Extract temporal context for split events
            let temporalContext = splitUnit.temporal_context || {};
            
            if (!temporalContext.start_time && !temporalContext.end_time) {
              const temporalRefs = await this.extractTemporalReferences(
                userId,
                normalized.normalized_text,
                utteranceTexts[i],
                ingestOptions?.sourceCreatedAt ? new Date(ingestOptions.sourceCreatedAt) : new Date(),
              );
              
              if (temporalRefs.length > 0) {
                temporalContext = {
                  ...temporalContext,
                  start_time: temporalRefs[0].timestamp.toISOString(),
                  ...(temporalRefs[0].endTimestamp ? { end_time: temporalRefs[0].endTimestamp.toISOString() } : {}),
                  precision: temporalRefs[0].precision,
                  confidence: temporalRefs[0].confidence,
                  original_text: temporalRefs[0].originalText,
                  label: temporalRefs[0].label,
                };
              } else {
                temporalContext = await this.buildUnresolvedTemporalContext(
                  userId,
                  utteranceTexts[i] || normalized.normalized_text,
                  temporalContext
                );
              }
            }

            const savedUnit = await this.saveExtractedUnit(
              userId,
              utteranceIds[i],
              {
                type: splitUnit.type,
                content: splitUnit.content,
                confidence: splitUnit.confidence,
                temporal_context: temporalContext,
                entity_ids: splitUnit.entity_ids || [],
              },
              normalized,
              splitUnit.metadata
            );
            unitIds.push(savedUnit.id);

            const splitUnitForReview: ExtractedUnit = {
              ...savedUnit,
              entity_ids:
                savedUnit.entity_ids?.length > 0 ? savedUnit.entity_ids : _resolvedEntityIds,
            };
            await this.enqueueMemoryReviewIfNeeded(
              userId,
              splitUnitForReview,
              splitUnit.content || normalized.normalized_text
            );
          }
        } else {
          // Normal extraction for single-event utterances — hybrid router first,
          // falls back to full LLM only for complex messages.
          const hybridResult =
            hybridByIndex[i] ??
            (await hybridExtractor.extractSemanticUnits(
              normalized.normalized_text,
              conversationHistory,
              sender === 'AI'
            ));
          const units = hybridResult;
          logger.debug(
            { route: hybridResult.route, complexity: hybridResult.classification.complexity },
            'Extraction route taken'
          );

          // Capture for shadow baseline
          for (const u of units.units) {
            _shadowBaseline.experiences.push({ content: u.content, type: u.type });
          }

          // Step 6: Save extracted units
          for (const unit of units.units) {
            // Extract temporal context from the unit
            let temporalContext = unit.temporal_context || {};
            
            // If no explicit time is found, try to extract temporal references
            if (!temporalContext.start_time && !temporalContext.end_time) {
              const temporalRefs = await this.extractTemporalReferences(
                userId,
                normalized.normalized_text,
                utteranceTexts[i],
                ingestOptions?.sourceCreatedAt ? new Date(ingestOptions.sourceCreatedAt) : new Date(),
              );
              
              if (temporalRefs.length > 0) {
                // Use the extracted temporal reference
                temporalContext = {
                  ...temporalContext,
                  start_time: temporalRefs[0].timestamp.toISOString(),
                  ...(temporalRefs[0].endTimestamp ? { end_time: temporalRefs[0].endTimestamp.toISOString() } : {}),
                  precision: temporalRefs[0].precision,
                  confidence: temporalRefs[0].confidence,
                  original_text: temporalRefs[0].originalText,
                  label: temporalRefs[0].label,
                };
              } else {
                temporalContext = await this.buildUnresolvedTemporalContext(
                  userId,
                  utteranceTexts[i] || normalized.normalized_text,
                  temporalContext
                );
              }
            }

            const savedUnit = await this.saveExtractedUnit(
              userId,
              utteranceIds[i],
              {
                ...unit,
                temporal_context: temporalContext
              },
              normalized
            );
            unitIds.push(savedUnit.id);

          // Step 6.5: Create knowledge unit with epistemic classification
          try {
            const knowledgeUnit = await knowledgeTypeEngineService.createKnowledgeUnit(
              userId,
              utteranceIds[i],
              unit.content || normalized.normalized_text,
              {
                entities: unit.entity_ids?.map((id: string) => ({ id, name: '', type: '' })) || [],
                emotions: unit.emotions || [],
                themes: unit.themes || [],
              }
            );
            
            // Link knowledge unit to extracted unit via metadata
            await supabaseAdmin
              .from('extracted_units')
              .update({
                metadata: {
                  ...savedUnit.metadata,
                  knowledge_unit_id: knowledgeUnit.id,
                  knowledge_type: knowledgeUnit.knowledge_type,
                },
              })
              .eq('id', savedUnit.id);
          } catch (error) {
            // Non-blocking - log but continue
            logger.warn({ error, unitId: savedUnit.id }, 'Failed to create knowledge unit');
          }

          // Step 6.7: Convert semantic units to memory artifacts
          // This is the finalization layer that commits understanding to memory
          try {
            // Create unit with saved ID and utterance_id for conversion
            const unitForConversion: ExtractedUnit = {
              ...savedUnit,
              id: savedUnit.id,
              utterance_id: savedUnit.utterance_id || utteranceIds[i],
              type: unit.type,
              content: unit.content || normalized.normalized_text,
              confidence: unit.confidence || savedUnit.confidence || 0.5,
              temporal_context: unit.temporal_context || {},
              entity_ids: unit.entity_ids || [],
              metadata: {
                ...(savedUnit.metadata || {}),
                temporal_scope: unit.metadata?.temporal_scope || savedUnit.metadata?.temporal_scope,
              },
            };

            const conversionResult = await semanticConversionService.convertUnitsToMemoryArtifacts(
              [unitForConversion],
              {
                userId,
                messageId,
                sessionId: threadId,
                utteranceId: utteranceIds[i], // Pass current utterance ID as fallback
                conversationHistory,
                // Phase B: reuse message-level entities so perception conversion
                // doesn't re-run extractEntities + resolveEntities per unit.
                resolvedEntities: _messageResolvedEntities,
              }
            );

            logger.debug({
              userId,
              messageId,
              unitId: savedUnit.id,
              perceptions: conversionResult.perceptionEntries.length,
              entries: conversionResult.journalEntries.length,
              insights: conversionResult.insights.length,
            }, 'Converted semantic unit to memory artifacts');

            // Step 6.8: Entity Relationship Detection (unified ER path)
            ingestConversationER(userId, messageId, unit.content || normalized.normalized_text);

            // Step 6.9: Contextual Intelligence (Phase-Safe)
            // After semantic conversion, before event assembly
            try {
              // Extract entities from unit for context
              const unitEntityIds = unit.entity_ids || [];

              // Resolve ambiguous references if we have context entities
              if (unitEntityIds.length > 0 && unit.content) {
                // Check for ambiguous references in content (simple pattern matching)
                const ambiguousPatterns = [
                  /(?:^|\s)(the\s+)?(kids|children|boys|girls|guys|people|family|everyone)(?:\s|$)/i,
                ];

                for (const pattern of ambiguousPatterns) {
                  const match = unit.content.match(pattern);
                  if (match) {
                    const referenceText = match[0].trim();
                    const resolution = await resolveAmbiguousEntity(
                      userId,
                      referenceText,
                      unitEntityIds,
                      {
                        location: unit.metadata?.location as string | undefined,
                        household: unit.metadata?.household as string | undefined,
                        recentConversations: conversationHistory?.slice(-5).map(m => m.content),
                      }
                    );

                    if (resolution) {
                      // Learn alias if multiple entities resolved
                      if (unitEntityIds.length >= 2) {
                        await learnAlias(
                          userId,
                          referenceText,
                          unitEntityIds,
                          'household',
                          {
                            location: unit.metadata?.location as string | undefined,
                            household: unit.metadata?.household as string | undefined,
                          }
                        );
                      }

                      logger.debug(
                        { userId, referenceText, resolvedId: resolution.resolved_entity_id },
                        'Resolved ambiguous reference'
                      );
                    }
                  }
                }
              }

              // Build household hypotheses if entities are mentioned together
              if (unitEntityIds.length >= 2) {
                // Check if this suggests cohabitation (same location, same time)
                const location = unit.metadata?.location as string | undefined;
                if (location && (location.includes('house') || location.includes('home'))) {
                  // Create cohabitation hypotheses for pairs
                  for (let i = 0; i < unitEntityIds.length; i++) {
                    for (let j = i + 1; j < unitEntityIds.length; j++) {
                      await updateHouseholdHypotheses(userId, {
                        subject_entity_id: unitEntityIds[i],
                        related_entity_id: unitEntityIds[j],
                        hypothesis_type: 'cohabitation',
                        location,
                      });
                    }
                  }
                }
              }
            } catch (error) {
              // Non-blocking - log but continue
              logger.warn({ error, unitId: savedUnit.id }, 'Contextual intelligence failed (non-blocking)');
            }
          } catch (error) {
            // Non-blocking - log but continue
            logger.warn({ error, unitId: savedUnit.id }, 'Failed to convert unit to memory artifacts');
          }

          // Step 7: Detect and process corrections
          const correctionDetection = await correctionResolutionService.detectCorrection(
            userId,
            savedUnit,
            conversationHistory
          );

          if (correctionDetection.isCorrection && correctionDetection.correctedUnitIds.length > 0) {
            // Process explicit or implicit correction
            await correctionResolutionService.processCorrection(
              userId,
              savedUnit,
              correctionDetection.correctedUnitIds,
              correctionDetection.correctionType
            );
            logger.info(
              {
                correctionUnitId: savedUnit.id,
                correctedUnitIds: correctionDetection.correctedUnitIds,
                type: correctionDetection.correctionType,
              },
              'Correction detected and processed'
            );
          } else {
            // Step 8: Auto-resolve contradictions (if not a correction)
            const contradictions = await correctionResolutionService.autoResolveContradictions(
              userId,
              savedUnit
            );
            if (contradictions.length > 0) {
              logger.info(
                { unitId: savedUnit.id, resolutions: contradictions.length },
                'Contradictions auto-resolved'
              );
            }
          }

          // Step 9: Link unit to event if event context provided
          if (eventContext) {
            await this.linkUnitToEvent(savedUnit.id, eventContext);
            // Reconcile event after linking new unit (async, non-blocking)
            eventAssemblyService
              .reconcileEvent(eventContext, userId)
              .catch(err => {
                logger.warn({ error: err, eventId: eventContext, userId }, 'Event reconciliation failed (non-blocking)');
                if (runId) {
                  // duration_ms 0: this settles asynchronously, well after the
                  // pipeline_run's own timing window has closed — the point of
                  // this step is visibility (success/error), not timing.
                  void pipelineRunService.recordStep(runId, {
                    step: 'event_assembly',
                    success: false,
                    error: 'event_assembly_failed',
                    duration_ms: 0,
                    metadata: { userId, threadId, phase: 'reconcile' },
                  });
                }
              });
          }

          // Step 10: Link unit to entity if entity context provided
          if (entityContext) {
            await this.linkUnitToEntity(savedUnit.id, entityContext);
          }

          // Step 11: Enqueue for memory review if needed
          const unitForReview: ExtractedUnit = {
            ...savedUnit,
            entity_ids:
              savedUnit.entity_ids?.length > 0 ? savedUnit.entity_ids : _resolvedEntityIds,
          };
          await this.enqueueMemoryReviewIfNeeded(
            userId,
            unitForReview,
            unit.content || normalized.normalized_text
          );
        }
      }

      // Step 12: Trigger event assembly (async, non-blocking).
      // The default event-assembly mode is delta: new/changed EXPERIENCE units
      // plus a 24h overlap for grouping.
      if (unitIds.length > 0) {
        eventAssemblyService
          .assembleEvents(userId, threadId)
          .then(async (assembledEvents) => {
            // Step 12.5: Link assembled events to previous context (Phase-Safe)
            // Step 12.6: Detect event impacts (how events affect the user)
            // This happens after event assembly so we have event IDs
            if (assembledEvents && assembledEvents.length > 0) {
              // Batch-fetch all resolved_events and their mentions up front.
              // Reduces from 4N queries to 4 queries total (DataLoader pattern).
              const assembledEventIds = assembledEvents.map(e => e.event_id);

              const [eventsResult, mentionsResult] = await Promise.all([
                supabaseAdmin
                  .from('resolved_events')
                  .select('*')
                  .in('id', assembledEventIds)
                  .eq('user_id', userId),
                supabaseAdmin
                  .from('event_mentions')
                  .select('event_id, memory_id')
                  .in('event_id', assembledEventIds),
              ]);

              const fullEventsMap = new Map(
                (eventsResult.data ?? []).map((e: any) => [e.id, e])
              );

              // Same self-healing write-back as character promotion: assembleEvents()
              // runs fire-and-forget (this whole .then() resolves after ingestMessageCore
              // already returned), so this can't ride the normal _promotedEntities return
              // path — it does its own lookup of the paired assistant reply and patches it
              // directly. Safe to run for already-known events too (dedup keeps it a no-op).
              if (ingestOptions?.chatMessageId) {
                const eventEntities = [...fullEventsMap.values()]
                  .filter((e: any) => e?.title)
                  .map((e: any) => ({
                    id: e.id as string,
                    name: e.title as string,
                    type: 'event' as const,
                    confidence: 1,
                    provenance: 'events_book',
                  }));
                if (eventEntities.length > 0) {
                  supabaseAdmin
                    .from('chat_messages')
                    .select('session_id, turn_number')
                    .eq('id', ingestOptions.chatMessageId)
                    .eq('user_id', userId)
                    .maybeSingle()
                    .then(({ data: userRow }) => {
                      if (!userRow) return;
                      void this.patchAssistantMentionedEntities(
                        userId,
                        userRow.session_id,
                        userRow.turn_number,
                        eventEntities
                      );
                    })
                    .catch((err) => {
                      logger.warn({ err, userId }, 'Failed to look up chat message for event mention patch (non-critical)');
                    });
                }
              }

              // Group mention source IDs by event, collect all unique source IDs
              const mentionsByEvent = new Map<string, string[]>();
              const allSourceIds = new Set<string>();
              for (const m of (mentionsResult.data ?? [])) {
                const arr = mentionsByEvent.get(m.event_id) ?? [];
                arr.push(m.memory_id);
                mentionsByEvent.set(m.event_id, arr);
                allSourceIds.add(m.memory_id);
              }

              const sourceIdsArr = Array.from(allSourceIds);
              const [messagesResult, journalResult] = await Promise.all([
                sourceIdsArr.length > 0
                  ? supabaseAdmin.from('chat_messages').select('id, content').in('id', sourceIdsArr).limit(50)
                  : Promise.resolve({ data: [] as any[] }),
                sourceIdsArr.length > 0
                  ? supabaseAdmin.from('journal_entries').select('id, content').in('id', sourceIdsArr).limit(50)
                  : Promise.resolve({ data: [] as any[] }),
              ]);

              const messagesById = new Map(
                (messagesResult.data ?? []).map((m: any) => [m.id, m.content as string])
              );
              const journalById = new Map(
                (journalResult.data ?? []).map((e: any) => [e.id, e.content as string])
              );

              for (const eventResult of assembledEvents) {
                try {
                  // Link to previous context
                  const links = await linkContextualEvents(userId, eventResult.event_id);

                  if (links.length > 0) {
                    logger.debug(
                      { userId, eventId: eventResult.event_id, linksFound: links.length },
                      'Linked event to previous context'
                    );
                  }

                  const fullEvent = fullEventsMap.get(eventResult.event_id);

                  if (fullEvent) {
                    const sourceMessageIds = mentionsByEvent.get(fullEvent.id) ?? [];

                    // Resolve from pre-fetched maps — no per-event DB queries
                    const sourceMessages = sourceMessageIds
                      .map(id => ({ id, content: messagesById.get(id) ?? '' }))
                      .filter(m => m.content);

                    const sourceJournalEntries = sourceMessageIds
                      .map(id => ({ id, content: journalById.get(id) ?? '' }))
                      .filter(e => e.content);

                    // Detect impact
                    const impact = await eventImpactDetector.detectEventImpact(
                      userId,
                      fullEvent.id,
                      {
                        people: fullEvent.people || [],
                        locations: fullEvent.locations || [],
                        title: fullEvent.title,
                        summary: fullEvent.summary || '',
                      },
                      sourceMessages,
                      sourceJournalEntries
                    );

                    if (impact) {
                      logger.debug(
                        { userId, eventId: fullEvent.id, impactType: impact.impactType },
                        'Detected event impact'
                      );
                    }

                    // Detect causal relationships (Step 12.7)
                    const causalLinks = await eventCausalDetector.detectCausalRelationships(
                      userId,
                      {
                        id: fullEvent.id,
                        title: fullEvent.title,
                        summary: fullEvent.summary,
                        start_time: fullEvent.start_time,
                        people: fullEvent.people || [],
                        locations: fullEvent.locations || [],
                      },
                      sourceMessages,
                      sourceJournalEntries
                    );

                    if (causalLinks.length > 0) {
                      logger.debug(
                        { userId, eventId: fullEvent.id, causalLinksFound: causalLinks.length },
                        'Detected causal relationships'
                      );
                    }

                    if (fullEvent.people && fullEvent.people.length > 0) {
                      // Step 12.8b: Build organization timelines (member overlap with fullEvent.people)
                      getOrganizationIdsForCharacters(userId, fullEvent.people)
                        .then(orgIds => {
                          for (const orgId of orgIds) {
                            organizationTimelineBuilder
                              .processEventForEntity(userId, orgId, fullEvent.id, {
                                title: fullEvent.title,
                                summary: fullEvent.summary,
                                type: fullEvent.type,
                                start_time: fullEvent.start_time,
                                people: fullEvent.people,
                                locations: fullEvent.locations,
                                metadata: fullEvent.metadata,
                              })
                              .catch(err => {
                                logger.warn({ err }, 'Organization timeline processing failed (non-blocking)');
                              });
                          }
                        })
                        .catch(err => {
                          logger.warn({ err }, 'Organization lookup for timeline processing failed (non-blocking)');
                        });

                      // Sprint AL: enrich real data after event assembly
                      void import('../events/eventSignificanceService')
                        .then(({ scoreAndPersistEvent }) => scoreAndPersistEvent(userId, fullEvent.id))
                        .catch(err => logger.debug({ err, userId }, 'AL event significance failed'));

                      void import('../meaning/eventMeaningService')
                        .then(({ generateAndPersistEventMeaning }) =>
                          generateAndPersistEventMeaning(userId, fullEvent.id)
                        )
                        .catch(err => logger.debug({ err, userId }, 'AL event meaning failed'));

                      void import('../characters/characterImportanceService')
                        .then(async ({ scoreAndPersistCharacter }) => {
                          for (const charId of fullEvent.people ?? []) {
                            await scoreAndPersistCharacter(userId, charId);
                          }
                        })
                        .catch(err => logger.debug({ err, userId }, 'AL character importance failed'));

                      void import('../characters/characterBiographyService')
                        .then(async ({ buildAndPersistBiography }) => {
                          for (const charId of fullEvent.people ?? []) {
                            await buildAndPersistBiography(userId, charId);
                          }
                        })
                        .catch(err => logger.debug({ err, userId }, 'AL character biography failed'));
                    }

                    // Step 12.8c: Build location timelines (direct location containment)
                    if (fullEvent.locations && fullEvent.locations.length > 0) {
                      for (const locationId of fullEvent.locations) {
                        locationTimelineBuilder
                          .processEventForEntity(userId, locationId, fullEvent.id, {
                            title: fullEvent.title,
                            summary: fullEvent.summary,
                            type: fullEvent.type,
                            start_time: fullEvent.start_time,
                            people: fullEvent.people || [],
                            locations: fullEvent.locations,
                            metadata: fullEvent.metadata,
                          })
                          .catch(err => {
                            logger.warn({ err }, 'Location timeline processing failed (non-blocking)');
                          });
                      }
                    }

                    // Step 12.8.5: Recurring scene detection — non-blocking
                    eventCandidateService
                      .processResolvedEvent(userId, fullEvent.id)
                      .catch(err => {
                        logger.warn({ err }, 'Event candidate processing failed (non-blocking)');
                      });

                    // Step 12.8.4b: Lexical narrative structure → event metadata + interpretations
                    void import('../narrative/narrativeStructureService')
                      .then(async ({ persistNarrativeStructureForEvent, boostArcMembershipFromEvent }) => {
                        const narrativeText = [
                          ...sourceMessages.map((m) => m.content),
                          ...sourceJournalEntries.map((e) => e.content),
                        ].join('\n').trim() || fullEvent.summary || fullEvent.title || '';
                        const analysis = await persistNarrativeStructureForEvent(
                          userId,
                          fullEvent.id,
                          narrativeText,
                        );
                        if (analysis?.primaryArcMembershipRole) {
                          await boostArcMembershipFromEvent(userId, fullEvent.id);
                        }
                        if (analysis?.isStoryBlock) {
                          const { scheduleNarrativeArcConsolidation } = await import(
                            '../narrative/narrativeArcConsolidationScheduler'
                          );
                          scheduleNarrativeArcConsolidation(userId, 'story_block_ingest');
                        }
                      })
                      .catch(err => logger.debug({ err, userId }, 'Narrative structure persist failed'));

                    // Step 12.8.6: Narrative continuity detection — non-blocking
                    // detectContinuity() is rule-based (no LLM), fully implemented,
                    // but was never wired into the pipeline. This activates "Part of a
                    // Bigger Picture" for all future events.
                    ;(async () => {
                      try {
                        const { data: pastEvents } = await supabaseAdmin
                          .from('resolved_events')
                          .select('id, title, summary, confidence, people, locations, activities, start_time, end_time, metadata')
                          .eq('user_id', userId)
                          .lt('start_time', fullEvent.start_time)
                          .order('start_time', { ascending: false })
                          .limit(30);

                        if (pastEvents && pastEvents.length > 0) {
                          const currentEventForContinuity = {
                            id: fullEvent.id,
                            title: fullEvent.title,
                            summary: fullEvent.summary,
                            confidence: (fullEvent as any).confidence || 0.7,
                            people: fullEvent.people || [],
                            locations: fullEvent.locations || [],
                            activities: fullEvent.activities || [],
                            start_time: fullEvent.start_time,
                            end_time: (fullEvent as any).end_time ?? null,
                            metadata: (fullEvent as any).metadata,
                          };
                          const pastEventsForContinuity = pastEvents.map((e: any) => ({
                            id: e.id,
                            title: e.title,
                            summary: e.summary,
                            confidence: e.confidence || 0.7,
                            people: e.people || [],
                            locations: e.locations || [],
                            activities: e.activities || [],
                            start_time: e.start_time,
                            end_time: e.end_time ?? null,
                            metadata: e.metadata,
                          }));

                          const links = await narrativeContinuityService.detectContinuity(
                            userId,
                            [currentEventForContinuity],
                            pastEventsForContinuity
                          );

                          if (links.length > 0) {
                            logger.debug(
                              { userId, eventId: fullEvent.id, linksFound: links.length },
                              'Detected narrative continuity links'
                            );
                          }
                        }
                      } catch (err) {
                        logger.warn({ err, eventId: fullEvent.id }, 'Narrative continuity detection failed (non-blocking)');
                      }
                    })();

                    // Step 12.9: Detect workout events and extract biometrics
                    // Check if this event is workout-related
                    const eventText = `${fullEvent.title} ${fullEvent.summary || ''}`.toLowerCase();
                    const workoutEligible = hasWorkoutSignal(eventText);
                    const isWorkoutRelated = workoutEligible && await workoutEventDetector.detectWorkout({
                      id: fullEvent.id,
                      user_id: userId,
                      type: 'EXPERIENCE',
                      content: eventText,
                      confidence: 0.5,
                      temporal_context: {},
                      entity_ids: [],
                      metadata: {}
                    } as ExtractedUnit);

                    if (isWorkoutRelated) {
                      // Extract workout data
                      workoutEventDetector
                        .extractWorkoutData(userId, eventText)
                        .then(async (workoutData) => {
                          if (workoutData) {
                            // Detect social interactions at gym
                            const socialInteractions = await gymSocialDetector.detectSocialInteractions(
                              userId,
                              eventText,
                              fullEvent.id
                            );

                            if (socialInteractions.length > 0) {
                              workoutData.social_interactions = socialInteractions;
                            }

                            // Calculate significance
                            workoutData.significance_score = workoutEventDetector.calculateSignificance(workoutData);

                            // Determine skills practiced
                            const skillsPracticed: string[] = [];
                            if (workoutData.workout_type === 'weightlifting' || workoutData.workout_type === 'mixed') {
                              skillsPracticed.push('weightlifting');
                            }
                            if (socialInteractions.length > 0) {
                              skillsPracticed.push('social_skills');
                              if (socialInteractions.some(i => i.interaction_type === 'romantic_interest')) {
                                skillsPracticed.push('romantic_approach');
                              }
                            }
                            workoutData.skills_practiced = skillsPracticed;

                            // Save workout event
                            await workoutEventDetector.saveWorkoutEvent(userId, fullEvent.id, workoutData);

                            logger.debug(
                              { userId, eventId: fullEvent.id, workoutType: workoutData.workout_type },
                              'Detected and saved workout event'
                            );
                          }
                        })
                        .catch(err => {
                          logger.warn({ err, eventId: fullEvent.id }, 'Workout detection failed (non-blocking)');
                        });
                    }

                    // Step 12.10: Extract biometrics from event text
                    if (hasBiometricSignal(eventText) && biometricExtractor.detectBiometrics(eventText)) {
                      biometricExtractor
                        .extractBiometrics(userId, eventText, undefined)
                        .then(async (biometric) => {
                          if (biometric) {
                            await biometricExtractor.saveBiometricMeasurement(biometric);
                            logger.debug(
                              { userId, eventId: fullEvent.id, source: biometric.source },
                              'Extracted and saved biometric measurement'
                            );
                          }
                        })
                        .catch(err => {
                          logger.warn({ err, eventId: fullEvent.id }, 'Biometric extraction failed (non-blocking)');
                        });
                    }
                  }
                } catch (error) {
                  logger.warn({ error, eventId: eventResult.event_id }, 'Failed to process event context');
                }
              }
            }

            dayOccasionService
              .processRecentDays(userId, { lookbackDays: 7 })
              .catch(err => {
                logger.warn({ err, userId }, 'Day occasion arc detection failed (non-blocking)');
              });
          })
          .catch(err => {
            logger.warn({ error: err, userId, threadId }, 'Event assembly failed (non-blocking)');
            if (runId) {
              void pipelineRunService.recordStep(runId, {
                step: 'event_assembly',
                success: false,
                error: 'event_assembly_failed',
                duration_ms: 0,
                metadata: { userId, threadId, phase: 'assemble' },
              });
            }
          });
      }

      // Step 12.10.5: Merged extraction — one LLM call for interest/quest/skill cluster
      let mergedClusterHandled = false;
      if (sender === 'USER' && config.enableMergedExtraction) {
        const { shouldRunMergedExtraction } = await import('../ingestion/mergedExtractionGate');
        const mergedEligible = shouldRunMergedExtraction(rawText);
        if (!mergedEligible) {
          costMeter.skipped('merged_extraction');
        } else {
          try {
            const { mergedExtractor } = await import('../ingestion/mergedExtractor');
            const { applyMergedExtractionPayload } = await import('../ingestion/mergedExtractionApplier');
            const result = await mergedExtractor.extract({
              userId,
              rawText,
              sender,
              conversationHistory,
              knownEntityNames: _shadowBaseline.entities.map(e => e.name),
            });
            if (result.payload) {
              const applied = await applyMergedExtractionPayload(userId, messageId, rawText, result.payload);
              mergedClusterHandled = true;
              const productive = applied.interests + applied.quests + applied.skills > 0;
              costMeter.record('merged_extraction', {
                eligible: true,
                invoked: true,
                productive,
              });
            } else {
              costMeter.record('merged_extraction', { eligible: true, invoked: true, productive: false });
            }
          } catch (err) {
            costMeter.record('merged_extraction', { eligible: true, invoked: true, productive: false });
            logger.warn({ err, userId, messageId }, 'Merged extraction failed (non-blocking)');
          }
        }
      }

      // Step 12.11: Detect interests from message text (async, non-blocking)
      // Gated on a cheap keyword signal — see extractionSignals.ts. Skips the LLM
      // call for the many messages with no interest content (the 429 fan-out fix).
      if (mergedClusterHandled) {
        costMeter.skipped('interest_detection');
      } else if (sender === 'USER' && rawText.length > 10 && hasInterestSignal(rawText)) {
        interestDetector
          .detectInterests(userId, rawText, undefined, messageId)
          .then(async (detectedInterests) => {
            if (detectedInterests.length > 0) {
              const { findCoMentionedCharacterIds } = await import('../characters/characterLoreProfileService');
              const { resolveInterestSubjects } = await import('./interestSubjectResolver');
              const coMentionedIds = await findCoMentionedCharacterIds(userId, rawText);
              for (const detected of detectedInterests) {
                try {
                  const subjectResolution = await resolveInterestSubjects(
                    userId,
                    rawText,
                    detected.evidence || '',
                    coMentionedIds,
                  );
                  const interestId = await interestTracker.saveInterest(
                    userId,
                    detected,
                    undefined,
                    messageId,
                    subjectResolution.relatedCharacterIds,
                    subjectResolution,
                  );

                  // Add to scope if category is provided
                  if (detected.interest_category) {
                    await interestTracker.addInterestToScope(
                      userId,
                      interestId,
                      detected.interest_category,
                      detected.context
                    );
                  }

                  logger.debug(
                    { userId, interestName: detected.interest_name, interestId },
                    'Detected and saved interest'
                  );
                } catch (err) {
                  logger.warn({ err, interestName: detected.interest_name }, 'Failed to save interest');
                }
              }
            }
          })
          .catch(err => {
            logger.warn({ err }, 'Interest detection failed (non-blocking)');
          });
      }

      // Step 12.11.5: LoreBook parse engine — deterministic book-aware suggestion
      // seeds from user messages (no LLM). Complements keyword-gated extractors below.
      if (sender === 'USER' && rawText.trim().length >= 12) {
        void import('../lorebook/parser/loreBookIngestionParseService')
          .then(({ ingestLoreBookParseFromMessage }) =>
            ingestLoreBookParseFromMessage(userId, rawText, {
              messageId,
              threadId,
              chatMessageId: ingestOptions?.chatMessageId,
            })
          )
          .then((summary) => {
            if (summary.applied > 0) {
              logger.debug(
                { userId, messageId, applied: summary.applied, byDomain: summary.byDomain },
                'LoreBook ingest parse queued suggestions from chat'
              );
            }
          })
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'LoreBook ingest parse failed (non-blocking)');
          });
      }

      // Step 12.12: Detect quests/progress/skills/projects/life-changes from user
      // messages. Each extractor is an independent LLM call, so each is gated on a
      // cheap keyword signal (extractionSignals.ts) to avoid firing the full
      // cluster on messages with no such content — the core 429 fan-out fix.
      if (sender === 'USER' && rawText.length > 10) {
        if (mergedClusterHandled) {
          if (hasQuestSignal(rawText)) costMeter.skipped('quest_suggestion');
          if (hasSkillSignal(rawText)) costMeter.skipped('skill_suggestion');
        } else {
          if (hasQuestSignal(rawText)) {
            const { questSuggestionService } = await import('../quests/questSuggestionService');
            questSuggestionService
              .processChatMessageForQuestSuggestions(userId, messageId, rawText, conversationHistory)
              .then((count) => {
                if (count > 0) {
                  logger.debug({ userId, messageId, count }, 'Queued quest suggestions from chat');
                }
              })
              .catch(err => {
                logger.warn({ err, userId, messageId }, 'Quest suggestion extraction failed (non-blocking)');
              });
          }

          // 12.12.2b: Detect skills from chat → pending suggestions (user confirms in Skills book)
          if (hasSkillSignal(rawText)) {
            skillExtractionService
              .processChatMessageForSkillSuggestions(userId, messageId, rawText)
              .then((count) => {
                if (count > 0) {
                  logger.debug({ userId, messageId, count }, 'Queued skill suggestions from chat');
                }
              })
              .catch((err) => {
                logger.warn({ err, userId, messageId }, 'Skill suggestion extraction failed (non-blocking)');
              });
          }
        }

        // 12.12.2: Extract progress updates and update existing quests
        if (hasProgressSignal(rawText)) {
        questExtractor
          .extractProgressUpdates(userId, rawText, conversationHistory)
          .then(async (progressUpdates) => {
            if (progressUpdates.length > 0) {
              const results = await questService.updateProgressFromExtraction(userId, progressUpdates);
              if (results.some(r => r.updated)) {
                logger.info(
                  { userId, updatedCount: results.filter(r => r.updated).length },
                  'Auto-updated quest progress from chat message'
                );
              }
            }
          })
          .catch(err => {
            logger.warn({ err, userId, messageId }, 'Progress update extraction failed (non-blocking)');
          });
        }

        if (hasProjectSignal(rawText)) {
          const { projectSuggestionService } = await import('../projects/projectSuggestionService');
          projectSuggestionService
            .processChatMessageForProjectSuggestions(userId, messageId, rawText, conversationHistory)
            .then((count) => {
              if (count > 0) {
                logger.debug({ userId, messageId, count }, 'Queued project suggestions from chat');
              }
            })
            .catch((err) => {
              logger.warn({ err, userId, messageId }, 'Project suggestion extraction failed (non-blocking)');
            });
        }

        // 12.12.3: Detect life changes and handle conflicting quests
        if (hasLifeChangeSignal(rawText)) {
        questExtractor
          .detectLifeChanges(userId, rawText, conversationHistory)
          .then(async (lifeChanges) => {
            if (lifeChanges.abandonedQuests.length > 0 || lifeChanges.pausedQuests.length > 0) {
              // Abandon conflicting quests
              if (lifeChanges.abandonedQuests.length > 0) {
                const abandonResults = await questService.abandonConflictingQuests(userId, lifeChanges.abandonedQuests);
                
                // Convert abandoned quests to goals
                for (const result of abandonResults) {
                  if (result.abandoned) {
                    try {
                      const goalId = await questService.convertAbandonedQuestToGoal(
                        userId,
                        result.questId,
                        lifeChanges.overallReason || result.reason
                      );
                      if (goalId) {
                        logger.info(
                          { userId, questId: result.questId, goalId },
                          'Converted abandoned quest to goal'
                        );
                      }
                    } catch (error) {
                      logger.warn({ error, userId, questId: result.questId }, 'Failed to convert abandoned quest to goal');
                    }
                  }
                }

                if (abandonResults.some(r => r.abandoned)) {
                  logger.info(
                    { userId, abandonedCount: abandonResults.filter(r => r.abandoned).length },
                    'Auto-abandoned quests due to life changes'
                  );
                }
              }

              // Pause quests
              if (lifeChanges.pausedQuests.length > 0) {
                const pauseResults = await questService.pauseQuestsFromLifeChanges(userId, lifeChanges.pausedQuests);
                if (pauseResults.some(r => r.paused)) {
                  logger.info(
                    { userId, pausedCount: pauseResults.filter(r => r.paused).length },
                    'Auto-paused quests due to life changes'
                  );
                }
              }
            }
          })
          .catch(err => {
            logger.warn({ err, userId, messageId }, 'Life change detection failed (non-blocking)');
          });
        }
      } // End of Step 12.12 quest extraction block

      // Step 11: Detect skill and group relationships (async, non-blocking)
      // Detect skill relationships if skills are mentioned
      if (unitIds.length > 0) {
        // Get skills mentioned in this message (via skill extraction or entity detection)
        try {
          const { data: skills } = await supabaseAdmin
            .from('skills')
            .select('id, skill_name')
            .eq('user_id', userId)
            .eq('is_active', true)
            .limit(10);

          if (skills && skills.length >= 2) {
            // Check if message mentions multiple skills
            const mentionedSkills = skills.filter(skill =>
              rawText.toLowerCase().includes(skill.skill_name.toLowerCase())
            );

            if (mentionedSkills.length >= 2) {
              skillNetworkBuilder
                .detectSkillRelationships(userId, rawText, mentionedSkills)
                .then(rels => {
                  if (rels.length > 0) {
                    logger.debug(
                      { userId, relationshipsFound: rels.length },
                      'Detected skill relationships'
                    );
                  }
                })
                .catch(err => {
                  logger.warn({ err, userId, messageId, mentionedSkillCount: mentionedSkills.length }, 'Skill relationship detection failed (non-blocking)');
                });
            }
          }
        } catch (error) {
          logger.warn({ error, userId, messageId }, 'Skill relationship detection check failed');
        }

        // Detect group relationships if groups are mentioned
        try {
          const { data: groups } = await supabaseAdmin
            .from('social_communities')
            .select('id, community_id, members')
            .eq('user_id', userId)
            .limit(10);

          if (groups && groups.length >= 2) {
            // Check if message mentions multiple groups
            const mentionedGroups = groups.filter(group =>
              rawText.toLowerCase().includes(group.community_id.toLowerCase())
            );

            if (mentionedGroups.length >= 2) {
              groupNetworkBuilder
                .detectGroupRelationships(
                  userId,
                  rawText,
                  mentionedGroups.map(g => ({
                    id: g.id,
                    name: g.community_id,
                    members: g.members || [],
                  }))
                )
                .then(rels => {
                  if (rels.length > 0) {
                    logger.debug(
                      { userId, relationshipsFound: rels.length },
                      'Detected group relationships'
                    );
                  }
                })
                .catch(err => {
                  logger.warn({ err }, 'Group relationship detection failed (non-blocking)');
                });
            }
          }
        } catch (error) {
          logger.warn({ error }, 'Group relationship detection check failed');
        }
      }

      // Step 11.3: Detect romantic relationships (async, non-blocking)
      if (sender === 'USER' && (unitIds.length > 0 || hasRomanticSignals(rawText) || hasVicariousRelationshipSignals(rawText))) {
        try {
          const romanticDetectionPromise = this.detectRomanticRelationshipsAsync(userId, rawText, unitIds, messageId);
          romanticDetectionPromise.catch((err: unknown) => {
            logger.warn({ err }, 'Romantic relationship detection failed');
          });
        } catch (err) {
          logger.warn({ err }, 'Failed to initiate romantic relationship detection');
        }
      }

      // Step 12: Update thread timestamp
      try {
        await this.updateThreadTimestamp(threadId);
      } catch (err) {
        logger.warn({ err, userId, threadId }, 'Failed to update thread timestamp, continuing');
      }

      // Step 12.5: Thread intelligence — fold this turn into the canonical
      // thread metadata (Phase 2) and refresh living summaries if stale (Phase 1).
      // Incremental, single store (conversation_sessions.metadata.threadMeta),
      // never a full thread scan. Non-blocking.
      try {
        const { threadIntelligenceService } = await import('./threadIntelligenceService');
        await threadIntelligenceService.updateOnMessage(userId, threadId, {
          people: _threadMetaTurn.people,
          places: _threadMetaTurn.places,
          at: new Date().toISOString(),
          addedMessages: 1,
        });
        // Summary regen is staleness-gated internally; fire-and-forget so it
        // never blocks the chat turn.
        import('./threadSummaryService').then(({ threadSummaryService }) => {
          threadSummaryService.maybeRefresh(userId, threadId).catch(() => {});
        }).catch(() => {});
      } catch (err) {
        logger.warn({ err, userId, threadId }, 'Thread intelligence update failed (non-blocking)');
      }

      // Step 12.13: Group candidate detection — non-blocking, fire-and-forget
      // Detects recurring people clusters and named groups in USER messages.
      // Results land in group_candidates table for user review — nothing is auto-created.
      if (sender === 'USER' && rawText.length > 15) {
        groupCandidateService
          .processChatMessage(userId, rawText, messageId)
          .catch(err => {
            logger.warn({ err }, 'Group candidate detection failed (non-blocking)');
          });
      }

      // Step 12.14: Timeline stitching — attach time metadata to events/entities (never time cards)
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../timeline/timelineStitchingIntegrationService')
          .then(({ runTimelineStitchingForMessage }) =>
            runTimelineStitchingForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
              ingestOptions?.sourceCreatedAt ?? new Date().toISOString(),
              threadId,
              new Date().toISOString(),
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Timeline stitching failed (non-blocking)');
          });
      }

      // Step 12.15: Organization inference — employer/school/platform org suggestions
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../organizations/inference/organizationInferenceIntegrationService')
          .then(({ runOrganizationInferenceForMessage }) =>
            runOrganizationInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Organization inference failed (non-blocking)');
          });
      }

      // Step 12.16: Quest Log inference — quests/tasks/features route to Quest Log UI
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../questLog/inference/questLogInferenceIntegrationService')
          .then(({ runQuestLogInferenceForMessage }) =>
            runQuestLogInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Quest Log inference failed (non-blocking)');
          });
      }

      // Step 12.17: Emotion / sentiment / significance — metadata on story objects, not cards
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../emotion/emotionInferenceIntegrationService')
          .then(({ runEmotionInferenceForMessage }) =>
            runEmotionInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Emotion inference failed (non-blocking)');
          });
      }

      // Step 12.18: Preference / taste / favorite — profile signals, not book cards
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../preferences/preferenceInferenceIntegrationService')
          .then(({ runPreferenceInferenceForMessage }) =>
            runPreferenceInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Preference inference failed (non-blocking)');
          });
      }

      // Step 12.18b removed from fire-and-forget path.
      // Memory Quality runs as a durable, checkpointed stage in ingestionQueue
      // after core ingest (see process() MEMORY_QUALITY stage).

      // Step 12.19: Media / content / fandom — taste/context signals, not always cards
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../media/mediaInferenceIntegrationService')
          .then(({ runMediaInferenceForMessage }) =>
            runMediaInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Media inference failed (non-blocking)');
          });
      }

      // Step 12.20: Status / lifecycle — entity state metadata, append-only transitions
      if (sender === 'USER' && rawText.trim().length >= 8) {
        void import('../status/statusInferenceIntegrationService')
          .then(({ runStatusInferenceForMessage }) =>
            runStatusInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Status inference failed (non-blocking)');
          });
      }

      // Step 12.21: Provenance / evidence — receipt trail behind every durable memory
      if (rawText.trim().length >= 8) {
        void import('../provenance/provenanceInferenceIntegrationService')
          .then(({ runProvenanceInferenceForMessage }) =>
            runProvenanceInferenceForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
              {
                sourceThreadId: threadId,
                authorRole: sender === 'USER' ? 'user' : 'assistant',
              },
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Provenance inference failed (non-blocking)');
          });
      }

      // Step 12.22: Truth-state gate — canonization lifecycle for claims
      if (rawText.trim().length >= 8) {
        void import('../truthState/truthStateIntegrationService')
          .then(({ runTruthStateForMessage }) =>
            runTruthStateForMessage(
              userId,
              rawText,
              ingestOptions?.chatMessageId ?? messageId,
              {
                sourceThreadId: threadId,
                authorRole: sender === 'USER' ? 'user' : 'assistant',
              },
            ),
          )
          .catch((err) => {
            logger.warn({ err, userId, messageId }, 'Truth-state gate failed (non-blocking)');
          });
      }

      // Shadow mode — A/B comparison only; off by default (ENABLE_SHADOW_EXTRACTION=true)
      if (config.enableShadowExtraction && sender === 'USER') {
        setImmediate(() => {
          shadowModeOrchestrator.runShadow({
            messageId,
            userId,
            rawText,
            sender,
            conversationHistory,
            knownEntityNames: _shadowBaseline.entities.map(e => e.name),
            baseline: _shadowBaseline,
          }).catch(() => {});
        });
      }

      // Emit the per-message LLM cost summary (ingestion.cost) and stage latency.
      stageTimer.mark('detectors_and_assembly');
      costMeter.flush();
      stageTimer.flush();

      // Return the results
      return {
        messageId,
        utteranceIds,
        unitIds,
        resolvedEntityIds: _resolvedEntityIds,
        resolvedLocationIds: _resolvedLocationIds,
        entityResolutionFailed: _entityResolutionFailed,
        promotedEntities: _promotedEntities,
      };
    }
  }
}
