import { randomUUID } from 'crypto';

import type OpenAI from 'openai';

import { config } from '../config';
import { logger } from '../logger';
import { openai } from '../lib/openai';
import { hasTemporalSignal } from './chat/temporalSignal';
import { StageTimer } from '../lib/stageTimer';
import type { MemoryEntry, ResolvedMemoryEntry } from '../types';
import type { CurrentContext, SoulProfileContext } from '../types/currentContext';
import type { ChatContextExtension } from '../types/timelineInsight';
import { extractTags, shouldPersistMessage, isTrivialMessage } from '../utils/keywordDetector';
import { messageReferencesMention } from '../utils/disambiguationUtils';
import { classifyPostgresError, StorageBlockedError } from '../utils/postgresError';
import { recordSkippedOperation, setTurnComplexityClass } from '../lib/messageCostTracker';
import { isClosedScopeQuery, isFocusEntityRelevant } from '@lorebook/api-contracts';
import { resolveDecoratorPlan } from './chat/decoratorRouting';
import { resolveChatSubjectRetarget } from './chat/chatSubjectRetarget';
import { enrichChatFocusWithDatingBook, isDatingRomanceChatFocus } from './chat/datingBookChatFocus';
import { buildClientSourcesWithRejected, type RejectedEvidenceItem } from './chat/clientSourcesBuilder';
import { BIOGRAPHY_RE, EDUCATION_RE, WORK_RE } from './chat/recallIntentPatterns';
import { cognitiveObservatory } from './cognitiveObservatory';
import {
  evaluateComposition,
  recomposeResponseDraft,
  type CompositionPlan,
  type CompositionQualityResult,
} from './responseComposition';

import {
  isBeliefChallengeAllowed,
  evaluateBelief,
  generateBeliefChallenge,
} from './conversationCentered/beliefChallenge';
import {
  resolveEntityContextFromComposer,
  resolveFocusedCharacter,
} from './characters/characterChatTargetResolver';
import { applyCharacterChatKnowledgeUpdate } from './characters/characterChatCorrectionService';
import { ingestionQueue, type JobPriority } from './ingestion/ingestionQueue';
import {
  buildDurabilityPayload,
  ChatDurabilityError,
  isChatDurabilityError,
  incMetric,
  type ChatDurabilityPayload,
} from './chat/chatDurability';
import { classifyIngestionError } from './ingestion/ingestionJobStates';
import { isOpenAiBudgetExceededError } from './openaiBudgetService';
import { tokenBudgetService } from './chat/tokenBudgetService';
import { compactionService } from './chat/compactionService';
import { createOpenAIChatStream, type LorekeeperChatStream } from './chat/openaiChatStreamAdapter';
import {
  attachmentMetaFromImages,
  buildUserChatContent,
  resolveUserMessageText,
  type ChatImageAttachment,
} from './chat/chatImageInput';
import { storeChatImageAttachments } from './chat/chatAttachmentStorage';
import {
  buildIngestTextFromVision,
  summarizeChatImages,
} from './chat/chatVisionSummaryService';
import {
  buildConversationLoreContextBlock,
  linkChatPhotosToLore,
  type ChatPhotoLoreContext,
} from './chat/chatPhotoLoreLinker';
import { responseSafetyService } from './conversationCentered/responseSafetyService';
import { tangentTransitionDetector, type TransitionAnalysis, type EmotionalState } from './conversationCentered/tangentTransitionDetector';
import { entityAmbiguityService } from './entityAmbiguityService';
import { essenceProfileService } from './essenceProfileService';
import { essenceRefinementEngine } from './essenceRefinement';
import { epiphanySessionManager } from './epiphanyEngine/epiphanySessionManager';
import { intentDetectionService } from './intentDetectionService';
import { locationService } from './locationService';
import { memoirService } from './memoirService';
import { buildActionsFromMeaning } from './ontology/actionPlanService';
import { runLoreInterpretationPipeline, resolveMeaningForPlanner } from './pipeline/loreInterpretationPipeline';
import { runLoreAgents } from './agents/loreAgentOrchestrator';
import { buildPersonaEvidenceBlock } from './agents/loreAgentEvidenceBuilder';
import { resolveMessageEntitiesForDisplay } from './chat/messageEntityDisplayService';
import {
  collectCreationOutcomesForMessage,
  summarizeCreationOutcomes,
  type CreationOutcome,
} from './creationOutcomeService';
import {
  collectStaleProjectionHints,
  type StaleProjectionHint,
} from './staleProjectionHintService';
import { loadEntityAnalyticsForContext } from './chat/entityAnalyticsLoader';
import { perceptionService } from './perceptionService';
import { ragPacketCacheService } from './ragPacketCacheService';
import { buildRAGPacket as _buildRAGPacket } from './chat/ragBuilderService';
import { scoreContext, logScoringDecisions } from './chat/contextScoringService';
import {
  buildSystemPrompt as _buildSystemPrompt,
  buildEssenceContext as _buildEssenceContext,
  extractIdentityFromChatMessage as _extractIdentityFromChatMessage,
  buildIdentityCoreContext as _buildIdentityCoreContext,
  resolveCurrentFocusLine as _resolveCurrentFocusLine,
} from './chat/systemPromptBuilder';
import {
  checkContinuity as _checkContinuity,
  findConnections as _findConnections,
  generateCitations as _generateCitations,
  detectArchivistIntent as _detectArchivistIntent,
  mightBeRefinement as _mightBeRefinement,
  getRecentInsights as _getRecentInsights,
  getStrategicGuidance as _getStrategicGuidance,
} from './chat/chatAnalysisHelpers';
import {
  getOrCreateChatSession as _getOrCreateChatSession,
  ensureChatSession as _ensureChatSession,
  detectMemorySuggestion as _detectMemorySuggestion,
  ingestMessageWithContext as _ingestMessageWithContext,
} from './chat/chatPersistenceService';
import { ChatPersonaRL } from './reinforcementLearning/chatPersonaRL';
import { supabaseAdmin } from './supabaseClient';
import { bumpThreadActivity } from './conversationCentered/threadActivity';
import { taskEngineService } from './taskEngineService';
import { parseMessageTimestamp, resolveChronoInText } from '../utils/temporalResolver';
import { timelineManager } from './timelineManager';
import { extendChatContext } from './timelineInsight';

export type ChatSource = {
  type: 'entry' | 'event' | 'chapter' | 'character' | 'location' | 'task' | 'document' | 'photo' | 'hqi' | 'fabric' | 'knowledge';
  id: string;
  /** Optional UI id used to open the owning library record. */
  navigationId?: string;
  title: string;
  snippet?: string;
  date?: string;
  /** Evidence-contract score (0–100): how defensibly this source belongs in the answer. */
  relevanceScore?: number;
  relevanceReasons?: string[];
  usage?: 'supporting' | 'background' | 'rejected';
  rejectionReason?: string;
};

export type MemoryClaim = {
  claim_id: string;
  entity_name: string;
  claim_text: string;
  confidence: number;
  source: 'USER' | 'AI' | 'EXTERNAL';
  sentiment?: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' | 'MIXED';
};

export type ChatFocusPayload = {
  entityId: string;
  entityName: string;
  entityType: string;
  sourceSurface: string;
  sourceLabel: string;
  relationshipId?: string;
  relationshipName?: string;
  knowledgeScope?: string;
  initialPrompt?: string;
  sessionStats?: {
    messagesSent: number;
    connectionDelta: number;
    affectionDelta: number;
    lastUpdatedAt?: string;
  };
  baseline?: {
    affectionScore?: number;
    connectionScore?: number;
    healthScore?: number;
  };
  documentAttachments?: Array<{
    fileId: string;
    fileName: string;
    kind?: string | null;
    resumeDocumentId?: string | null;
  }>;
};

export type OmegaChatResponse = {
  answer: string;
  entryId?: string;
  characterIds?: string[];
  connections?: string[];
  continuityWarnings?: string[];
  timelineUpdates?: string[];
  strategicGuidance?: string;
  extractedDates?: Array<{ date: string; context: string }>;
  sources?: ChatSource[];
  citations?: Array<{ text: string; sourceId: string; sourceType: string }>;
  memories?: MemoryClaim[]; // Memory claims used in this response
  memorySuggestion?: MemorySuggestion; // Proactive memory suggestion
  compositionPlan?: CompositionPlan;
  compositionQuality?: {
    version: string;
    passed: boolean;
    score: number;
    reasons: string[];
    recompositionAttempted: boolean;
    recomposed: boolean;
  };
  mentionedEntities?: Array<{
    id: string;
    name: string;
    type: 'character' | 'location' | 'organization' | 'event';
    confidence?: number;
    provenance?: 'character_book' | 'location_book' | 'organization_book' | 'events_book' | 'omega_entity';
    mentionStatus?: 'confirmed' | 'mentioned_only';
    lifecycleStatus?: 'RESOLVED' | 'UNRESOLVED' | 'GENERIC' | 'GROUP' | 'IGNORE';
    identityStage?: 'MENTION' | 'CANDIDATE' | 'RESOLVED' | 'CHARACTER' | 'CORE_CHARACTER';
    identityConfidence?: number;
  }>;
  suggestedActions?: ChatSuggestedAction[];
};

export type MemorySuggestion = {
  proposal_id: string;
  entity_name: string;
  claim_text: string;
  confidence: number;
  source_excerpt: string;
  reasoning?: string;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
};

export type ChatSuggestedAction = {
  id: string;
  label: string;
  kind: 'open_sources' | 'search' | 'prefill' | 'fork' | 'navigate' | 'crud_confirm';
  prompt?: string;
  query?: string;
  targetId?: string;
  surface?: 'characters' | 'family' | 'timeline' | 'documents' | 'photos';
  apiMethod?: 'POST' | 'PATCH';
  apiPath?: string;
  apiBody?: Record<string, unknown>;
  successMessage?: string;
};

function buildSuggestedActions(input: {
  message: string;
  sources: ChatSource[];
  mentionedEntities: Array<{ id: string; name: string; type: 'character' | 'location' | 'organization' | 'event' }>;
  timelineUpdates: string[];
  memorySuggestion: MemorySuggestion | null;
  disambiguationPrompt: StreamingChatResponse['metadata']['disambiguationPrompt'] | null;
  ontologyActions?: ChatSuggestedAction[];
}): ChatSuggestedAction[] {
  const actions: ChatSuggestedAction[] = [...(input.ontologyActions ?? [])];
  const add = (action: ChatSuggestedAction) => {
    if (!actions.some((existing) => existing.id === action.id)) actions.push(action);
  };

  if (input.sources.length > 0) {
    add({
      id: 'open-sources',
      label: 'Review sources',
      kind: 'open_sources',
      targetId: input.sources[0]?.id,
    });
  }

  const wantsToOpenRecord = /\b(open|pull up|show|view|display|bring up)\b/i.test(input.message);
  const documentSource = input.sources.find((source) => source.type === 'document');
  const photoSource = input.sources.find((source) => source.type === 'photo');
  if (wantsToOpenRecord && documentSource) {
    add({
      id: `open-document-${documentSource.id}`,
      label: `Open ${documentSource.title || 'document'}`,
      kind: 'navigate',
      surface: 'documents',
      targetId: documentSource.navigationId ?? documentSource.id,
    });
  }
  if (wantsToOpenRecord && photoSource) {
    add({
      id: `open-photo-${photoSource.id}`,
      label: `Open ${photoSource.title || 'photo'}`,
      kind: 'navigate',
      surface: 'photos',
      targetId: photoSource.navigationId ?? photoSource.id,
    });
  }

  if (input.memorySuggestion) {
    add({
      id: 'confirm-memory',
      label: 'Confirm memory',
      kind: 'prefill',
      prompt: `Yes, remember this: ${input.memorySuggestion.claim_text}`,
    });
  }

  if (input.disambiguationPrompt) {
    add({
      id: 'clarify-entity',
      label: 'Clarify who this is',
      kind: 'prefill',
      prompt: `When I said "${input.disambiguationPrompt.mention_text}", I meant `,
    });
  }

  const primaryEntity = input.mentionedEntities[0];
  if (primaryEntity) {
    add({
      id: `ask-entity-${primaryEntity.id}`,
      label: `Ask about ${primaryEntity.name}`,
      kind: 'prefill',
      prompt: `What do you know about ${primaryEntity.name} across my Lore Book?`,
      targetId: primaryEntity.id,
    });
  }

  if (input.timelineUpdates.length > 0 || /\b(date|timeline|when|chapter|event|happened)\b/i.test(input.message)) {
    add({
      id: 'refine-timeline',
      label: 'Refine timeline',
      kind: 'prefill',
      prompt: 'Help me refine the timeline details from this conversation.',
    });
  }

  if (/\b(remember|recall|what do you know|have i ever|find)\b/i.test(input.message)) {
    add({
      id: 'search-related',
      label: 'Find related memories',
      kind: 'search',
      query: input.message.slice(0, 160),
    });
  }

  add({
    id: 'fork-thread',
    label: 'Branch from here',
    kind: 'fork',
  });

  if (actions.length < 3) {
    add({
      id: 'go-deeper',
      label: 'Go deeper',
      kind: 'prefill',
      prompt: 'Go deeper on this and connect it to the broader patterns in my Lore Book.',
    });
  }

  return actions.slice(0, 6);
}

export type StreamingChatResponse = {
  content?: string; // For non-streaming responses (like recall)
  stream: LorekeeperChatStream;
  metadata: {
    entryId?: string;
    characterIds?: string[];
    sources?: ChatSource[];
    connections?: string[];
    continuityWarnings?: string[];
    timelineUpdates?: string[];
    memorySuggestion?: MemorySuggestion;
    disambiguationPrompt?: {
      type: 'ENTITY_CLARIFICATION';
      /** Persisted entity_questions row id (creation-time near-duplicate flow) */
      question_id?: string;
      /** Allow selecting multiple existing people for one mention */
      multi_select?: boolean;
      mention_text: string;
      options: Array<{
        label: string;
        subtitle?: string;
        entity_id: string;
        entity_type: string;
      }>;
      skippable: boolean;
      explanation: string;
    };
    // Memory Recall fields
    response_mode?: 'RECALL' | 'SILENCE' | string;
    recall_sources?: Array<{
      entry_id: string;
      timestamp: string;
      summary?: string;
      emotions?: string[];
      themes?: string[];
      entities?: string[];
    }>;
    recall_meta?: {
      persona?: string;
      recall_type?: string;
    };
    confidence_label?: string;
    disclaimer?: string;
    // Cognitive observability — Phase 2
    modeDecision?: {
      mode: string;
      confidence: number;
      reasoning: string;
    };
    ragStats?: {
      sourceCount: number;
      cacheHit: boolean;
      retrievalMs: number;
      contextItems: number;
    };
    compositionPlan?: CompositionPlan;
    compositionQuality?: {
      version: string;
      passed: boolean;
      score: number;
      reasons: string[];
      recompositionAttempted: boolean;
      recomposed: boolean;
    };
    citations?: Array<{ text: string; sourceId: string; sourceType: string }>;
    activePersona?: string;
    sessionId?: string;
    messageId?: string;
    assistantMessageId?: string;
    /** Structured durability boundary (user save / assistant / ingestion). */
    durability?: ChatDurabilityPayload;
    /** Occasional themed "Noted." lead-in on a normal reply. */
    notedLeadIn?: boolean;
    /** Chat-driven group/organization write outcome — drives the client's success toast. */
    organizationId?: string;
    organizationName?: string;
    groupCreated?: boolean;
    groupRenamed?: boolean;
    groupWriteMembers?: unknown;
    continuityAcknowledged?: {
      signals: string[];
      entityHints: string[];
      timelineSignificant: boolean;
    };
    mentionedEntities?: Array<{
      id: string;
      name: string;
      type: 'character' | 'location' | 'organization' | 'event';
      confidence?: number;
      provenance?: 'character_book' | 'location_book' | 'organization_book' | 'events_book' | 'omega_entity';
      mentionStatus?: 'confirmed' | 'mentioned_only';
      lifecycleStatus?: 'RESOLVED' | 'UNRESOLVED' | 'GENERIC' | 'GROUP' | 'IGNORE';
      identityStage?: 'MENTION' | 'CANDIDATE' | 'RESOLVED' | 'CHARACTER' | 'CORE_CHARACTER';
      identityConfidence?: number;
    }>;
    suggestedActions?: ChatSuggestedAction[];
    /** P1 creation protocol decisions for names in this turn (read-only). */
    creationOutcomes?: CreationOutcome[];
    creationOutcomeSummary?: string | null;
    sensemakingContract?: {
      id: string;
      name: string;
      filteredItems: number;
      totalItems: number;
    };
    staleProjectionHints?: StaleProjectionHint[];
    staleProjectionSummary?: string | null;
    mode?: string;
    confidence?: number;
    /** Resolved shape of a mode-routed turn, replayed by "try again". */
    resolvedTurnState?: import('./chat/assistantPersistMetadata').ResolvedTurnState;
  };
  /**
   * The chip-eligible entity list at return time only reflects the user's
   * message — the reply text doesn't exist yet (the stream hasn't been
   * consumed). Call this once the full reply is assembled to fold in any
   * entity names the assistant itself introduced, so they get highlighted too.
   */
  resolveReplyMentionedEntities?: (replyText: string) => Promise<MentionedEntityChip[]>;
};

export type MentionedEntityChip = {
  id: string;
  name: string;
  type: 'character' | 'location' | 'organization' | 'event';
  confidence?: number;
  provenance?: 'character_book' | 'location_book' | 'organization_book' | 'events_book' | 'omega_entity';
  mentionStatus?: 'confirmed' | 'mentioned_only';
  lifecycleStatus?: 'RESOLVED' | 'UNRESOLVED' | 'GENERIC' | 'GROUP' | 'IGNORE';
  identityStage?: 'MENTION' | 'CANDIDATE' | 'RESOLVED' | 'CHARACTER' | 'CORE_CHARACTER';
  identityConfidence?: number;
};

const TIMELINE_UPDATE_ICON: Record<MentionedEntityChip['type'], string> = {
  character: '👤',
  location: '📍',
  organization: '🏢',
  event: '📅',
};

const TIMELINE_UPDATE_LABEL: Record<MentionedEntityChip['type'], string> = {
  character: 'Person',
  location: 'Place',
  organization: 'Organization',
  event: 'Event',
};

/**
 * Surfaces which entities this turn actually touched (mention_count/omega_entities
 * bookkeeping already happens via ingestMessageWithContext regardless of this label —
 * this just reflects that real linkage back to the user, top 3 by confidence).
 * Low-confidence passing mentions are excluded so this doesn't fire on every name-drop.
 */
export function buildTimelineUpdateLabels(entities: MentionedEntityChip[]): string[] {
  return [...entities]
    .filter((e) => e.mentionStatus === 'confirmed' || (e.confidence ?? 0) >= 0.8)
    .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
    .slice(0, 3)
    .map((e) => `${TIMELINE_UPDATE_ICON[e.type]} Linked ${e.name} (${TIMELINE_UPDATE_LABEL[e.type]})`);
}

class OmegaChatService {
  private personaRL: ChatPersonaRL;

  /**
   * Process passing thought (fire-and-forget, non-blocking)
   * Detects thought type, checks insecurity patterns, generates response
   */
  private async processPassingThought(
    userId: string,
    message: string,
    messageId: string
  ): Promise<void> {
    try {
      // Quick check: is this likely a passing thought?
      // Short messages (<200 chars) that aren't questions are candidates
      if (message.length > 200 || message.includes('?')) {
        return; // Probably not a passing thought
      }

      const { thoughtOrchestrationService } = await import('./thoughtOrchestration/thoughtOrchestrationService');
      
      // Process thought (target <300ms)
      const result = await thoughtOrchestrationService.processThought(
        userId,
        message,
        { messageId }
      );

      // If it's an insecurity with a response, we could optionally:
      // 1. Include response in chat metadata
      // 2. Show as a gentle interruption
      // 3. Store for later reference
      // For now, just process and store - UI can query separately
      
      logger.debug(
        { 
          userId, 
          thoughtType: result.classification.type,
          posture: result.response.posture,
          processingTime: result.processing_time_ms 
        },
        'Passing thought processed'
      );
    } catch (error) {
      // Fail silently - never interrupt chat flow
      logger.debug({ err: error }, 'Thought processing failed');
    }
  }

  constructor() {
    this.personaRL = new ChatPersonaRL();
  }

  /**
   * Build comprehensive RAG packet with ALL lore knowledge
   */
  private async buildRAGPacket(
    userId: string,
    message: string,
    currentContext?: CurrentContext,
    scopePlan?: import('./responseScope').ResponseScopePlan,
    currentMessageId?: string,
    chatFocus?: ChatFocusPayload,
    goal?: import('./conversationReasoning').ConversationGoalState | null,
    resolvedTurnState?: { originalMessageText?: string } | null,
    discourseResolution?: import('./conversationReasoning').DiscourseResolution | null,
    resumeDocumentId?: string,
    documentIds?: string[],
  ) {
    return _buildRAGPacket(
      userId,
      message,
      currentContext,
      this.extractDatesAndTimes.bind(this),
      scopePlan,
      currentMessageId,
      chatFocus
        ? { id: chatFocus.entityId, name: chatFocus.entityName, type: chatFocus.entityType }
        : undefined,
      goal,
      resolvedTurnState,
      discourseResolution,
      resumeDocumentId,
      documentIds,
    );
  }

  /**
   * Extract dates and times from message using TimeEngine
   */
  async extractDatesAndTimes(message: string): Promise<Array<{ date: string; context: string; precision: string; confidence: number }>> {
    // Cheap pre-gate: an LLM ran on EVERY message to find temporal references,
    // but most messages contain none. Skip the call when there's no date/time
    // signal at all — zero quality loss (nothing to extract) and one fewer LLM
    // call on the majority of messages.
    if (!hasTemporalSignal(message)) return [];
    try {
      // First, use OpenAI to identify temporal references
      const completion = await openai.chat.completions.create({
        model: config.defaultModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'Extract all dates, times, and temporal references from the text. Return JSON with array of {text: original text, context: brief description}. Include relative dates like "yesterday", "last week", "next month", and absolute dates.'
          },
          {
            role: 'user',
            content: message
          }
        ]
      });

      const parsed = JSON.parse(completion.choices[0]?.message?.content ?? '{}');
      const temporalRefs = parsed.dates || parsed.temporal_references || [];

      // Parse each reference using TimeEngine
      const extracted = temporalRefs.map((ref: any) => {
        const text = ref.text || ref.date || '';
        const temporalRef = parseMessageTimestamp(text, new Date(), false);
        const chronoWindow = temporalRef.confidence < 0.5 ? resolveChronoInText(text) : null;
        const timestamp = chronoWindow?.start ?? temporalRef.timestamp;

        return {
          date: timestamp.toISOString(),
          context: ref.context || text,
          precision: temporalRef.precision,
          confidence: chronoWindow?.confidence ?? temporalRef.confidence,
          originalText: temporalRef.originalText || text,
        };
      });

      return extracted;
    } catch (error) {
      logger.error({ error }, 'Failed to extract dates');
      return [];
    }
  }

  /**
   * Check continuity issues
   */
  private async checkContinuity(
    userId: string,
    message: string,
    extractedDates: Array<{ date: string; context: string; precision?: string; confidence?: number }>,
    orchestratorSummary: any
  ): Promise<string[]> {
    return _checkContinuity(userId, message, extractedDates, orchestratorSummary);
  }

  /**
   * Find connections
   */
  private async findConnections(
    userId: string,
    message: string,
    orchestratorSummary: any,
    hqiResults: any[],
    sources: ChatSource[]
  ): Promise<string[]> {
    return _findConnections(userId, message, orchestratorSummary, hqiResults, sources);
  }

  /**
   * Generate inline citations from sources
   */
  private generateCitations(sources: ChatSource[], answer: string): Array<{ text: string; sourceId: string; sourceType: string }> {
    return _generateCitations(sources, answer);
  }

  /**
   * Build comprehensive system prompt with ALL lore knowledge
   */
  private buildSystemPrompt(
    orchestratorSummary: any,
    connections: string[],
    continuityWarnings: string[],
    strategicGuidance: string | null,
    sources: ChatSource[],
    loreData?: {
      allCharacters?: any[];
      allLocations?: any[];
      allChapters?: any[];
      timelineHierarchy?: any;
      allPeoplePlaces?: any[];
      essenceProfile?: any;
      identityCoreProfile?: any;
      characterAttributesMap?: Record<string, any[]>;
      characterMemoriesMap?: Record<string, Array<{ summary: string; createdAt: string }>>;
      romanticRelationships?: any[];
      corrections?: any[];
      deprecatedUnits?: any[];
      workoutEvents?: any[];
      recentBiometrics?: any[];
      topInterests?: any[];
      recentInterpretations?: any[];
      stableArcs?: any[];
      episodicEvents?: any[];
      socialCommunities?: any[];
      crystallizedKnowledge?: Array<{ knowledge_type: string; human_readable_claim: string; confidence: number }>;
      romanticContext?: any[];
    },
    entityContext?: { type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP' | 'ROMANTIC_RELATIONSHIP'; id: string },
    entityAnalytics?: any,
    entityConfidence?: number | null,
    analyticsGate?: any,
    personaBlend?: { primary: string; secondary: string[]; weights: Record<string, number> },
    transitionAnalysis?: TransitionAnalysis | null,
    currentEmotionalState?: EmotionalState | null,
    currentFocusLine?: string,
    timelineInsight?: ChatContextExtension & { layer?: string },
    continuityIntent?: import('../utils/continuityIntentDetection').ContinuityIntent | null,
    userId?: string,
    agentEvidenceBlock?: string | null,
    selfModelBlock?: string | null
  ): string {
    return _buildSystemPrompt(orchestratorSummary, connections, continuityWarnings, strategicGuidance, sources, loreData, entityContext, entityAnalytics, entityConfidence, analyticsGate, personaBlend, transitionAnalysis, currentEmotionalState, currentFocusLine, timelineInsight, continuityIntent, userId, agentEvidenceBlock, selfModelBlock);
  }

  /**
   * Build essence profile context string for system prompt
   */
  private buildEssenceContext(profile: any): string {
    return _buildEssenceContext(profile);
  }

  /**
   * Extract identity signals from chat message
   */
  private async extractIdentityFromChatMessage(
    userId: string,
    message: string,
    messageId?: string
  ): Promise<void> {
    return _extractIdentityFromChatMessage(userId, message, messageId);
  }

  /**
   * Build Identity Core context string for system prompt
   */
  private buildIdentityCoreContext(profile: any): string {
    return _buildIdentityCoreContext(profile);
  }

  /** Resolve "Current focus" line for system prompt from currentContext (thread name or timeline node title). */
  private async resolveCurrentFocusLine(
    userId: string,
    currentContext?: CurrentContext
  ): Promise<string | undefined> {
    return _resolveCurrentFocusLine(userId, currentContext);
  }

  /**
   * Chat with streaming support
   */
  /**
   * Return-to-thread orientation block for the system prompt. Empty string
   * unless the thread has been idle 24h+. Includes recurring scenes
   * (continuity_strength ≥ 0.72 — 3+ traced occurrences) the thread
   * participated in: structural facts the model may reference when relevant
   * but must never interpret emotionally.
   */
  private async buildReturnToThreadContext(userId: string, threadId: string): Promise<string> {
    let context = '';
    try {
      const { data: threadRow } = await supabaseAdmin
        .from('conversation_sessions')
        .select('title, metadata')
        .eq('id', threadId)
        .eq('user_id', userId)
        .maybeSingle();
      if (!threadRow) return '';

      // Idle gap is measured from the last MESSAGE, not the session row's
      // updated_at: background machinery (subtitle extraction, ingestion
      // bookkeeping) touches the row constantly, which silently reset the
      // idle clock and made the 24h gap undetectable for real users.
      const { data: lastMsg } = await supabaseAdmin
        .from('chat_messages')
        .select('created_at')
        .eq('session_id', threadId)
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!lastMsg?.created_at) return '';

      const idleHours = (Date.now() - new Date(lastMsg.created_at).getTime()) / 3_600_000;
      if (idleHours < 24) return '';

      const idleDays = Math.floor(idleHours / 24);
      const timeLabel = idleDays === 1 ? '1 day' : `${idleDays} days`;

      // Prefer the structured, deterministic continuity card (Phase 3) built from
      // conversation_sessions.metadata.threadMeta — people/places/projects/episodes/
      // open loops + the living medium summary. Falls back to the legacy
      // subtitle/dominantEntities only when threadMeta is empty.
      let continuityBody = '';
      try {
        const { threadIntelligenceService } = await import('./conversationCentered/threadIntelligenceService');
        const { card } = await threadIntelligenceService.getContinuity(userId, threadId);
        if (card) continuityBody = `\n${card}`;
      } catch (err) {
        logger.warn({ err, threadId }, 'Continuity card lookup failed, falling back');
      }
      if (!continuityBody) {
        const subtitle = (threadRow.metadata as any)?.subtitle as string | undefined;
        const entities: string[] = (threadRow.metadata as any)?.dominantEntities ?? [];
        const entityPhrase = entities.length > 0 ? ` The recurring context included: ${entities.slice(0, 3).join(', ')}.` : '';
        const subtitlePhrase = subtitle ? ` The last topic was: ${subtitle}.` : '';
        continuityBody = `${subtitlePhrase}${entityPhrase}`;
      }
      context = `\n\n**THREAD RESUMED AFTER ${timeLabel.toUpperCase()} GAP**: This conversation was last active ${timeLabel} ago.${continuityBody}\nOrient naturally to the resumed context — no dramatic welcome, just quiet continuity.`;

      try {
        const { eventCandidateService } = await import('./eventCandidates/eventCandidateService');
        const scenes = await eventCandidateService.getRecurringScenesForThread(userId, threadId);
        if (scenes.length > 0) {
          const sceneLines = scenes.map(s => {
            const who = (s.dominant_entity_names ?? []).slice(0, 3).join(', ');
            const lastSeen = s.last_seen_at ? new Date(s.last_seen_at).toISOString().slice(0, 10) : 'unknown';
            return `- "${s.canonical_title}"${who ? ` (${who})` : ''} — ${s.occurrence_count} occurrences on record, last ${lastSeen}`;
          });
          context += `\n**RECURRING SCENES IN THIS THREAD** (traced, structural — reference only when relevant, never interpret what they mean emotionally):\n${sceneLines.join('\n')}`;
        }
        logger.info({ userId, threadId, idleDays, scenes: scenes.length }, 'Return-to-thread context injected');
      } catch (err) {
        logger.warn({ err, threadId }, 'Recurring scene lookup failed, continuing without');
      }
    } catch (err) {
      logger.warn({ err, threadId }, 'Return-to-thread context lookup failed, continuing without');
    }
    return context;
  }

  private buildComposerEntitiesContext(
    composerEntities?: Array<{ id: string; name: string; type: string; status?: string }>
  ): string {
    if (!composerEntities?.length) return '';
    const lines = composerEntities.map((e) => {
      const tag =
        e.type === 'character' ? 'person'
          : e.type === 'location' ? 'place'
            : e.type === 'organization' ? 'group'
              : e.type === 'skill' ? 'skill'
                : e.type === 'event' ? 'event'
                  : e.type;
      const tier = e.status === 'suggestion' ? 'suggestion' : 'confirmed book entity';
      return `- ${e.name} (${tag}, ${tier}, id: ${e.id})`;
    });
    return `\n\n**COMPOSER ENTITIES**: The user referenced these entities while typing. Load context by stable id before responding:\n${lines.join('\n')}\nConfirmed entities are in their Lore Books. Suggestions are detected but not yet added — treat names as known references, do not re-extract as new entities.`;
  }

  private buildThreadEntitiesContext(
    threadEntities?: Array<{ id: string; name: string; type: string }>,
    focusedEntityId?: string
  ): string {
    if (!threadEntities?.length) return '';
    const lines = threadEntities.map((e) => {
      const tag =
        e.type === 'character' ? 'person'
          : e.type === 'location' ? 'place'
            : 'organization';
      const focus = focusedEntityId === e.id ? ' ← current focus' : '';
      return `- ${e.name} (${tag})${focus}`;
    });
    return `\n\n**THREAD CONFIRMED ENTITIES**: This conversation has established context with:\n${lines.join('\n')}\nBuild on what is already known about these entities from prior thread messages and their records. Do not treat them as newly discovered unless the user introduces genuinely new information.`;
  }

  /**
   * Same-turn topic-shift signal: people tagged in the current message that
   * weren't already part of this thread's roster before this message. Every
   * other drift/episode-boundary signal in this codebase only computes
   * asynchronously in background ingestion, strictly after the response has
   * already streamed — this is the one thing that's synchronously available
   * in time to shape the reply to the message that triggered it.
   */
  private buildTopicShiftContext(
    composerEntities?: Array<{ id: string; name: string; type: string; status?: string }>,
    threadEntities?: Array<{ id: string; name: string; type: string }>
  ): string {
    if (!composerEntities?.length || !threadEntities?.length) return '';
    const threadIds = new Set(threadEntities.map((e) => e.id));
    const newPeople = composerEntities.filter((e) => e.type === 'character' && !threadIds.has(e.id));
    if (newPeople.length === 0) return '';
    const lines = newPeople.map((e) => `- ${e.name}`);
    return `\n\n**POSSIBLE NEW THREAD**: This message introduces people not yet part of this thread's established cast:\n${lines.join('\n')}\nIf this reads as a separate story from what's already established here (not just a new character joining the same scene), briefly acknowledge you're tracking it as its own thread before responding. Otherwise don't call attention to it — use your judgment.`;
  }

  private buildChatFocusContext(chatFocus?: ChatFocusPayload): string {
    if (!chatFocus) return '';
    const stats = chatFocus.sessionStats;
    const deepening =
      stats && stats.messagesSent > 0
        ? ` Session so far: ${stats.messagesSent} focused message(s), connection deepening +${stats.connectionDelta}.`
        : '';
    const relationshipLine = chatFocus.relationshipName
      ? ` They are especially focused on their connection with **${chatFocus.relationshipName}**.`
      : '';
    const scopeLine = chatFocus.knowledgeScope ? ` Scope: ${chatFocus.knowledgeScope}.` : '';
    const documentNote =
      chatFocus.sourceSurface === 'documents' || chatFocus.entityType === 'document'
        ? ' DOCUMENT EVIDENCE MODE: Answer from the explicitly attached files first, cite the file when useful, and distinguish what the documents state from any suggested lore. If the user asks to grow lore, extract only supported claims and keep review-required additions reviewable rather than silently treating them as confirmed canon.'
        : '';
    const photoNote =
      chatFocus.sourceSurface === 'photos'
        ? ' PHOTO CONTEXT MODE: Answer from the focused photo journal record and its recorded description, date, location, tags, people, and related memories. Do not claim to see details that are not present in the recorded photo context; distinguish recorded facts from interpretation.'
        : '';
    const loveNote =
      isDatingRomanceChatFocus(chatFocus)
        ? ' Prioritize feelings, attachment, patterns, and relationship dynamics over general lore. Treat emotionally charged sharing as deepening this bond. This person is in Dating & Romance — keep that romantic-interest frame even if the thread started from Character Book.'
        : '';
    const organizationNote =
      chatFocus.sourceSurface === 'organizations' || chatFocus.entityType === 'organization'
        ? ' Prioritize accurate roster and affiliation for this group: help name people, create/update Character Book entries from what the user shares, link membership when they affirm affiliation, and respect corrections that someone is NOT in the group. Do not invent members or affiliations. Prefer short clarifying questions over guessing. Durable facts should follow Living Memory write rules (review before canon for high-risk claims).'
        : '';
    const eventNote =
      chatFocus.sourceSurface === 'events' || chatFocus.entityType === 'event'
        ? ` EVENT ENRICHMENT MODE: **${chatFocus.entityName}** (id: ${chatFocus.entityId}) is the canonical target event. Exclude it from duplicate event/entity creation, but never exclude it as the ingestion target. Extract participants, organizations/groups, locations, timing, activities, relationships, memories, timeline updates, themes, a concise narrative summary, confidence, and evidence references from user-authored notes and attachments only. Merge supported knowledge into this existing event and refresh connected knowledge bases. If the evidence explicitly establishes another participant without naming them, preserve an unresolved participant rather than omitting the person or inventing a name. Clearly label uncertainty and preserve provenance/review rules.`
        : '';
    const perceptionNote =
      chatFocus.sourceSurface === 'perceptions' || chatFocus.entityType === 'perception'
        ? ' PERCEPTION REFLECTION MODE: Treat the focused record as the user’s belief, interpretation, or secondhand claim at a point in time—not as objective truth about another person. Preserve its source, confidence, status, impact, evolution, and uncertainty. Do not create a character or canonical fact from the perception itself. Help the user clarify, resolve, retract, or add supported evolution while keeping provenance explicit.'
        : '';
    const timelineNote =
      chatFocus.sourceSurface === 'timeline'
        ? ' The user opened chat from a stitched Omni Timeline chapter. Treat the focus name and knowledge scope as the chapter’s working knowledge base: help them explore scenes, ask clarifying questions, and connect people/places/projects/skills that belong to this arc. Prefer evidence from their memories over invention. Call out gaps that would unlock a vignette or LoreBook compile, and propose durable connections when the user affirms them (Living Memory review before canon for high-risk claims).'
        : '';
    return `\n\n**USER NAVIGATION FOCUS**
The user opened chat from **${chatFocus.sourceLabel}** (${chatFocus.sourceSurface}), actively focusing on **${chatFocus.entityName}**.${relationshipLine}${scopeLine}${deepening}${loveNote}${organizationNote}${eventNote}${perceptionNote}${timelineNote}${documentNote}${photoNote}
When updating relationship analytics or emotional signals from this thread, weight this focus context heavily. Honor that focus only while the user's words are about this person or they have not named someone else. If they name a different person, treat that person as the subject instead of inventing a connection to ${chatFocus.entityName}.`;
  }

  private buildCaptureGroundingContext(message: string): string {
    if (
      !/\bdo not invent\b/i.test(message) &&
      !/\bhelp me capture\b/i.test(message) &&
      !/\bwho\s+(?:is|was|are|were)\s+(he|she|they|him|her|them)\b/i.test(message)
    ) {
      return '';
    }
    return `

**GROUNDED CAPTURE**: Restate only facts the user has shared in this thread or on the focused person's record. Do not infer job-search status, mentorship, team culture, current employment, or feelings they did not state. A nickname or title is not evidence of influence or an ongoing role. If the record is thin, say what is known and ask one specific question.
`;
  }

  /**
   * After durable upload: summarize attached photos with thread cast/context,
   * enrich chat_messages.content, link album rows into characters/locations,
   * then run interpretation + memory ingestion on the text projection.
   * Off the streaming critical path.
   */
  private async enrichAndIngestVisionMessage(params: {
    userId: string;
    sessionId: string;
    messageId: string;
    caption: string;
    images: Array<
      ChatImageAttachment & { photoId?: string; journalEntryId?: string; storagePath?: string; url?: string }
    >;
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
    entityContext?: { type: string; id: string };
    previewCorrections?: import('./corrections/correctionTypes').CorrectedPreviewSpan[];
    loreContext?: ChatPhotoLoreContext;
  }): Promise<void> {
    const {
      userId,
      sessionId,
      messageId,
      caption,
      images,
      conversationHistory,
      entityContext,
      previewCorrections,
      loreContext,
    } = params;

    const priorMentionedNames = [
      ...(loreContext?.threadEntities ?? []).map((e) => e.name),
      loreContext?.chatFocus?.entityName,
    ].filter((n): n is string => Boolean(n?.trim()));

    try {
      const vision = await summarizeChatImages(images, {
        userId,
        caption,
        loreContext: {
          cast: (loreContext?.threadEntities ?? []).map((e) => ({ name: e.name, type: e.type })),
          focus: loreContext?.chatFocus
            ? {
                name: loreContext.chatFocus.entityName,
                type: loreContext.chatFocus.entityType,
              }
            : undefined,
          recentTurns: (loreContext?.recentTurns ?? conversationHistory).slice(-4),
        },
      });
      const loreBlock = buildConversationLoreContextBlock({
        ...loreContext,
        recentTurns: loreContext?.recentTurns ?? conversationHistory.slice(-4),
      });
      const ingestText = buildIngestTextFromVision(caption, vision, loreBlock);

      const { data: existing } = await supabaseAdmin
        .from('chat_messages')
        .select('metadata')
        .eq('id', messageId)
        .eq('user_id', userId)
        .maybeSingle();

      const prevMeta = (existing?.metadata as Record<string, unknown> | null) ?? {};
      const attachmentRefs =
        Array.isArray(prevMeta.attachments) && (prevMeta.attachments as unknown[]).length
          ? (prevMeta.attachments as Array<{ photoId?: string; journalEntryId?: string; url?: string; storagePath?: string }>)
          : images.map((img) => ({
              photoId: img.photoId,
              journalEntryId: img.journalEntryId,
              url: img.url,
              storagePath: img.storagePath,
            }));

      await supabaseAdmin
        .from('chat_messages')
        .update({
          content: ingestText,
          metadata: {
            ...prevMeta,
            vision_pending: false,
            vision_summary: vision?.summary ?? null,
            vision_details: vision
              ? {
                  perImage: vision.perImage,
                  people: vision.people,
                  places: vision.places,
                  objects: vision.objects,
                  textInImage: vision.textInImage,
                  mediaKinds: vision.mediaKinds,
                  platforms: vision.platforms,
                  transcripts: vision.transcripts,
                }
              : null,
            vision_enriched_at: new Date().toISOString(),
            lore_context: {
              cast: (loreContext?.threadEntities ?? []).map((e) => ({
                id: e.id,
                name: e.name,
                type: e.type,
              })),
              focus: loreContext?.chatFocus ?? null,
            },
          },
        })
        .eq('id', messageId)
        .eq('user_id', userId);

      // Place album photos into cast / locations / session lore graph.
      void linkChatPhotosToLore({
        userId,
        sessionId,
        chatMessageId: messageId,
        ingestText,
        vision,
        attachments: attachmentRefs,
        loreContext,
      }).catch((err) => {
        logger.warn({ err, messageId }, 'Chat photo lore linking failed');
      });

      // Interpretation on enriched text (entities, lore agents) — with cast priors
      void runLoreInterpretationPipeline(
        {
          userId,
          messageId,
          text: ingestText,
          threadId: sessionId,
          previewCorrections,
        },
        { priorMentionedNames },
      )
        .then((interpretation) => {
          if (config.enableLoreAgents) {
            void runLoreAgents({
              userId,
              threadId: sessionId,
              messageId,
              userMessage: ingestText,
              pipelineResult: interpretation,
            }).catch((agentErr) => {
              logger.warn({ err: agentErr, messageId }, 'Lore agents failed after vision enrich');
            });
          }
        })
        .catch((err) => {
          logger.warn({ err, messageId }, 'Interpretation after vision enrich failed');
        });

      // Always durable-ingest the vision-enriched text (including focused character chats).
      void ingestionQueue
        .enqueueDurable(
          { userId, chatMessageId: messageId, sessionId, conversationHistory, force: true },
          'NORMAL',
        )
        .catch((err) => {
          logger.warn({ err, messageId }, 'Vision durable ingest enqueue failed');
        });

      if (entityContext?.type === 'CHARACTER') {
        void this.ingestMessageWithContext(
          userId,
          ingestText,
          conversationHistory,
          entityContext as {
            type: 'CHARACTER';
            id: string;
          },
        ).catch((err) => {
          logger.warn({ err, messageId, entityContext }, 'Character-context ingest after vision failed');
        });
      }

      logger.info(
        {
          userId,
          messageId,
          imageCount: images.length,
          hasVisionSummary: Boolean(vision?.summary),
          ingestTextLen: ingestText.length,
          castSize: loreContext?.threadEntities?.length ?? 0,
          priorMentionedNames,
        },
        'Chat vision message enriched for memory ingestion',
      );
    } catch (err) {
      logger.warn({ err, userId, messageId }, 'Vision enrich/ingest failed — falling back to caption-only ingest');
      // Fallback: still ingest caption so memory is not lost
      void ingestionQueue
        .enqueueDurable(
          { userId, chatMessageId: messageId, sessionId, conversationHistory, force: true },
          'NORMAL',
        )
        .catch((enqErr) => {
          logger.warn({ err: enqErr, messageId }, 'Vision fallback durable ingest failed');
        });
    }
  }

  /** Persist user message before routing, retrieval, or generation (Chat Trust Recovery). */
  private async persistUserMessageEarly(
    userId: string,
    sessionId: string,
    message: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    entityContext?: { type: string; id: string },
    previewCorrections?: import('./corrections/correctionTypes').CorrectedPreviewSpan[],
    images?: ChatImageAttachment[],
    clientIdempotencyKey?: string,
    loreContext?: ChatPhotoLoreContext,
    documentIds?: string[],
  ): Promise<{
    messageId: string;
    ingestionJobId?: string;
    /** True when durable job WAL write failed — must not report QUEUED. */
    ingestionRecoveryRequired?: boolean;
    ingestionStatus?: string;
    reused?: boolean;
    interpretationPromise?: Promise<import('./pipeline/loreInterpretationPipeline').LoreInterpretationResult | undefined>;
  } | undefined> {
    // Critical-path latency: this method runs BEFORE the assistant response is
    // set up (durable save + interpretation pipeline + enqueue). The interpretation
    // step is the prime candidate to push fully async — this timer quantifies it.
    const timer = new StageTimer('chat.persist_early', { userId, sessionId });
    incMetric('messages_received');

    const { isPureReadOnlyKnowledgeQuery } = await import('./chat/readOnlyQueryPolicy');
    const readOnlyKnowledgeQuery =
      !entityContext && !(images?.length) && isPureReadOnlyKnowledgeQuery(message);

    // Idempotent acceptance: same client key → reuse existing user message + job.
    if (clientIdempotencyKey) {
      try {
        const { data: existing } = await supabaseAdmin
          .from('chat_messages')
          .select('id, session_id')
          .eq('user_id', userId)
          .eq('client_idempotency_key', clientIdempotencyKey)
          .eq('role', 'user')
          .maybeSingle();
        if (existing?.id) {
          incMetric('duplicate_sends_prevented');
          let ingestionJobId: string | undefined;
          let ingestionRecoveryRequired = false;
          let ingestionStatus: string | undefined;
          if (!entityContext && !readOnlyKnowledgeQuery) {
            const enq = await ingestionQueue.enqueueDurable(
              {
                userId,
                chatMessageId: existing.id,
                sessionId: existing.session_id ?? sessionId,
                conversationHistory,
              },
              'NORMAL',
            );
            ingestionJobId = enq.jobId || undefined;
            if (enq.status === 'RECOVERY_REQUIRED' || enq.status === 'DROPPED') {
              ingestionRecoveryRequired = true;
              ingestionStatus = 'RECOVERY_REQUIRED';
              incMetric('ingestion_jobs_recovery_required');
            } else {
              ingestionStatus = enq.status === 'DUPLICATE' ? 'QUEUED' : enq.status;
            }
          }
          timer.flush({ path: 'idempotent_reuse' });
          return {
            messageId: existing.id,
            ingestionJobId,
            ingestionRecoveryRequired,
            ingestionStatus,
            reused: true,
          };
        }
      } catch (err) {
        logger.debug({ err, clientIdempotencyKey }, 'Idempotency lookup failed — continuing with insert');
      }
    }

    // Durable upload into photos bucket (parallel); keep dataUrl for same-turn vision.
    type ImageWithStorage = ChatImageAttachment & {
      storagePath?: string;
      url?: string;
      photoId?: string;
      journalEntryId?: string;
    };
    let storedImages: ImageWithStorage[] | undefined = images;
    if (images?.length) {
      try {
        const stored = await storeChatImageAttachments(userId, sessionId, images);
        storedImages = images.map((orig, i) => {
          const hit = stored[i];
          return {
            ...orig,
            url: hit?.url ?? orig.url,
            dataUrl: orig.dataUrl,
            mimeType: hit?.mimeType ?? orig.mimeType,
            detail: hit?.detail ?? orig.detail,
            storagePath: hit?.storagePath,
            photoId: hit?.photoId,
            journalEntryId: hit?.journalEntryId,
          };
        });
      } catch (err) {
        logger.warn({ err, userId, sessionId }, 'Chat attachment storage failed — continuing with data URLs only');
        storedImages = images;
      }
      timer.mark('store_attachments');
    }

    const attachmentMeta = attachmentMetaFromImages(storedImages);
    const hasImages = (attachmentMeta?.length ?? 0) > 0 || (images?.length ?? 0) > 0;

    if (isTrivialMessage(message) && !hasImages) {
      const insertRow: Record<string, unknown> = {
        user_id: userId,
        session_id: sessionId,
        role: 'user',
        content: message,
        metadata: { trivial: true },
      };
      if (clientIdempotencyKey) insertRow.client_idempotency_key = clientIdempotencyKey;
      const { data: savedMessage, error: saveError } = await supabaseAdmin
        .from('chat_messages')
        .insert(insertRow)
        .select('id')
        .single();
      timer.mark('save_trivial');
      if (saveError || !savedMessage?.id) {
        // Unique violation on idempotency key → race; re-fetch.
        if (clientIdempotencyKey && /duplicate|unique/i.test(saveError?.message ?? '')) {
          const { data: raced } = await supabaseAdmin
            .from('chat_messages')
            .select('id')
            .eq('user_id', userId)
            .eq('client_idempotency_key', clientIdempotencyKey)
            .maybeSingle();
          if (raced?.id) {
            incMetric('duplicate_sends_prevented');
            return { messageId: raced.id, reused: true };
          }
        }
        logger.warn({ error: saveError, userId, sessionId }, 'Failed to persist trivial user message');
        return undefined;
      }
      await bumpThreadActivity(userId, sessionId);
      incMetric('messages_persisted');
      timer.flush({ path: 'trivial' });
      return savedMessage.id ? { messageId: savedMessage.id } : undefined;
    }

    const metadata: Record<string, unknown> = {};
    if (readOnlyKnowledgeQuery) {
      metadata.read_only_query = true;
      metadata.ingestion_suppressed_reason = 'explicit_knowledge_query';
    }
    if (previewCorrections?.length) metadata.preview_corrections = previewCorrections;
    if (loreContext?.chatFocus || loreContext?.threadEntities?.length) {
      metadata.lore_context = {
        cast: (loreContext.threadEntities ?? []).map((entity) => ({
          id: entity.id,
          name: entity.name,
          type: entity.type,
        })),
        focus: loreContext.chatFocus ?? null,
      };
    }
    if (attachmentMeta?.length) {
      metadata.attachments = attachmentMeta;
      metadata.vision_pending = true;
    }
    if (documentIds?.length) {
      metadata.document_ids = [...new Set(documentIds)].slice(0, 10);
    }

    const insertRow: Record<string, unknown> = {
      user_id: userId,
      session_id: sessionId,
      role: 'user',
      content: message,
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    };
    if (clientIdempotencyKey) insertRow.client_idempotency_key = clientIdempotencyKey;

    const { data: savedMessage, error: saveError } = await supabaseAdmin
      .from('chat_messages')
      .insert(insertRow)
      .select('id')
      .single();

    if (saveError || !savedMessage?.id) {
      if (clientIdempotencyKey && /duplicate|unique/i.test(saveError?.message ?? '')) {
        const { data: raced } = await supabaseAdmin
          .from('chat_messages')
          .select('id')
          .eq('user_id', userId)
          .eq('client_idempotency_key', clientIdempotencyKey)
          .maybeSingle();
        if (raced?.id) {
          incMetric('duplicate_sends_prevented');
          let ingestionJobId: string | undefined;
          if (!entityContext && !readOnlyKnowledgeQuery) {
            const enq = await ingestionQueue.enqueueDurable(
              { userId, chatMessageId: raced.id, sessionId, conversationHistory },
              'NORMAL',
            );
            ingestionJobId = enq.jobId || undefined;
          }
          return { messageId: raced.id, ingestionJobId, reused: true };
        }
      }
      if (saveError) {
        const classified = classifyPostgresError(saveError);
        if (classified.kind === 'read_only' || classified.kind === 'disk_full') {
          throw new StorageBlockedError(classified);
        }
      }
      logger.error({ error: saveError, userId, sessionId }, 'Failed to persist user message before routing');
      throw new Error(
        saveError ? classifyPostgresError(saveError).userMessage : 'Failed to save your message. Please try again.'
      );
    }
    timer.mark('save');
    const messageId = savedMessage.id;
    incMetric('messages_persisted');

    await bumpThreadActivity(userId, sessionId);
    timer.mark('session_touch');

    if (readOnlyKnowledgeQuery) {
      timer.flush({ path: 'read_only_knowledge_query' });
      return { messageId, ingestionStatus: 'NOT_SCHEDULED' };
    }

    // Image turns: defer ingestion until vision summary enriches content
    // with cast / location / conversation lore context.
    if (hasImages && images?.length) {
      void this.enrichAndIngestVisionMessage({
        userId,
        sessionId,
        messageId,
        caption: message,
        images: (storedImages ?? images) as Array<
          ChatImageAttachment & { photoId?: string; journalEntryId?: string; storagePath?: string; url?: string }
        >,
        conversationHistory,
        entityContext,
        previewCorrections,
        loreContext: {
          ...loreContext,
          recentTurns: loreContext?.recentTurns ?? conversationHistory.slice(-4),
        },
      }).catch((err) => {
        logger.warn({ err, messageId }, 'enrichAndIngestVisionMessage crashed');
      });
      timer.flush({ path: 'vision_deferred' });
      // No same-turn interpretation promise (runs after enrich)
      return { messageId };
    }

    // Durable enqueue BEFORE optional assistant generation can fail. Awaited so
    // the API can report truth-backed ingestion status under OpenAI 429/quota.
    // Never claim QUEUED if the WAL write failed.
    //
    // Always scheduled, regardless of entityContext: a focus chip being open
    // (character/location/relationship chat) must not silently disable real
    // ingestion — conversation ingestion, entity-mention extraction, and
    // event-candidate extraction all still need to run. Canonicalization
    // policy (auto-writing into characters/entity_facts without review) is a
    // separate, later gate inside the job itself — this only fixes whether a
    // job gets scheduled at all.
    let ingestionJobId: string | undefined;
    let ingestionRecoveryRequired = false;
    let ingestionStatus: string | undefined;
    {
      try {
        const { maybeInjectFault } = await import('./chat/durabilityFaultInjection');
        await maybeInjectFault('before_durable_job_enqueue', { userId });
        const enq = await ingestionQueue.enqueueDurable(
          { userId, chatMessageId: messageId, sessionId, conversationHistory },
          'NORMAL',
        );
        ingestionJobId = enq.jobId || undefined;
        if (enq.status === 'RECOVERY_REQUIRED' || enq.status === 'DROPPED') {
          ingestionRecoveryRequired = true;
          ingestionStatus = 'RECOVERY_REQUIRED';
          incMetric('ingestion_jobs_recovery_required');
        } else {
          ingestionStatus = enq.status === 'DUPLICATE' ? 'QUEUED' : enq.status;
        }
        await maybeInjectFault('after_job_enqueue', { userId, jobId: ingestionJobId });
      } catch (enqErr) {
        // Message is durable; job is NOT. Mark recovery — do not claim queued.
        logger.error({ err: enqErr, messageId }, 'enqueueDurable threw — RECOVERY_REQUIRED');
        ingestionRecoveryRequired = true;
        ingestionStatus = 'RECOVERY_REQUIRED';
        incMetric('ingestion_jobs_recovery_required');
        try {
          const { ingestionJobStore } = await import('./ingestion/ingestionJobStore');
          await ingestionJobStore.markMessageRecoveryRequired(
            userId,
            messageId,
            enqErr instanceof Error ? enqErr.message : 'enqueue_threw',
          );
        } catch {
          /* best effort */
        }
      }
    }

    // Interpretation pipeline + lore agents moved OFF the chat critical path.
    // They start concurrently here and run in the background; the response path
    // no longer awaits them (the prime first-token latency win — they were the
    // dominant `chat.persist_early` stage). The pipeline still runs on every
    // message, so extraction/persona semantics are unchanged — only the *timing*
    // moves. The persona-evidence path may opt to await this promise (bounded)
    // when it genuinely needs same-turn pipeline meaning.
    const interpretationPromise = runLoreInterpretationPipeline({
      userId,
      messageId,
      text: message,
      threadId: sessionId,
      previewCorrections,
    })
      .then((interpretation) => {
        if (config.enableLoreAgents) {
          void runLoreAgents({
            userId,
            threadId: sessionId,
            messageId,
            userMessage: message,
            pipelineResult: interpretation,
          }).catch((agentErr) => {
            logger.warn({ err: agentErr, messageId }, 'Lore agents failed — continuing chat');
          });
        }
        return interpretation;
      })
      .catch((pipeErr) => {
        logger.warn({ err: pipeErr, messageId }, 'Lore interpretation pipeline failed — continuing chat');
        return undefined;
      });

    timer.mark('enqueue_dispatch');
    timer.flush({
      path: 'full',
      enqueuedIngestion: !ingestionRecoveryRequired,
      ingestionJobId,
      ingestionRecoveryRequired,
    });

    return {
      messageId,
      ingestionJobId,
      ingestionRecoveryRequired,
      ingestionStatus,
      interpretationPromise,
    };
  }

  /**
   * Resolve the (background) interpretation promise for the persona-evidence
   * block, bounded by a timeout so a slow pipeline can never stall a chat. By the
   * time the evidence block is built (after RAG + scoring) the promise has had a
   * long head start and is usually already resolved — so this rarely waits.
   * Non-persona chats never call this, so they never await interpretation at all.
   */
  private async resolveInterpretationForEvidence(
    promise: Promise<import('./pipeline/loreInterpretationPipeline').LoreInterpretationResult | undefined> | undefined,
    timeoutMs = 1200
  ): Promise<import('./pipeline/loreInterpretationPipeline').LoreInterpretationResult | undefined> {
    if (!promise) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async chatStream(
    userId: string,
    message: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [],
    entityContext?: { type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP' | 'ROMANTIC_RELATIONSHIP'; id: string },
    currentContext?: CurrentContext,
    soulProfileContext?: SoulProfileContext,
    threadId?: string,
    threadEntities?: Array<{ id: string; name: string; type: 'character' | 'location' | 'organization' }>,
    composerEntities?: Array<{ id: string; name: string; type: string }>,
    chatFocus?: ChatFocusPayload,
    previewCorrections?: import('./corrections/correctionTypes').CorrectedPreviewSpan[],
    images?: ChatImageAttachment[],
    clientIdempotencyKey?: string,
    resumeDocumentId?: string,
    documentIds?: string[],
  ): Promise<StreamingChatResponse> {
    // Caption text for persistence/ingestion; placeholder when image-only.
    message = resolveUserMessageText(message, images);
    const decoratorPlan = resolveDecoratorPlan(message);
    setTurnComplexityClass(decoratorPlan.complexity.class);

    // Use the UI thread as the session so messages, recall scoping, and
    // ingestion all stay attached to the thread the user is actually in.
    const sessionId = threadId
      ? await _ensureChatSession(userId, threadId)
      : await this.getOrCreateChatSession(userId);

    // Server-side roster: the thread's cast survives device switches (client
    // threadEntities only reflect messages hydrated on THIS device) and honors
    // user exclusions ("that's a different Juan" stays out of the scene).
    if (sessionId) {
      try {
        const { threadRosterService } = await import('./conversationCentered/threadRosterService');
        const { cast, excludedIds } = await threadRosterService.getChatRosterContext(userId, sessionId);
        const seen = new Set<string>();
        const merged: NonNullable<typeof threadEntities> = [];
        for (const e of [...(threadEntities ?? []), ...cast] as NonNullable<typeof threadEntities>) {
          if (excludedIds.has(e.id) || seen.has(e.id)) continue;
          if (e.type !== 'character' && e.type !== 'location' && e.type !== 'organization') continue;
          seen.add(e.id);
          merged.push(e);
        }
        threadEntities = merged;
      } catch (err) {
        logger.debug({ err, sessionId }, 'Thread roster context unavailable, using client threadEntities');
      }
    }

    const subjectRetarget = resolveChatSubjectRetarget({
      message,
      chatFocus,
      threadEntities,
      conversationHistory,
    });
    if (subjectRetarget.dropStaleFocus) {
      entityContext = subjectRetarget.entityContext;
      composerEntities = subjectRetarget.entityContext
        ? (composerEntities ?? []).filter((entity) => entity.id === subjectRetarget.entityContext?.id)
        : [];
      if (subjectRetarget.chatFocusPatch) {
        chatFocus = {
          ...(chatFocus ?? {
            entityId: subjectRetarget.chatFocusPatch.entityId,
            entityName: subjectRetarget.chatFocusPatch.entityName,
            entityType: subjectRetarget.chatFocusPatch.entityType,
            sourceSurface: 'characters',
            sourceLabel: 'Character Book',
          }),
          entityId: subjectRetarget.chatFocusPatch.entityId,
          entityName: subjectRetarget.chatFocusPatch.entityName,
          entityType: subjectRetarget.chatFocusPatch.entityType,
        };
      } else if (subjectRetarget.subjectName) {
        chatFocus = {
          entityId: '',
          entityName: subjectRetarget.subjectName,
          entityType: 'character',
          sourceSurface: 'characters',
          sourceLabel: 'Character Book',
        };
      } else {
        chatFocus = undefined;
      }
    } else if (subjectRetarget.entityContext && !entityContext) {
      entityContext = subjectRetarget.entityContext;
    }

    // Derive entity context from modal/book focus when not explicitly set —
    // but only when the focus is actually relevant to THIS message. A stale
    // focus chip (left open from an earlier, unrelated conversation) must not
    // contaminate a closed-scope query (e.g. "who's new in this story?") with
    // an entityContext the message never asked about. A named capture/who-is
    // about someone else also drops the leftover pin (see subjectRetarget).
    const { closedScope: chatFocusClosedScope } = isClosedScopeQuery(message);
    const focusRelevant =
      !chatFocus || !chatFocusClosedScope || isFocusEntityRelevant(message, chatFocus.entityName ?? '');

    if (chatFocus?.entityType === 'character' && chatFocus.entityId) {
      try {
        chatFocus = await enrichChatFocusWithDatingBook(userId, chatFocus);
      } catch (err) {
        logger.debug({ err, userId, entityId: chatFocus?.entityId }, 'Dating-book chat focus enrich failed');
      }
    }

    if (chatFocus?.sourceSurface === 'documents' || chatFocus?.sourceSurface === 'photos') {
      // Document and photo focus are evidence context, not ontology entities.
      // Do not turn a synthetic focus chip into an ENTITY relationship.
      entityContext = undefined;
    } else if (!entityContext && chatFocus?.relationshipId && focusRelevant) {
      entityContext = { type: 'ROMANTIC_RELATIONSHIP', id: chatFocus.relationshipId };
    } else if (!entityContext && chatFocus && focusRelevant) {
      if (chatFocus.entityType === 'character' && chatFocus.entityId) {
        entityContext = { type: 'CHARACTER', id: chatFocus.entityId };
      } else if (chatFocus.entityType === 'location' && chatFocus.entityId) {
        entityContext = { type: 'LOCATION', id: chatFocus.entityId };
      } else if (chatFocus.entityType !== 'event' && chatFocus.entityId) {
        entityContext = { type: 'ENTITY', id: chatFocus.entityId };
      }
    }
    if (!subjectRetarget.dropStaleFocus) {
      entityContext = resolveEntityContextFromComposer(entityContext, composerEntities) ?? entityContext;
    }

    const focusedCharacter = resolveFocusedCharacter(entityContext, chatFocus, composerEntities);

    let entryId: string | undefined;
    let ingestionJobId: string | undefined;
    let ingestionStatusFromPersist: string | undefined;
    let ingestionRecoveryRequired = false;
    let messageReused = false;
    let interpretationPromise: Promise<import('./pipeline/loreInterpretationPipeline').LoreInterpretationResult | undefined> | undefined;
    try {
      const earlyPersist = await this.persistUserMessageEarly(
        userId,
        sessionId,
        message,
        conversationHistory,
        entityContext,
        previewCorrections,
        images,
        clientIdempotencyKey,
        {
          threadEntities: threadEntities?.map((e) => ({ id: e.id, name: e.name, type: e.type })),
          chatFocus: chatFocus
            ? {
                entityId: chatFocus.entityId,
                entityName: chatFocus.entityName,
                entityType: chatFocus.entityType,
              }
            : undefined,
          recentTurns: conversationHistory.slice(-4),
        },
        documentIds,
      );
      entryId = earlyPersist?.messageId;
      ingestionJobId = earlyPersist?.ingestionJobId;
      ingestionStatusFromPersist = earlyPersist?.ingestionStatus;
      ingestionRecoveryRequired = earlyPersist?.ingestionRecoveryRequired === true;
      messageReused = earlyPersist?.reused === true;
      interpretationPromise = earlyPersist?.interpretationPromise;
    } catch (persistErr) {
      logger.error({ err: persistErr, userId, sessionId }, 'User message early persist failed');
      throw persistErr;
    }

    const durabilityFor = (
      assistantStatus: 'completed' | 'failed' | 'pending',
      assistantErrorCategory?: ReturnType<typeof classifyIngestionError>['category'],
    ): ChatDurabilityPayload => {
      let ingestionStatus: string;
      if (ingestionRecoveryRequired || ingestionStatusFromPersist === 'RECOVERY_REQUIRED') {
        ingestionStatus = 'RECOVERY_REQUIRED';
      } else if (ingestionStatusFromPersist) {
        ingestionStatus = ingestionStatusFromPersist;
      } else if (ingestionJobId) {
        ingestionStatus = 'QUEUED';
      } else if (entryId && !entityContext) {
        // Do not invent QUEUED without a durable job id or explicit status
        ingestionStatus = 'NOT_SCHEDULED';
      } else {
        ingestionStatus = 'NOT_SCHEDULED';
      }
      const payload = buildDurabilityPayload({
        userMessageId: entryId,
        sessionId,
        idempotencyKey: clientIdempotencyKey,
        reused: messageReused,
        assistantStatus,
        assistantErrorCategory,
        ingestionJobId: ingestionRecoveryRequired ? undefined : ingestionJobId,
        ingestionStatus,
        retryable: ingestionRecoveryRequired ? true : undefined,
      });
      if (ingestionRecoveryRequired) {
        payload.ingestion.recoveryRequired = true;
      }
      return payload;
    };

    /**
     * After early persist, any uncaught throw must become ChatDurabilityError so the
     * client never reports "couldn't save" when chat_messages already has the row.
     * Autobiographical slang/profanity must never look like a failed save.
     */
    const afterPersist = async <T>(work: () => Promise<T>): Promise<T> => {
      try {
        return await work();
      } catch (err) {
        if (isChatDurabilityError(err)) throw err;
        if (err instanceof StorageBlockedError) throw err;
        if (!entryId) throw err;
        const classified = classifyIngestionError(err);
        incMetric('assistant_generation_failure');
        logger.error(
          {
            err,
            userId,
            sessionId,
            entryId,
            messagePreview: message.slice(0, 120),
          },
          'Post-persist chatStream failure — wrapping as ChatDurabilityError',
        );
        throw new ChatDurabilityError({
          message: err instanceof Error ? err.message : String(err),
          category: classified.category,
          code: classified.code,
          stage: 'response_generation',
          durability: durabilityFor('failed', classified.category),
          cause: err,
          httpStatus: isOpenAiBudgetExceededError(err) ? 403 : undefined,
        });
      }
    };

    return afterPersist(async () => {
    /** Attach durability to mode/early-return streams so clients never lose message ids. */
    const modeExtras = (): Partial<StreamingChatResponse['metadata']> => ({
      messageId: entryId,
      entryId,
      sessionId,
      durability: durabilityFor('pending'),
    });

    if (focusedCharacter && entryId) {
      void applyCharacterChatKnowledgeUpdate(userId, focusedCharacter.characterId, message, {
        sessionId,
        messageId: entryId,
        characterName: focusedCharacter.characterName,
      }).catch((err) =>
        logger.warn({ err, characterId: focusedCharacter.characterId }, 'Character chat knowledge update failed'),
      );
    }

    // Image turns defer character-context ingest until vision enrichment (enriched text).
    if (entityContext?.type === 'CHARACTER' && !(images?.length)) {
      void this.ingestMessageWithContext(userId, message, conversationHistory, entityContext).catch((err) =>
        logger.warn({ err, userId, entityContext }, 'Failed to ingest message with character context'),
      );
    }

    // Phase 4.5: follow-up after recall (expand / correct)
    try {
      const { data: lastAssistant } = await supabaseAdmin
        .from('chat_messages')
        .select('content, metadata')
        .eq('user_id', userId)
        .eq('session_id', sessionId)
        .eq('role', 'assistant')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const recallSources = lastAssistant?.metadata?.recall_sources;
      if (recallSources && Array.isArray(recallSources) && recallSources.length > 0) {
        const { handleFollowupAfterRecall } = await import('./narrativeRecall/narrativeRecallCorrection');
        const followUp = await handleFollowupAfterRecall({
          userId,
          userMessage: message,
          lastAssistantMessage: { content: lastAssistant.content ?? '', metadata: lastAssistant.metadata as { recall_sources?: Array<{ entry_id: string }> } },
        });
        if (followUp) {
          return {
            content: followUp.content,
            metadata: { ...followUp.metadata, response_mode: followUp.response_mode },
            stream: (async function* () {
              yield { choices: [{ delta: { content: followUp.content } }] };
            })(),
          };
        }
      }
    } catch (err) {
      logger.debug({ err, userId }, 'Phase 4.5 follow-up check failed, continuing');
    }

    // Return-to-thread orientation — computed BEFORE mode routing so that
    // mode-handled responses (e.g. the experience-ingestion ack) are also
    // continuity-aware, not just the full conversational path.
    const returnToThreadContext = currentContext?.threadId
      ? await this.buildReturnToThreadContext(userId, currentContext.threadId)
      : '';
    const workingMemoryPrimary = process.env.WORKING_MEMORY_PRIMARY !== 'false';

    // =====================================================
    // RESPONSE SCOPE GATE — retrieve broadly, answer narrowly
    // =====================================================
    // One plan governs every answer path below: which memory domains may
    // inform this answer, whether the user asked a chat question or for
    // diagnostics, and whether this message corrects a previous answer.
    const responseScope = await import('./responseScope');

    // Retry continuity: "try again" replays the previous failed turn's mode
    // and scope instead of being reclassified from scratch as a generic
    // message. `effectiveMessage` is what scope planning and mode routing
    // see; `message` (the literal "try again") is still what gets persisted
    // as the user's actual turn — retry only substitutes what's FED to the
    // handler, never the record of what the user typed.
    let retryState: import('./chat/assistantPersistMetadata').ResolvedTurnState | null = null;
    if (responseScope.isRetryRequest(message)) {
      const { loadLastResolvedTurnState } = await import('./responseScope/retryContinuity');
      retryState = await loadLastResolvedTurnState(userId, sessionId);
    }
    let effectiveMessage = retryState?.originalMessageText ?? message;
    const retryOriginalMessageText = retryState?.originalMessageText;

    // Active context: what this thread is currently about. Context-free
    // follow-ups ("what about Joss?", "you forgot Wren") inherit it so scope
    // and entity anchoring survive across turns, not just for corrections.
    // A retry supplies its own ActiveConversationContext directly from the
    // stored state instead of deriving it from history.
    const activeContext = retryState
      ? {
          intent: (retryState.scopeIntent ?? 'general') as import('./responseScope/responseScopeTypes').ScopeIntent,
          entities: retryState.entities ?? [],
          userTurnsSinceAnchor: 0,
        }
      : responseScope.deriveActiveContext(conversationHistory);

    // Discourse Reasoner (Blueprint 21 Phase 2): resolves "that"/"it"/"she"/
    // "our first breakthrough" to a specific referent BEFORE scope planning —
    // an entity referent rewrites effectiveMessage; an exchange/topic referent
    // (the blueprint's own "that conversation" example) is threaded as data
    // into retrieval instead, since substituting a multi-word topic phrase in
    // place of a bare pronoun is grammatically unsafe. Non-fatal.
    let discourseResolution: import('./conversationReasoning').DiscourseResolution = { kind: 'unresolved' };
    try {
      const conversationReasoning = await import('./conversationReasoning');
      discourseResolution = conversationReasoning.resolveDiscourseReferents({
        message: effectiveMessage,
        history: conversationHistory,
        activeContext,
      });
      if (
        discourseResolution.kind === 'entity' &&
        discourseResolution.confidence >= conversationReasoning.DISCOURSE_ENTITY_REWRITE_MIN_CONFIDENCE
      ) {
        effectiveMessage = conversationReasoning.applyEntityReferentRewrite(effectiveMessage, discourseResolution);
      }
      if (entryId) {
        cognitiveObservatory.recordStage({
          userId,
          sourceId: entryId,
          trace: {
            stage: 'DISCOURSE_RESOLUTION',
            status: discourseResolution.kind !== 'unresolved' ? 'PASS' : 'SKIPPED',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            counts: { inputs: 1, outputs: discourseResolution.kind !== 'unresolved' ? 1 : 0 },
            decisions: [`kind:${discourseResolution.kind}`],
            downstreamEffects:
              discourseResolution.kind === 'entity'
                ? ['EFFECTIVE_MESSAGE_REWRITTEN']
                : discourseResolution.kind === 'exchange'
                  ? ['RETRIEVAL_QUERY_AUGMENTED']
                  : [],
          },
        });
      }
    } catch (e) {
      logger.debug({ e, userId }, 'DiscourseReasoner: resolution failed, continuing unresolved');
    }

    const scopePlan = responseScope.planResponseScope(effectiveMessage, { activeContext });
    if (subjectRetarget.subjectName) {
      const key = subjectRetarget.subjectName.toLowerCase();
      if (!scopePlan.primaryEntities.some((entity) => entity.name.toLowerCase() === key)) {
        scopePlan.primaryEntities.unshift({
          name: subjectRetarget.subjectName,
          ...(subjectRetarget.entityContext?.id ? { id: subjectRetarget.entityContext.id } : {}),
        });
      }
    }

    // Conversation Goal Tracker (Blueprint 21 Phase 1): persists WHY the user
    // is talking to LoreBook, stable across incidental topic/entity changes —
    // a different axis from activeContext above (topic/entity, stateless).
    // Non-fatal: a tracker failure must never break the response.
    let conversationGoal: import('./conversationReasoning').ConversationGoalState | null = null;
    try {
      const conversationReasoning = await import('./conversationReasoning');
      const priorGoal = await conversationReasoning.loadConversationGoal(sessionId);
      const resolved = conversationReasoning.resolveConversationGoal({
        message: effectiveMessage,
        current: priorGoal,
        isCorrection: scopePlan.isCorrection,
        isRetry: Boolean(retryState),
      });
      conversationGoal = resolved.next;
      if (resolved.changed) {
        await conversationReasoning.persistConversationGoal(sessionId, resolved.next);
      }
      if (entryId) {
        cognitiveObservatory.recordStage({
          userId,
          sourceId: entryId,
          trace: {
            stage: 'GOAL_TRACKING',
            status: 'PASS',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            counts: { inputs: 1, outputs: 1 },
            decisions: [`goal:${resolved.next.goal}`, `changed:${resolved.changed}`, resolved.reason],
            downstreamEffects: ['RESPONSE_PLANNING_INPUT_READY'],
          },
        });
      }
    } catch (e) {
      logger.debug({ e, userId, sessionId }, 'ConversationGoalTracker: resolution failed, continuing without a tracked goal');
    }

    // Conversation Milestones (Blueprint 21 Phase 2): detect-and-persist only
    // — moments where the user marks the conversation-with-the-app itself as
    // meaningful ("you finally remembered"). Never touches effectiveMessage
    // or response content. Non-fatal.
    try {
      const conversationReasoning = await import('./conversationReasoning');
      const detected = conversationReasoning.detectConversationMilestone(effectiveMessage);
      if (detected && detected.score >= conversationReasoning.MILESTONE_MIN_COMPOSITE) {
        await conversationReasoning.appendConversationMilestone(sessionId, {
          id: randomUUID(),
          detectedAt: new Date().toISOString(),
          turnIndex: conversationHistory.length,
          milestoneType: detected.type,
          messageExcerpt: effectiveMessage.slice(0, 120),
          triggerPhrase: detected.triggerPhrase,
          score: detected.score,
        });
      }
      if (entryId) {
        cognitiveObservatory.recordStage({
          userId,
          sourceId: entryId,
          trace: {
            stage: 'MILESTONE_DETECTION',
            status: detected ? 'PASS' : 'SKIPPED',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            counts: { inputs: 1, outputs: detected ? 1 : 0 },
            decisions: detected ? [`type:${detected.type}`, `score:${detected.score.toFixed(2)}`] : ['no_milestone_pattern'],
            downstreamEffects: detected ? ['MILESTONE_LOG_APPENDED'] : [],
          },
        });
      }
    } catch (e) {
      logger.debug({ e, userId, sessionId }, 'MilestoneDetector: detection failed, continuing');
    }

    const scopeGuard = (content: string): string => {
      const guarded = responseScope.enforceChatScope(content, scopePlan);
      if (guarded.violations.length > 0) {
        responseScope.recordScopeAudit({
          at: new Date().toISOString(),
          userId,
          message: message.slice(0, 200),
          plan: {
            intent: scopePlan.intent,
            responseMode: scopePlan.responseMode,
            scopeSource: scopePlan.scopeSource,
            allowedDomains: scopePlan.allowedDomains,
            blockedDomains: scopePlan.blockedDomains,
          },
          acceptedCount: 0,
          rejectedCount: 0,
          overflowViolations: guarded.violations,
        });
      }
      return guarded.content;
    };

    // =====================================================
    // SPRINT AK — Conversation intelligence (before AH gates)
    // =====================================================
    if (!workingMemoryPrimary) try {
      const { routeConversationIntelligence } = await import('./chat/conversationIntelligenceRouter');
      const { formatModeResponse } = await import('./modeRouter/responseFormatter');

      const akResult = await routeConversationIntelligence(userId, message, {
        conversationHistory: conversationHistory.map((m) => ({ role: m.role, content: m.content })),
        threadId: threadId ?? currentContext?.threadId,
      });

      if (akResult.handled) {
        return formatModeResponse(
          {
            content: akResult.content,
            response_mode: akResult.response_mode,
            confidence: akResult.confidence,
            metadata: { conversation_intelligence: true, ...akResult.metadata },
          },
          'FOUNDATION_RECALL',
          modeExtras(),
        );
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Sprint AK conversation intelligence failed, continuing');
    }

    // =====================================================
    // NARRATIVE COGNITION — reasoning questions, not retrieval
    // =====================================================
    // "Who matters most to me?", "what era am I in?", "what changed?" need
    // reasoning over the narrative graph. Without this gate they fall through
    // to generic chat and get an empathy deflection instead of an answer.
    //
    // This was previously also gated on `!workingMemoryPrimary`, which
    // defaults true and is unset in production — the gate has never actually
    // run there. These are reasoning questions, not a retrieval-path choice;
    // `isChatFacingMode` is the guard that actually matters (it already
    // excludes debug/audit/inspector requests below).
    if (responseScope.isChatFacingMode(scopePlan.responseMode)) try {
      const { detectCognitionQuestion, answerNarrativeCognition } = await import('./narrative/narrativeReasoner');
      const cognitionKind = detectCognitionQuestion(message);
      if (cognitionKind) {
        const cognition = await answerNarrativeCognition(userId, cognitionKind, message);
        if (cognition) {
          const { formatModeResponse } = await import('./modeRouter/responseFormatter');
          const cognitionSources = cognition.sources ?? [];
          const cognitionResponseMode = cognition.grounded === false
            ? 'COGNITION_INSUFFICIENT_EVIDENCE'
            : cognitionSources.length > 0
              ? 'FOCUSED_RECALL'
              : 'COGNITIVE_SYNTHESIS';
          return formatModeResponse(
            {
              content: cognition.content,
              response_mode: cognitionResponseMode,
              confidence: cognition.confidence,
              metadata: {
                narrative_cognition: cognitionKind,
                cognition_reasoning: cognition.reasoning,
                sources: cognitionSources,
                ragStats: {
                  sourceCount: cognitionSources.length,
                  cacheHit: false,
                  retrievalMs: 0,
                  contextItems: cognitionSources.length,
                },
              },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
      }
      // Relationship questions ("who am I interested in?", "am I over X?")
      // are reasoned over evidence, dimensions, and decay — not retrieved.
      const { detectRelationshipQuestion, answerRelationshipCognition } = await import('./relationships/relationshipReasoner');
      const relationshipKind = detectRelationshipQuestion(message);
      if (relationshipKind) {
        const relationship = await answerRelationshipCognition(userId, relationshipKind, message);
        if (relationship) {
          const { formatModeResponse } = await import('./modeRouter/responseFormatter');
          return formatModeResponse(
            {
              content: relationship.content,
              response_mode: 'FOCUSED_RECALL',
              confidence: relationship.confidence,
              metadata: {
                relationship_cognition: relationshipKind,
                cognition_reasoning: relationship.reasoning,
              },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Narrative cognition gate failed, continuing');
    }

    // =====================================================
    // SPRINT AH — Trust & Recall gates (before mode router)
    // =====================================================
    let selfModelBlockStream: string | null = null;
    try {
      const { detectTestingMode } = await import('./chat/testingModeDetector');
      const { getMemoryFormationStatus } = await import('./chat/memoryFormationStatusService');
      const { detectRecallFailure } = await import('./chat/testingModeDetector');
      const { buildDiagnosticRecall } = await import('./chat/failureAwareHandler');
      const { formatModeResponse } = await import('./modeRouter/responseFormatter');
      const { matchesThreadRecallQuery, buildThreadRecall } = await import('./chat/threadRecallService');

      const testingMode = detectTestingMode(message);
      if (testingMode === 'memory_formation') {
        const status = await getMemoryFormationStatus(userId, message, {
          threadId: threadId ?? currentContext?.threadId,
        });
        return formatModeResponse(
          {
            content: status.content,
            response_mode: 'DIAGNOSTIC',
            confidence: 0.95,
            metadata: { testing_mode: testingMode, entity_name: status.entityName },
          },
          'FOUNDATION_RECALL',
          modeExtras(),
        );
      }

      const { resolveMetaProductContext } = await import('./chat/lorebookSelfModelService');
      const metaContext = await resolveMetaProductContext(message, userId);
      if (metaContext.shortCircuit) {
        return formatModeResponse(
          {
            content: metaContext.shortCircuit.content,
            response_mode: 'DIAGNOSTIC',
            confidence: 0.95,
            metadata: {
              meta_product: true,
              concepts: metaContext.shortCircuit.concepts,
            },
          },
          'SYSTEM_COGNITION',
          modeExtras(),
        );
      }
      selfModelBlockStream = metaContext.promptBlock;

      if (detectRecallFailure(message)) {
        // "You forgot X" is a correction, not a request for system internals.
        // The full diagnostic dump only renders when the user explicitly asks
        // for retrieval internals; corrections update the answer instead.
        if (
          scopePlan.isCorrection &&
          scopePlan.intent === 'work' &&
          scopePlan.correctionNames.length > 0 &&
          /\b(?:team|roster|coworkers?|manager|boss|supervisor|team ?lead|works? with me)\b/i.test(message)
        ) {
          const work = await import('./work');
          let workContext = await work.resolveWorkContext(userId);
          workContext = work.applyRosterCorrection(workContext, scopePlan.correctionNames);
          void work.persistRosterCorrection(userId, workContext.team?.id, scopePlan.correctionNames);
          return formatModeResponse(
            {
              content: responseScope.composeWorkAnswer(workContext, scopePlan),
              response_mode: 'FOCUSED_RECALL',
              confidence: 0.9,
              metadata: {
                scope_intent: 'work',
                corrections_applied: workContext.correctionsApplied,
                roster_warnings: workContext.warnings,
              },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
        if (scopePlan.responseMode === 'debug_inspector') {
          const diagnostic = await buildDiagnosticRecall(userId, message, {
            conversationHistory: conversationHistory.map((m) => ({ role: m.role, content: m.content })),
            threadId: threadId ?? currentContext?.threadId,
          });
          return formatModeResponse(
            {
              content: diagnostic,
              response_mode: 'DIAGNOSTIC',
              confidence: 0.9,
              metadata: { recall_failure_recovery: true },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
        // Non-work corrections fall through to normal chat so the model can
        // acknowledge the correction conversationally with scoped context.
      }

      if (matchesThreadRecallQuery(message) && conversationHistory.length > 0) {
        const thread = await buildThreadRecall(userId, message, {
          conversationHistory: conversationHistory.map((m) => ({ role: m.role, content: m.content })),
          threadId: threadId ?? currentContext?.threadId,
        });
        if (thread.hasContent) {
          return formatModeResponse(
            {
              content: scopeGuard(thread.content),
              response_mode: 'THREAD_RECALL',
              confidence: thread.confidence,
              metadata: { recall_intent: 'thread', thread_first: true },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
      } else if (conversationHistory.length > 0) {
        // Conversational Memory tier gate (Blueprint 21 Phase 2): the regex
        // gate above only catches recall-*phrased* questions ("what did I
        // just tell you"). This covers the wider, more common case — an
        // ordinary follow-up with no recall wording at all ("wait, how old
        // is she?"). Deliberately evaluated only after the regex gate
        // declines, so that gate keeps first-claim priority. Non-fatal.
        try {
          const { evaluateConversationTierGate } = await import('./conversationReasoning');
          const tier = evaluateConversationTierGate({ message: effectiveMessage, activeContext, conversationHistory });
          if (tier.shortCircuit) {
            const thread = await buildThreadRecall(userId, message, {
              conversationHistory: conversationHistory.map((m) => ({ role: m.role, content: m.content })),
              threadId: threadId ?? currentContext?.threadId,
            });
            if (thread.hasContent) {
              if (entryId) {
                cognitiveObservatory.recordStage({
                  userId,
                  sourceId: entryId,
                  trace: {
                    stage: 'MEMORY_TIER_GATE',
                    status: 'PASS',
                    startedAt: new Date().toISOString(),
                    durationMs: 0,
                    counts: { inputs: 1, outputs: 1 },
                    decisions: [`overlap:${tier.overlap.toFixed(2)}`, tier.reason],
                    downstreamEffects: ['RETRIEVAL_SKIPPED'],
                  },
                });
              }
              return formatModeResponse(
                {
                  content: scopeGuard(thread.content),
                  response_mode: 'THREAD_RECALL',
                  confidence: tier.confidence,
                  metadata: { recall_intent: 'thread', thread_first: true, tier_gate: true },
                },
                'FOUNDATION_RECALL',
                modeExtras(),
              );
            }
          }
        } catch (e) {
          logger.debug({ e, userId }, 'MemoryTierGate: evaluation failed, continuing');
        }
      }

      if (!workingMemoryPrimary && (testingMode === 'recall_check' || testingMode === 'system_state' || testingMode === 'general_diagnostic')) {
        const { executeExplicitRecall } = await import('./chat/explicitRecallService');
        const recall = await executeExplicitRecall(
          userId,
          message,
          conversationHistory.map((m) => ({ role: m.role, content: m.content })),
          { threadId: threadId ?? currentContext?.threadId }
        );
        if (recall.response_mode !== 'SILENCE') {
          return formatModeResponse(
            {
              // Diagnostic language ("what do you know") may legitimately reach
              // here, but chat-facing questions still get scope-pruned output.
              content: responseScope.isChatFacingMode(scopePlan.responseMode)
                ? scopeGuard(recall.content)
                : recall.content,
              response_mode: 'DIAGNOSTIC',
              confidence: recall.confidence,
              metadata: { testing_mode: testingMode, ...recall.metadata },
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Sprint AH recall gates failed, continuing');
    }

    // =====================================================
    // MODE ROUTER (FIRST GATE)
    // =====================================================
    // Captured here so it can be included in the SSE metadata for the cognition panel.
    let modeDecision: { mode: string; confidence: number; reasoning: string } | undefined;

    try {
      const { modeRouterService } = await import('./modeRouter/modeRouterService');
      const { modeHandlers } = await import('./modeRouter/modeHandlers');
      const { formatModeResponse } = await import('./modeRouter/responseFormatter');

      // A retry inherits its mode directly from the failed turn — never
      // reclassified from scratch — so the same mechanism replays a failed
      // CURRENT_STORY_CAST turn and a failed SUBJECT_TIMELINE turn identically.
      const routing = retryState
        ? { mode: retryState.mode as import('./modeRouter/modeRouterService').ChatMode, confidence: 1, reasoning: 'retry continuity' }
        : await modeRouterService.routeMessage(userId, message, conversationHistory);
      modeDecision = { mode: routing.mode, confidence: routing.confidence, reasoning: routing.reasoning ?? '' };

      // Route to appropriate handler if mode is known
      if (
        !resumeDocumentId &&
        !(documentIds?.length) &&
        routing.mode !== 'UNKNOWN' &&
        !(workingMemoryPrimary && (
          routing.mode === 'MEMORY_RECALL' ||
          (routing.mode === 'FOUNDATION_RECALL' && !WORK_RE.test(effectiveMessage) && !EDUCATION_RE.test(effectiveMessage))
        ))
      ) {
        const messageId = entryId;

        // Handle mode — continuityContext keeps mode-handled replies oriented
        // when the user returns to a thread after a gap.
        const handlerResponse = await modeHandlers.handleMode(
          routing.mode,
          userId,
          effectiveMessage,
          {
            messageId,
            conversationHistory,
            continuityContext: returnToThreadContext || undefined,
            threadId: threadId ?? currentContext?.threadId,
            focusCharacterId: chatFocus?.entityType === 'character' ? chatFocus.entityId : undefined,
            focusCharacterName: chatFocus?.entityType === 'character' ? chatFocus.entityName : undefined,
            focusOrganizationName: chatFocus?.entityType === 'organization' ? chatFocus.entityName : undefined,
          }
        );

        // A handler that hit an internal error (response_mode ending in
        // _FAILED — e.g. BOOK_QUERY_FAILED) has nothing useful to say; drop
        // through to the normal conversational pipeline instead of handing
        // the user a dead-end "the query system could not complete" reply.
        // A handler that ran fine and legitimately found zero matches (e.g.
        // FAMILY_QUERY with no matching relatives) is NOT a failure — that's
        // still returned as-is below.
        if (!handlerResponse.response_mode?.endsWith('_FAILED')) {
          // Assistant persistence handled by chat.ts persistAssistant.
          // Chat-facing questions never render dump-shaped handler output.
          if (
            responseScope.isChatFacingMode(scopePlan.responseMode) &&
            typeof handlerResponse.content === 'string'
          ) {
            handlerResponse.content = scopeGuard(handlerResponse.content);
          }
          // Persist enough of this turn's resolved shape that a later "try
          // again" can replay it via retryContinuity.loadLastResolvedTurnState
          // instead of being reclassified from scratch as a generic message.
          const resolvedTurnState = {
            mode: routing.mode,
            scopeIntent: scopePlan.intent,
            scopeSource: scopePlan.scopeSource,
            entities: scopePlan.primaryEntities,
            threadId: sessionId,
            responseMode: handlerResponse.response_mode,
            originalMessageText: (retryOriginalMessageText ?? message).slice(0, 500),
          };
          return formatModeResponse(handlerResponse, routing.mode, { ...modeExtras(), resolvedTurnState });
        }
        logger.warn(
          { userId, mode: routing.mode, responseMode: handlerResponse.response_mode },
          'Mode handler reported failure, falling back to normal chat',
        );
      }
    } catch (error) {
      logger.warn({ error, userId, message }, 'Mode routing failed, falling back to normal chat');
      // Fall through to existing chat flow
    }

    // ---- FOCUSED WORK RECALL: team/role questions answer from WorkContext ----
    // "Who's on my team?" gets the roster with role nuances — never the
    // character book, family graph, or memory-layer status.
    if (
      !resumeDocumentId &&
      !(documentIds?.length) &&
      scopePlan.intent === 'work' &&
      scopePlan.responseMode === 'focused_recall' &&
      !scopePlan.isCorrection
    ) try {
      const work = await import('./work');
      const { formatModeResponse } = await import('./modeRouter/responseFormatter');
      let workContext = await work.resolveWorkContext(userId);
      if (scopePlan.isCorrection && scopePlan.correctionNames.length > 0) {
        workContext = work.applyRosterCorrection(workContext, scopePlan.correctionNames);
        void work.persistRosterCorrection(userId, workContext.team?.id, scopePlan.correctionNames);
      }
      const hasWorkData =
        workContext.currentRole ||
        workContext.organization ||
        workContext.managers.length + workContext.leads.length + workContext.coworkers.length > 0;
      if (hasWorkData) {
        return formatModeResponse(
          {
            content: responseScope.composeWorkAnswer(workContext, scopePlan),
            response_mode: 'FOCUSED_RECALL',
            confidence: 0.85,
            metadata: {
              scope_intent: 'work',
              corrections_applied: workContext.correctionsApplied,
              roster_warnings: workContext.warnings,
            },
          },
          'FOUNDATION_RECALL',
          modeExtras(),
        );
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Focused work recall failed, continuing');
    }

    // ---- RECALL GATE: Foundation lore before journal vector search ----
    // Explicit identity questions already have a deterministic, longitudinal
    // biography projection. Keep that fast path available when Working Memory
    // is primary; otherwise a simple "What do you remember about me?" fans out
    // across every memory domain before it can answer.
    if (!resumeDocumentId && !(documentIds?.length) && (!workingMemoryPrimary || BIOGRAPHY_RE.test(effectiveMessage))) try {
      const { matchesFoundationRecallQuery } = await import('./chat/recallIntentPatterns');
      if (matchesFoundationRecallQuery(effectiveMessage)) {
        const { executeExplicitRecall } = await import('./chat/explicitRecallService');
        const { formatModeResponse } = await import('./modeRouter/responseFormatter');
        const foundation = await executeExplicitRecall(
          userId,
          effectiveMessage,
          conversationHistory.map((m) => ({ role: m.role, content: m.content })),
          { threadId: threadId ?? currentContext?.threadId }
        );
        if (foundation.response_mode !== 'SILENCE') {
          return formatModeResponse(
            {
              content: scopeGuard(foundation.content),
              response_mode: foundation.response_mode,
              confidence: foundation.confidence,
              metadata: foundation.metadata,
            },
            'FOUNDATION_RECALL',
            modeExtras(),
          );
        }
      }

      const { isRecallQuery, shouldForceArchivist } = await import('./memoryRecall/recallDetector');
      if (isRecallQuery(message)) {
        const { memoryRecallEngine } = await import('./memoryRecall/memoryRecallEngine');
        const { formatRecallChatResponse } = await import('./memoryRecall/recallChatFormatter');
        
        const forcedPersona = shouldForceArchivist(message) ? 'ARCHIVIST' : undefined;
        const recallResult = await memoryRecallEngine.executeRecall({
          raw_text: message,
          user_id: userId,
          persona: forcedPersona || 'DEFAULT',
        });

        // Handle silence
        if (recallResult.silence) {
          const silenceContent = recallResult.silence.message;
          return {
            content: silenceContent,
            metadata: {
              response_mode: 'SILENCE',
              disclaimer: recallResult.silence.reason,
            } as any,
            stream: (async function* () {
              yield { choices: [{ delta: { content: silenceContent } }] };
            })(),
          };
        }

        // Format recall response
        const recallResponse = formatRecallChatResponse(recallResult, forcedPersona);

        // Return recall response as immediate stream (single chunk)
        return {
          content: recallResponse.content,
          metadata: {
            ...recallResponse,
            response_mode: recallResponse.response_mode,
            recall_sources: recallResponse.recall_sources,
            recall_meta: recallResponse.recall_meta,
            confidence_label: recallResponse.confidence_label,
            disclaimer: recallResponse.disclaimer,
          },
          stream: (async function* () {
            yield { choices: [{ delta: { content: recallResponse.content } }] };
          })(),
        };
      }
    } catch (error) {
      logger.warn({ error, userId, message }, 'Failed to check recall query, falling back to normal chat');
      // Fall through to normal chat flow
    }

    // Build RAG packet with error handling
    let ragPacket;
    const ragStart = Date.now();
    const ragCacheHit = ragPacketCacheService.getCachedPacket(userId, effectiveMessage) !== null;
    try {
      ragPacket = await this.buildRAGPacket(
        userId,
        effectiveMessage,
        currentContext,
        scopePlan,
        entryId,
        chatFocus,
        conversationGoal,
        retryState ? { originalMessageText: retryState.originalMessageText } : null,
        discourseResolution,
        resumeDocumentId,
        documentIds,
      );
    } catch (error) {
      logger.error({ error }, 'Failed to build RAG packet, using minimal context');
      ragPacket = {
        orchestratorSummary: { timeline: { events: [], arcs: [] }, characters: [] },
        hqiResults: [],
        sources: [],
        extractedDates: [],
        relatedEntries: [],
        fabricNeighbors: [],
        allCharacters: [],
        allLocations: [],
        allChapters: [],
        timelineHierarchy: { eras: [], sagas: [], arcs: [] },
        allPeoplePlaces: []
      };
    }

    const { orchestratorSummary, hqiResults, sources, extractedDates } = ragPacket;

    // Retrieval Auditor / Response Planner observatory trace (Blueprint 21
    // Phase 1) — both actually ran inside buildRAGPacket/ragBuilderService;
    // this just surfaces their results. Non-fatal, never blocks the reply.
    if (entryId) {
      try {
        const auditTrace = (ragPacket as { retrievalTrace?: { auditedByGoalTracker?: unknown[]; retrievalAuditDiscarded?: number } }).retrievalTrace;
        const discarded = auditTrace?.retrievalAuditDiscarded ?? 0;
        const auditedCount = auditTrace?.auditedByGoalTracker?.length ?? 0;
        cognitiveObservatory.recordStage({
          userId,
          sourceId: entryId,
          trace: {
            stage: 'RETRIEVAL_AUDIT',
            status: auditedCount > 0 && discarded / auditedCount > 0.5 ? 'WARN' : 'PASS',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            counts: { inputs: auditedCount, outputs: auditedCount - discarded, discarded },
            decisions: [`audited:${auditedCount}`, `discarded:${discarded}`],
            downstreamEffects: ['RESPONSE_PLANNING_INPUT_READY'],
          },
        });
        const compositionPlan = (ragPacket as { compositionPlan?: CompositionPlan | null }).compositionPlan ?? null;
        cognitiveObservatory.recordStage({
          userId,
          sourceId: entryId,
          trace: {
            stage: 'RESPONSE_PLANNING',
            status: compositionPlan ? 'PASS' : 'SKIPPED',
            startedAt: new Date().toISOString(),
            durationMs: 0,
            counts: {
              inputs: sources.length,
              outputs: compositionPlan?.selectedEvidenceIds.length ?? 0,
              discarded: compositionPlan?.discardedEvidenceIds.length ?? discarded,
            },
            decisions: compositionPlan
              ? [
                  `profile:${compositionPlan.profile}`,
                  `strategy:${compositionPlan.narrativeStrategy}`,
                  `ordering:${compositionPlan.ordering.join('>')}`,
                ]
              : ['no_plan_built'],
            downstreamEffects: ['SYSTEM_PROMPT_COMPOSITION'],
            details: compositionPlan
              ? {
                  version: compositionPlan.version,
                  primaryGoal: compositionPlan.primaryGoal,
                  supportingGoal: compositionPlan.supportingGoal,
                  evidencePriority: compositionPlan.evidencePriority,
                  compressionBudget: compositionPlan.compressionBudget,
                  reflectionBudget: compositionPlan.reflectionBudget,
                  followUpStrategy: compositionPlan.followUpStrategy,
                  selectedEvidenceIds: compositionPlan.selectedEvidenceIds,
                  discardedEvidenceIds: compositionPlan.discardedEvidenceIds,
                }
              : undefined,
          },
        });
      } catch (e) {
        logger.debug({ e, userId }, 'Reasoning-core observatory trace failed');
      }
    }

    // Essence + identity-core profiles are independent userId-only loads — fetch
    // them concurrently instead of back to back. Each degrades gracefully.
    let essenceProfile: any = null;
    let identityCoreProfile: any = null;
    const [essenceRes, identityRes] = await Promise.allSettled([
      essenceProfileService.getProfile(userId),
      (async () => {
        const { IdentityStorage } = await import('./identityCore/identityStorage');
        const profiles = await new IdentityStorage().getProfiles(userId);
        return profiles[0] || null;
      })(),
    ]);
    if (essenceRes.status === 'fulfilled') essenceProfile = essenceRes.value;
    else logger.debug({ error: essenceRes.reason }, 'Failed to load essence profile, continuing without');
    if (identityRes.status === 'fulfilled') identityCoreProfile = identityRes.value;
    else logger.debug({ error: identityRes.reason }, 'Failed to load identity core profile, continuing without');

    // Build refinement context: use client-provided soulProfileContext when present
    const refinementContext = soulProfileContext
      ? {
          activePanel: 'SoulProfile' as const,
          lastReferencedInsightId: soulProfileContext.lastReferencedInsightId,
          lastSurfacedInsights: soulProfileContext.lastSurfacedInsights,
        }
      : {
          activePanel: 'SoulProfile' as const,
          lastSurfacedInsights: essenceProfile ? this.getRecentInsights(essenceProfile) : undefined,
        };

    let refinementClarificationRequest: string | undefined;
    if (this.mightBeRefinement(message)) {
      try {
        const result = await essenceRefinementEngine.handleChatMessage(
          userId,
          message,
          refinementContext,
          conversationHistory
        );
        refinementClarificationRequest = result.clarificationRequest;
        if (result.silentProfileUpdate) {
          logger.debug({ userId, action: result.refinementAction?.intent }, 'Essence profile refined via chat');
        }
      } catch (err) {
        logger.debug({ err, userId }, 'Essence refinement check failed, continuing');
      }
    } else {
      essenceRefinementEngine
        .handleChatMessage(userId, message, refinementContext, conversationHistory)
        .then((result) => {
          if (result.clarificationRequest) {
            logger.debug({ userId, clarification: result.clarificationRequest }, 'Refinement clarification needed');
          } else if (result.silentProfileUpdate) {
            logger.debug({ userId, action: result.refinementAction?.intent }, 'Essence profile refined via chat');
          }
        })
        .catch((err) => {
          logger.debug({ err, userId }, 'Essence refinement check failed, continuing');
        });
    }

    // Detect groups in conversation (fire-and-forget). Routes through the
    // candidate service, which detects, dedups, and upserts review candidates.
    import('./groupCandidateService').then(({ groupCandidateService }) => {
      const conversationTexts = conversationHistory.map(m => m.content);
      void groupCandidateService
        .processChatMessage(userId, message, undefined, conversationTexts)
        .catch(err => logger.debug({ err, userId }, 'Group detection failed'));
    }).catch(err => {
      logger.debug({ err }, 'Failed to import group candidate service');
    });

    // Continuity, connections, and strategic guidance are mutually independent
    // (none consumes another's output, all inputs are already resolved), so run
    // them concurrently instead of three sequential round-trips. Each still
    // degrades gracefully on its own failure.
    let continuityWarnings: string[] = [];
    let connections: string[] = [];
    let strategicGuidance: string | null = null;
    const [continuityRes, connectionsRes, guidanceRes] = await Promise.allSettled([
      this.checkContinuity(userId, message, extractedDates, orchestratorSummary),
      this.findConnections(userId, message, orchestratorSummary, hqiResults, sources),
      this.getStrategicGuidance(userId, message),
    ]);
    if (continuityRes.status === 'fulfilled') continuityWarnings = continuityRes.value;
    else logger.warn({ error: continuityRes.reason }, 'Failed to check continuity, continuing without warnings');
    if (connectionsRes.status === 'fulfilled') connections = connectionsRes.value;
    else logger.warn({ error: connectionsRes.reason }, 'Failed to find connections, continuing without');
    if (guidanceRes.status === 'fulfilled') strategicGuidance = guidanceRes.value;
    else logger.debug({ error: guidanceRes.reason }, 'Failed to get strategic guidance, continuing without');

    // =====================================================
    // TANGENT & TRANSITION DETECTION (Grok-style flow tracking)
    // =====================================================
    let transitionAnalysis: TransitionAnalysis | null = null;
    let currentEmotionalState: EmotionalState | null = null;
    const runTransitions = decoratorPlan.shouldRun('transition_analysis');
    const runEmotion = decoratorPlan.shouldRun('emotional_state');
    if (!runTransitions.run && !runEmotion.run) {
      recordSkippedOperation('transition_analysis');
      recordSkippedOperation('emotional_state');
    } else {
    try {
      // Get previous emotional state from session context (if available)
      // For now, we'll detect it from conversation history
      const previousMessages = conversationHistory.slice(-5).map(m => ({
        role: m.role,
        content: m.content,
        timestamp: new Date(), // Approximate
      }));

      // Build conversation context
      const conversationContext = {
        messages: previousMessages,
        previousEmotionalState: undefined, // Could be stored in session
        previousIntent: undefined, // Could be stored in session
        previousTopic: undefined, // Could be extracted from previous messages
      };

      if (runTransitions.run) {
        transitionAnalysis = await tangentTransitionDetector.detectTransitions(
          message,
          conversationContext
        );
      } else {
        recordSkippedOperation('transition_analysis');
      }

      if (runEmotion.run) {
        currentEmotionalState = await tangentTransitionDetector.extractEmotionalState(message);
      } else {
        recordSkippedOperation('emotional_state');
      }

      if (transitionAnalysis?.shouldAcknowledge) {
        logger.debug(
          {
            userId,
            transitionType: transitionAnalysis.transitionType,
            topicShift: transitionAnalysis.topicShift.detected,
            emotionalTransition: transitionAnalysis.emotionalTransition.detected,
          },
          'Transition detected in conversation'
        );
      }
    } catch (error) {
      logger.debug({ error }, 'Transition detection failed, continuing without');
    }
    }

    // =====================================================
    // PERSONA DETECTION (Archivist mode + manual @mention override)
    // =====================================================
    const isArchivistQuery = this.detectArchivistIntent(message);

    // Allow users to pin a persona by prefixing with @name, e.g. "@therapist how am I doing?"
    // Strip the prefix so the underlying message is clean before passing to the LLM.
    const PERSONA_MENTION_RE = /^@(therapist|strategist|gossip_buddy|archivist|soul_capturer|biography_writer)\s*/i;
    const mentionMatch = message.match(PERSONA_MENTION_RE);
    const requestedPersona = mentionMatch ? mentionMatch[1].toLowerCase() : null;
    const cleanMessage = requestedPersona ? message.replace(PERSONA_MENTION_RE, '').trim() : message;

    let activePersona = isArchivistQuery || requestedPersona === 'archivist' ? 'archivist' : 'therapist';

    // =====================================================
    // INLINE ENTITY AMBIGUITY DETECTION (IADE)
    // =====================================================
    let disambiguationPrompt: any = null;
    try {
      // Detect intent (for skipping venting/support requests)
      const detectedIntent = intentDetectionService.detectUserIntent(message);
      
      // Extract entity mentions
      const mentions = entityAmbiguityService.extractEntityMentions(message);
      
      if (mentions.length > 0) {
        // Build context from recent messages
        const recentMessages = conversationHistory.slice(-5).map(m => m.content);
        const context = {
          recent_entities: [], // TODO: Extract from recent messages
          recent_messages: recentMessages,
          session_id: '', // TODO: Get from session if available
        };

        // Detect ambiguities
        const ambiguities = await entityAmbiguityService.detectEntityAmbiguity(
          userId,
          mentions,
          context
        );

        // If we found an ambiguity and should prompt, build the prompt
        if (ambiguities.length > 0) {
          const firstAmbiguity = ambiguities[0];

          // Only prompt when the user actually typed this name — never on substring
          // false positives or names the assistant introduced from RAG.
          if (
            messageReferencesMention(message, firstAmbiguity.mention_text) &&
            entityAmbiguityService.shouldPromptDisambiguation(
              firstAmbiguity,
              detectedIntent === 'VENTING' ? 'VENTING' : 'QUESTION'
            )
          ) {
            disambiguationPrompt = entityAmbiguityService.buildDisambiguationPrompt(firstAmbiguity);
          }
        }
      }
    } catch (error) {
      // Fail silently - never interrupt chat flow
      logger.debug({ error, userId }, 'Entity ambiguity detection failed, continuing without');
    }

    const { entityAnalytics, entityConfidence, analyticsGate } = await loadEntityAnalyticsForContext(
      userId,
      entityContext ? { type: entityContext.type, id: entityContext.id } : undefined
    );

    // RL: Select optimal persona blend
    let personaBlend;
    let rlContext;
    try {
      // Use the cleaned message (@ prefix stripped) so RL context features are accurate
      personaBlend = await this.personaRL.selectPersonaBlend(
        userId,
        cleanMessage,
        conversationHistory
      );
      // If user explicitly requested a persona, override RL selection entirely
      if (requestedPersona) {
        personaBlend = { primary: requestedPersona, secondary: [], weights: { [requestedPersona]: 1.0 } };
      }
      // Archivist intent overrides everything; otherwise surface the actual selected persona
      if (!isArchivistQuery) {
        activePersona = personaBlend.primary;
      }
      // Build context for saving (needed for reward updates)
      rlContext = await this.personaRL.buildContext(userId, cleanMessage, conversationHistory);
    } catch (error) {
      logger.warn({ error }, 'RL: Failed to select persona, using default');
      personaBlend = requestedPersona
        ? { primary: requestedPersona, secondary: [], weights: { [requestedPersona]: 1.0 } }
        : { primary: 'therapist', secondary: [], weights: { therapist: 1.0 } };
      if (!isArchivistQuery) activePersona = personaBlend.primary;
      rlContext = { type: 'chat_persona', features: {} };
    }

    try {
      const { applyPersonaRetrievalContract } = await import('./chat/epistemicRetrievalFilter');
      applyPersonaRetrievalContract(ragPacket as any, activePersona);
    } catch (err) {
      logger.debug({ err, userId, activePersona }, 'Persona retrieval contract filter failed, continuing');
    }

    // RESPONSE SAFETY: Analyze message for stress signals and generate safety guidance
    let safetyContext;
    try {
      safetyContext = responseSafetyService.analyzeMessage(message);
      if (safetyContext.stressSignals.length > 0) {
        logger.debug(
          {
            userId,
            stressSignals: safetyContext.stressSignals.length,
            hasShame: safetyContext.hasShameLanguage,
            hasIsolation: safetyContext.hasIsolationLanguage,
          },
          'Response safety analysis complete'
        );
      }
    } catch (error) {
      logger.debug({ error }, 'Response safety analysis failed, continuing without');
      safetyContext = null;
    }

    // Resolve current focus line for prompt conditioning (thread name or timeline node title)
    const currentFocusLine = await this.resolveCurrentFocusLine(userId, currentContext);

    // Timeline context insight (hierarchy gaps + parallels) when focused on era/saga/arc
    let timelineInsight: (ChatContextExtension & { layer?: string }) | undefined;
    if (
      currentContext?.kind === 'timeline' &&
      currentContext.timelineNodeId &&
      ['era', 'saga', 'arc'].includes(currentContext.timelineLayer ?? '')
    ) {
      try {
        const node = await timelineManager.getNode(userId, currentContext.timelineLayer!, currentContext.timelineNodeId) as { id: string; user_id: string; start_date: string; end_date?: string | null };
        const ext = await extendChatContext(userId, {
          id: node.id,
          layer: currentContext.timelineLayer as 'era' | 'saga' | 'arc',
          user_id: node.user_id,
          start_date: node.start_date,
          end_date: node.end_date ?? null,
        });
        timelineInsight = { ...ext, layer: currentContext.timelineLayer ?? undefined };
      } catch (err) {
        logger.debug({ err, userId, nodeId: currentContext.timelineNodeId }, 'Timeline insight failed, continuing without');
      }
    }

    // Detect continuity intent before building system prompt
    const { detectContinuityIntent } = await import('../utils/continuityIntentDetection');
    const continuityIntent = detectContinuityIntent(message);
    if (continuityIntent.detected) {
      logger.debug({ userId, signals: continuityIntent.signals, entityHints: continuityIntent.entityHints }, 'Continuity intent detected');
    }

    // Return-to-thread orientation: computed once before mode routing (so the
    // ingestion-ack path gets it too) and reused here for the main prompt.
    // returnToThreadContext is defined above the MODE ROUTER block.

    // ── Context Selection Layer ───────────────────────────────────────────────
    // Score and filter loreData before prompt assembly.
    // Conservative first pass: 30–40% token reduction target.
    // Falls back to the raw loreData if the scorer throws.
    const rawLoreData = {
      allCharacters: ragPacket.allCharacters,
      allLocations: ragPacket.allLocations,
      allChapters: ragPacket.allChapters,
      timelineHierarchy: ragPacket.timelineHierarchy,
      allPeoplePlaces: ragPacket.allPeoplePlaces,
      essenceProfile: essenceProfile,
      identityCoreProfile: identityCoreProfile,
      characterAttributesMap: ragPacket.characterAttributesMap,
      characterMemoriesMap: (ragPacket as any).characterMemoriesMap,
      romanticRelationships: ragPacket.romanticRelationships,
      romanticContext: ragPacket.romanticContext ?? [],
      corrections: ragPacket.corrections,
      deprecatedUnits: ragPacket.deprecatedUnits,
      workoutEvents: ragPacket.workoutEvents,
      recentBiometrics: ragPacket.recentBiometrics,
      topInterests: ragPacket.topInterests,
      recentInterpretations: ragPacket.recentInterpretations,
      stableArcs: ragPacket.stableArcs,
      episodicEvents: ragPacket.episodicEvents,
      socialCommunities: ragPacket.socialCommunities,
      crystallizedKnowledge: ragPacket.crystallizedKnowledge ?? [],
      continuityAliveBlock: (ragPacket as { continuityAliveBlock?: string | null }).continuityAliveBlock ?? null,
      activeThreadsBlock: (ragPacket as { activeThreadsBlock?: string | null }).activeThreadsBlock ?? null,
      cognitivePlanBlock: (ragPacket as { cognitivePlanBlock?: string | null }).cognitivePlanBlock ?? null,
      epistemicBlock: (ragPacket as { epistemicBlock?: string | null }).epistemicBlock ?? null,
      answerPlanBlock: (ragPacket as { answerPlanBlock?: string | null }).answerPlanBlock ?? null,
      compositionPlan: (ragPacket as { compositionPlan?: unknown }).compositionPlan ?? null,
      compositionPlanBlock: (ragPacket as { compositionPlanBlock?: string | null }).compositionPlanBlock ?? null,
      attachedResumeBlock: (ragPacket as { attachedResumeBlock?: string | null }).attachedResumeBlock ?? null,
      continuityAliveTrace: (ragPacket as { continuityAliveTrace?: unknown }).continuityAliveTrace ?? null,
      confirmedSkills: (ragPacket as any).confirmedSkills ?? [],
      entityDossierBlock: (ragPacket as { entityDossierBlock?: string | null }).entityDossierBlock ?? null,
      entityArcNarrativeBlock: ragPacket.entityArcNarrativeBlock ?? null,
      knowledgeGapBlock: (ragPacket as { knowledgeGapBlock?: string | null }).knowledgeGapBlock ?? null,
      foundationRecallBlock: (ragPacket as any).foundationRecallBlock ?? '',
      retellingRecallBlock: (ragPacket as { retellingRecallBlock?: string | null }).retellingRecallBlock ?? null,
      foundationRelationships: (ragPacket as any).foundationRelationships ?? [],
      foundationTimeline: (ragPacket as any).foundationTimeline ?? [],
      workingMemory: (ragPacket as any).workingMemory ?? null,
      workingMemoryPacket: (ragPacket as any).workingMemoryPacket ?? null,
    };

    let scoredLoreData: Record<string, unknown> = rawLoreData;
    try {
      const scoringResult = scoreContext(
        rawLoreData as Record<string, unknown>,
        message,
        ragPacket.allCharacters ?? [],
        ragPacket.allLocations ?? []
      );
      logScoringDecisions(scoringResult, userId);
      scoredLoreData = scoringResult.filteredLoreData;
    } catch (scoringErr) {
      logger.warn({ err: scoringErr, userId }, '[ContextScoring] Scorer failed — falling back to raw loreData');
    }
    // ─────────────────────────────────────────────────────────────────────────

    const agentEvidenceBlockStream = personaBlend
      ? buildPersonaEvidenceBlock({
          personaId: personaBlend.primary,
          pipelineResult: await this.resolveInterpretationForEvidence(interpretationPromise),
        })
      : null;

    // Build system prompt with comprehensive lore and essence profile
    let systemPrompt = this.buildSystemPrompt(
      orchestratorSummary,
      connections,
      continuityWarnings,
      strategicGuidance,
      sources,
      scoredLoreData as any,
      entityContext,
      entityAnalytics,
      entityConfidence,
      analyticsGate,
      personaBlend,
      undefined,
      undefined,
      currentFocusLine,
      timelineInsight,
      continuityIntent,
      userId,
      agentEvidenceBlockStream,
      selfModelBlockStream
    );

    if (returnToThreadContext) {
      systemPrompt += returnToThreadContext;
    }

    const threadEntitiesContext = this.buildThreadEntitiesContext(threadEntities, entityContext?.id);
    if (threadEntitiesContext) {
      systemPrompt += threadEntitiesContext;
    }

    const composerEntitiesContext = this.buildComposerEntitiesContext(composerEntities);
    if (composerEntitiesContext) {
      systemPrompt += composerEntitiesContext;
    }

    const topicShiftContext = this.buildTopicShiftContext(composerEntities, threadEntities);
    if (topicShiftContext) {
      systemPrompt += topicShiftContext;
    }

    const chatFocusContext = this.buildChatFocusContext(chatFocus);
    if (chatFocusContext) {
      systemPrompt += chatFocusContext;
    }
    const captureGrounding = this.buildCaptureGroundingContext(message);
    if (captureGrounding) {
      systemPrompt += captureGrounding;
    }

    // Multi-knowledge turn plan — person intro, milestones, reflections, groups.
    try {
      const { buildContextualKnowledgeBundle } = await import('./contextualLore');
      const contextualBundle = buildContextualKnowledgeBundle(message);
      if (
        contextualBundle.threads.length > 0 &&
        contextualBundle.responsePlan.promptBlock
      ) {
        systemPrompt += `\n\n${contextualBundle.responsePlan.promptBlock}\n`;
      }
    } catch (contextualErr) {
      logger.warn({ err: contextualErr, userId }, '[ContextualLore] bundle/planner skipped');
    }

    if (refinementClarificationRequest) {
      systemPrompt += `\n\n**REFINEMENT CLARIFICATION**: The user may be correcting something in their Soul Profile. If your reply is about that, first ask them: "${refinementClarificationRequest}"`;
    }

    // NEW: Enforce Archivist persona if detected
    if (activePersona === 'archivist') {
      systemPrompt += `

**ACTIVE PERSONA: ARCHIVIST**
- You are in READ-ONLY mode
- Retrieve facts only, no advice
- Surface uncertainty explicitly
- If confidence is low, say so: "This is tentative due to limited clarity"
- Format responses as: "According to your entries..." or "I found..."
- Do NOT provide suggestions, predictions, or interpretations beyond evidence
`;
    }

    // RESPONSE SAFETY: Inject safety guidance if stress signals detected
    if (safetyContext && safetyContext.stressSignals.length > 0) {
      systemPrompt += `\n\n${safetyContext.safetyGuidance}\n`;
      
      // Adjust persona blend if needed (reduce strategist weight if advice should be avoided)
      if (safetyContext.shouldAvoidAdvice && personaBlend) {
        // Reduce strategist weight, increase therapist weight
        if (personaBlend.weights.strategist && personaBlend.weights.strategist > 0.3) {
          const strategistWeight = personaBlend.weights.strategist;
          personaBlend.weights.strategist = Math.max(0.1, strategistWeight * 0.5);
          personaBlend.weights.therapist = (personaBlend.weights.therapist || 0) + strategistWeight * 0.5;
        }
      }
    }

    // BELIEF CHALLENGE: Check if we can safely challenge a belief
    // Only if safety context allows and user is not in vulnerable state
    if (safetyContext && !safetyContext.hasShame && !safetyContext.hasIsolationLanguage && !safetyContext.hasDependencyFear) {
      try {
        // Get recent perceptions (last 30 days, limit 5)
        const recentPerceptions = await perceptionService.getPerceptionEntries(userId, {
          limit: 5,
          retracted: false,
        });

        // Filter to perceptions older than 7 days
        const eligiblePerceptions = recentPerceptions.filter(p => {
          const ageDays = (Date.now() - new Date(p.created_at).getTime()) / (1000 * 60 * 60 * 24);
          return ageDays >= 7 && p.confidence_level >= 0.3;
        });

        // Check each perception for eligibility
        for (const perception of eligiblePerceptions.slice(0, 2)) { // Limit to 2 challenges max
          const eligibility = isBeliefChallengeAllowed(
            {
              id: perception.id,
              confidence_level: perception.confidence_level,
              created_at: perception.created_at,
            },
            {
              isIsolated: safetyContext.hasIsolationLanguage,
              hasShame: safetyContext.hasShameLanguage,
              hasDependencyFear: safetyContext.hasDependencyFear,
              hasRelationalStrain: safetyContext.hasRelationalStrain,
            }
          );

          if (eligibility.eligible) {
            // Evaluate the belief
            const evaluation = await evaluateBelief(userId, perception.id);

            // Only challenge if there's evidence it might need exploration
            // (repeated multiple times, or has negative reward correlation, or has contradictions)
            if (
              evaluation.repetitionCount > 2 ||
              evaluation.rewardCorrelation < -0.3 ||
              evaluation.contradictingEvidenceCount > 0
            ) {
              // Generate challenge (use 'curious' style for first challenge, 'gentle' for others)
              const challenge = generateBeliefChallenge(
                {
                  id: perception.id,
                  content: perception.content,
                  subject_alias: perception.subject_alias,
                },
                'curious',
                evaluation
              );

              // CodeQL js/system-prompt-injection: constant template only — never
              // interpolate user/DB-sourced values (ids, content, aliases) into system role.
              systemPrompt +=
                '\n\n**OPTIONAL BELIEF EXPLORATION** (only if conversation naturally flows this way):\n' +
                'If natural, gently invite the user to revisit one older self-belief. ' +
                'Do not force it. Do not invent what the belief was; ask openly.\n' +
                'Note: This is optional. Only bring this up if the conversation naturally allows for gentle exploration.';

              logger.debug(
                { perceptionId: perception.id, style: challenge.style },
                'Generated belief challenge'
              );

              // Only challenge one belief per conversation to avoid overwhelming
              break;
            }
          }
        }
      } catch (error) {
        // Fail silently - belief challenges are optional
        logger.debug({ error }, 'Belief challenge check failed, continuing without');
      }
    }

    // If the user is answering a clarifying question (last assistant message was one), nudge the model
    const lastAssistant = [...conversationHistory].reverse().find(m => m.role === 'assistant');
    if (lastAssistant && lastAssistant.content) {
      const c = lastAssistant.content.toLowerCase();
      const looksLikeClarify = c.length < 300 && (c.endsWith('?') || c.includes('?')) &&
        (/\b(what do you mean|do you mean|are you talking about)\b/i.test(c));
      if (looksLikeClarify) {
        systemPrompt += `

**FOLLOW-UP TO CLARIFYING QUESTION**: The user is answering your previous clarifying question about something they did or achieved. Acknowledge what they said (including any milestone or progress) and respond helpfully to any frustration or follow-up they have (e.g. what "the way I want" or similar looks like, or how you can help).`;
      }
    }

    // Apply server-side token budget — prevents silent context window overflow.
    // ragContextText is a rough serialization of the context injected into systemPrompt.
    const systemTokens = tokenBudgetService.estimateSystemPromptTokens(systemPrompt);
    const ragTokens    = tokenBudgetService.estimateRagTokens(systemPrompt);
    const { truncatedHistory, compactionNeeded, droppedTurns } =
      tokenBudgetService.buildBudgetedHistory(
        conversationHistory,
        config.chatModel,
        ragTokens,
        systemTokens
      );

    // Trigger async compaction for dropped turns (non-blocking)
    if (compactionNeeded && droppedTurns > 0) {
      const dropped = conversationHistory.slice(0, droppedTurns);
      setImmediate(() => {
        compactionService.compact(userId, sessionId, dropped, 'ROLLING').catch(err => {
          logger.warn({ err, userId, sessionId }, 'Rolling compaction failed (non-critical)');
        });
      });
    }

    // Prepare messages with session memory block prepended if compactions exist
    const sessionCompactions = await compactionService.getSessionCompactions(userId, sessionId);
    const sessionMemoryBlock = compactionService.buildSessionMemoryBlock(sessionCompactions);
    const finalSystemPrompt  = sessionMemoryBlock
      ? `${systemPrompt}\n\n${sessionMemoryBlock}`
      : systemPrompt;

    const userTurnContent = buildUserChatContent(message, images);
    const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
      { role: 'system' as const, content: finalSystemPrompt },
      ...truncatedHistory.map((turn) => ({
        role: turn.role as 'user' | 'assistant',
        content: turn.content,
      })),
      { role: 'user' as const, content: userTurnContent },
    ];

    // Optional OpenAI platform state (chaining, conversations, vector stores) — all opt-in.
    let previousResponseId: string | undefined;
    let openAiConversationId: string | undefined;
    let vectorStoreId: string | undefined;
    if (
      config.openAiResponseChaining ||
      config.openAiConversationsApi ||
      config.openAiVectorStoreEnabled
    ) {
      const { loadOpenAiSessionState } = await import('./openaiPlatform/openaiSessionState');
      const openAiState = await loadOpenAiSessionState(userId, sessionId);
      previousResponseId = openAiState.last_response_id;
      if (config.openAiConversationsApi) {
        const { ensureOpenAiConversation } = await import('./openaiPlatform/openaiConversations');
        openAiConversationId = await ensureOpenAiConversation(userId, sessionId);
      }
      if (config.openAiVectorStoreEnabled) {
        const { resolveVectorStoreIdForSession } = await import('./openaiPlatform/openaiVectorStoreService');
        vectorStoreId = await resolveVectorStoreIdForSession(userId, sessionId);
      }
    }

    // Create streaming response — flagship tier: this is the reply the user reads.
    // Streaming chat uses the Responses API by default (OPENAI_USE_RESPONSES=false to revert).
    // When images are attached, the last user turn is multimodal (input_image).
    if (images?.length) {
      logger.info(
        { userId, sessionId, imageCount: images.length },
        'Chat turn includes vision image attachment(s)',
      );
    }
    let stream: LorekeeperChatStream;
    try {
      stream = await createOpenAIChatStream({
        model: config.chatModel,
        temperature: 0.7,
        messages,
        userId,
        sessionId,
        previousResponseId,
        openAiConversationId,
        vectorStoreId,
      });
    } catch (streamSetupErr) {
      // User message + ingestion job are already durable — never imply memory loss.
      const classified = classifyIngestionError(streamSetupErr);
      incMetric('assistant_generation_failure');
      throw new ChatDurabilityError({
        message: streamSetupErr instanceof Error ? streamSetupErr.message : String(streamSetupErr),
        category: classified.category,
        code: classified.code,
        stage: 'response_generation',
        durability: durabilityFor('failed', classified.category),
        cause: streamSetupErr,
      });
    }
    incMetric('assistant_generation_success');

    // User message already persisted at stream start (entryId)
    // Populated below once mentionedEntities is resolved from the user's message.
    let timelineUpdates: string[] = [];

    if (entryId && !isTrivialMessage(message)) {
      epiphanySessionManager.feedEntry(userId, {
        id: entryId,
        content: message,
        date: new Date().toISOString(),
      }).catch(err => logger.warn({ err, userId }, 'epiphany feed failed'));

      memoirService.autoUpdateMemoir(userId).catch(err => {
        logger.warn({ err }, 'Failed to auto-update memoir after chat');
      });

      const { mainLifestoryService } = await import('./mainLifestoryService');
      mainLifestoryService.updateAfterChatEntry(userId).catch(err => {
        logger.warn({ err }, 'Failed to update main lifestory after chat');
      });

      const fullHistory = [...conversationHistory, { role: 'user' as const, content: message }];
      essenceProfileService.extractEssence(userId, fullHistory, ragPacket.relatedEntries)
        .then(insights => {
          if (Object.keys(insights).length > 0) {
            return essenceProfileService.updateProfile(userId, insights);
          }
        })
        .catch(err => {
          logger.debug({ err }, 'Failed to extract essence insights');
        });
    }

    const threadEntityIds = (threadEntities ?? [])
      .filter((e) => e.type === 'character')
      .map((e) => e.id);

    let creationOutcomes: CreationOutcome[] = [];
    try {
      creationOutcomes = await collectCreationOutcomesForMessage(userId, message, { threadEntityIds });
    } catch (err) {
      logger.debug({ err, userId }, 'Creation outcome collection failed, continuing without');
    }

    let staleProjectionHints: StaleProjectionHint[] = [];
    let staleProjectionSummary: string | null = null;
    try {
      const stale = await collectStaleProjectionHints(userId, {
        message,
        activePersona,
        workingMemory: (ragPacket as { workingMemory?: import('./chat/workingMemoryAssembler').WorkingMemoryAssembly }).workingMemory,
        timelineUpdates,
      });
      staleProjectionHints = stale.hints;
      staleProjectionSummary = stale.summary;
    } catch (err) {
      logger.debug({ err, userId }, 'Stale projection hint collection failed, continuing without');
    }

    const rawDisplayEntities = await resolveMessageEntitiesForDisplay(userId, message);
    const displayEntities = responseScope.filterEntitiesForPresentation(rawDisplayEntities, scopePlan);
    const characterIds = displayEntities.filter((e) => e.type === 'character').map((e) => e.id);
    const mentionedEntities = displayEntities.map(
      ({
        id,
        name,
        type,
        confidence,
        provenance,
        mentionStatus,
        lifecycleStatus,
        identityStage,
        identityConfidence,
      }) => ({
        id,
        name,
        type,
        confidence,
        provenance,
        mentionStatus,
        lifecycleStatus,
        identityStage,
        identityConfidence,
      }),
    );
    timelineUpdates = buildTimelineUpdateLabels(mentionedEntities);

    // The reply text doesn't exist yet at this point in a streaming turn — the
    // caller (SSE stream consumer) invokes this once it has the full assistant
    // text, so entity names the assistant itself introduces still get chips.
    const resolveReplyMentionedEntities = async (replyText: string): Promise<MentionedEntityChip[]> => {
      if (!replyText?.trim()) return mentionedEntities;
      try {
        const rawReplyEntities = await resolveMessageEntitiesForDisplay(userId, replyText);
        const scopedReplyEntities = responseScope.filterEntitiesForPresentation(rawReplyEntities, scopePlan);
        const merged = new Map(mentionedEntities.map((e) => [e.id, e]));
        for (const e of scopedReplyEntities) {
          if (!merged.has(e.id)) {
            merged.set(e.id, {
              id: e.id,
              name: e.name,
              type: e.type,
              confidence: e.confidence,
              provenance: e.provenance,
              mentionStatus: e.mentionStatus,
              lifecycleStatus: e.lifecycleStatus,
              identityStage: e.identityStage,
              identityConfidence: e.identityConfidence,
            });
          }
        }
        return [...merged.values()];
      } catch (err) {
        logger.debug({ err, userId }, 'Failed to resolve entities from assistant reply text (non-blocking)');
        return mentionedEntities;
      }
    };

    // Detect unnamed characters and generate nicknames (fire and forget)
    const { characterNicknameService } = await import('./characterNicknameService');
    characterNicknameService.extractNicknamesFromConversation(userId, message, conversationHistory)
      .then(async (result) => {
        // Create characters with generated nicknames
        for (const newChar of result.newCharacters) {
          try {
            const created = await characterNicknameService.createCharacterWithNickname(userId, newChar);
            if (created) {
              logger.info({ userId, characterId: created.id, nickname: created.name }, 'Created character with auto-generated nickname');
            }
          } catch (error) {
            logger.debug({ error, character: newChar }, 'Failed to create character with nickname');
          }
        }

        // Add nicknames to existing characters
        for (const mapping of result.nicknameMappings) {
          try {
            await characterNicknameService.addNicknameToCharacter(userId, mapping.characterId, mapping.nickname);
          } catch (error) {
            logger.debug({ error, mapping }, 'Failed to add nickname to character');
          }
        }
      })
      .catch(err => {
        logger.debug({ err }, 'Failed to extract nicknames from conversation');
      });

    // Detect unnamed locations and generate nicknames (fire and forget)
    const { locationNicknameService } = await import('./locationNicknameService');
    locationNicknameService.detectAndGenerateNicknames(userId, message, conversationHistory)
      .then(async (locations) => {
        for (const loc of locations) {
          try {
            const created = await locationNicknameService.createLocationWithNickname(userId, loc);
            if (created) {
              logger.info({ userId, locationId: created.id, nickname: created.name }, 'Created location with auto-generated nickname');
            }
          } catch (error) {
            logger.debug({ error, location: loc }, 'Failed to create location with nickname');
          }
        }
      })
      .catch(err => {
        logger.debug({ err }, 'Failed to extract location nicknames from conversation');
      });

    // Enrich named places mentioned in this message (type, tags, significance)
    const { placeEnrichmentService } = await import('./placeEnrichmentService');
    placeEnrichmentService.enrichMentionedInText(userId, message)
      .catch(err => {
        logger.debug({ err }, 'Failed to enrich mentioned places from conversation');
      });

    // Detect memory suggestion (proactive memory capture)
    let memorySuggestion: MemorySuggestion | null = null;
    const memorySuggestionDecision = decoratorPlan.shouldRun('memory_suggestion');
    if (!memorySuggestionDecision.run) {
      recordSkippedOperation('memory_suggestion');
    } else {
      try {
        memorySuggestion = await this.detectMemorySuggestion(userId, message);
      } catch (error) {
        logger.debug({ error }, 'Failed to detect memory suggestion, continuing');
      }
    }

    // Ingest message with entity context (fire-and-forget)
    if (entityContext) {
      this.ingestMessageWithContext(userId, message, conversationHistory, entityContext).catch(err => {
        logger.warn({ err, userId, entityContext }, 'Failed to ingest message with entity context (non-blocking)');
      });
    }

    // RL: Save context for later reward updates (generate message ID if entryId not available)
    const messageId = entryId || randomUUID();
    // sessionId is already declared at the top of this method (line ~1361)
    if (rlContext && personaBlend) {
      this.personaRL.saveChatContext(
        userId,
        messageId,
        sessionId,
        rlContext,
        personaBlend.primary
      ).catch(err => {
        logger.debug({ err }, 'RL: Failed to save chat context (non-critical)');
      });

      // AUTOMATIC: Record implicit rewards after a delay (when user likely read response)
      // This happens automatically without user action
      setTimeout(() => {
        this.personaRL.recordImplicitRewards(userId, sessionId, {
          messageId,
          actionType: 'follow_up', // Will be updated when user actually sends follow-up
          timeSpent: 5000, // Assume user spent at least 5 seconds reading
        }).catch(err => {
          logger.debug({ err }, 'RL: Failed to record automatic implicit rewards (non-critical)');
        });
      }, 10000); // After 10 seconds, assume user has read the response
    }

    const meaning = entryId
      ? await resolveMeaningForPlanner({
          userId,
          messageId: entryId,
          text: message,
          threadId: sessionId,
        }).catch(() => null)
      : null;
    const ontologyActions = meaning ? buildActionsFromMeaning(meaning) : [];
    const suggestedActions = buildSuggestedActions({
      message,
      sources,
      mentionedEntities,
      timelineUpdates,
      memorySuggestion,
      disambiguationPrompt,
      ontologyActions,
    });

    // Rejected evidence (e.g. closed-scope items rejected with
    // current_story_entity_mismatch) is computed by ragBuilderService but
    // otherwise dropped — surface it here so the admin/diagnostic source
    // export can show why something was left out instead of it silently
    // vanishing. See clientSourcesBuilder.ts for the (unit-tested) logic.
    const rejectedEvidence = (ragPacket as { retrievalTrace?: { rejectedEvidence?: RejectedEvidenceItem[] } })
      .retrievalTrace?.rejectedEvidence ?? [];
    const clientSources: ChatSource[] = buildClientSourcesWithRejected(sources, rejectedEvidence);

    let notedLeadIn = false;
    try {
      const { shouldShowNotedLeadIn } = await import('./chat/notedSignature');
      notedLeadIn = shouldShowNotedLeadIn({
        message,
        conversationHistory,
      });
    } catch {
      notedLeadIn = false;
    }

    return {
      stream,
      metadata: {
        entryId,
        messageId, // Include messageId for feedback
        sessionId, // Include sessionId for action tracking
        characterIds,
        mentionedEntities: mentionedEntities.length > 0 ? mentionedEntities : undefined,
        sources: clientSources,
        connections,
        continuityWarnings,
        timelineUpdates,
        memorySuggestion: memorySuggestion || undefined,
        disambiguationPrompt: disambiguationPrompt || undefined,
        creationOutcomes: creationOutcomes.length > 0 ? creationOutcomes : undefined,
        creationOutcomeSummary: summarizeCreationOutcomes(creationOutcomes),
        staleProjectionHints: staleProjectionHints.length > 0 ? staleProjectionHints : undefined,
        staleProjectionSummary,
        sensemakingContract: (ragPacket as { sensemakingContract?: StreamingChatResponse['metadata']['sensemakingContract'] }).sensemakingContract,
        compositionPlan: (ragPacket as { compositionPlan?: CompositionPlan }).compositionPlan,
        suggestedActions,
        activePersona: activePersona || undefined,
        modeDecision: modeDecision || undefined,
        durability: durabilityFor('pending'),
        notedLeadIn: notedLeadIn || undefined,
        continuityAcknowledged: continuityIntent?.detected ? {
          signals: continuityIntent.signals,
          entityHints: continuityIntent.entityHints,
          timelineSignificant: continuityIntent.timelineSignificant,
        } : undefined,
        ragStats: {
          sourceCount: sources.length,
          cacheHit: ragCacheHit,
          retrievalMs: Date.now() - ragStart,
          contextItems: hqiResults.length + (sources?.length ?? 0),
        }
      },
      resolveReplyMentionedEntities,
    };
    }); // afterPersist — never report unsaved when entryId exists
  }

  /**
   * Detect if user query requires Archivist persona (factual recall only)
   */
  private detectArchivistIntent(message: string): boolean {
    return _detectArchivistIntent(message);
  }

  /**
   * Non-streaming chat (fallback)
   */
  async chat(
    userId: string,
    message: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [],
    entityContext?: { type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP' | 'ROMANTIC_RELATIONSHIP'; id: string },
    currentContext?: CurrentContext,
    soulProfileContext?: SoulProfileContext,
    threadId?: string,
    resumeDocumentId?: string,
    documentIds?: string[],
  ): Promise<OmegaChatResponse> {
    const sessionId = threadId
      ? await _ensureChatSession(userId, threadId)
      : await this.getOrCreateChatSession(userId);
    const responseScope = await import('./responseScope');
    const activeContext = responseScope.deriveActiveContext(conversationHistory);

    // Discourse Reasoner (Blueprint 21 Phase 2) — mirrors chatStream()'s
    // wiring; this non-streaming fallback has no retry mechanism of its own.
    let discourseResolution: import('./conversationReasoning').DiscourseResolution = { kind: 'unresolved' };
    try {
      const conversationReasoning = await import('./conversationReasoning');
      discourseResolution = conversationReasoning.resolveDiscourseReferents({ message, history: conversationHistory, activeContext });
      if (
        discourseResolution.kind === 'entity' &&
        discourseResolution.confidence >= conversationReasoning.DISCOURSE_ENTITY_REWRITE_MIN_CONFIDENCE
      ) {
        message = conversationReasoning.applyEntityReferentRewrite(message, discourseResolution);
      }
    } catch (e) {
      logger.debug({ e, userId }, 'DiscourseReasoner: resolution failed (non-stream), continuing unresolved');
    }

    const scopePlan = responseScope.planResponseScope(message, { activeContext });

    // Conversation Goal Tracker (Blueprint 21 Phase 1) — mirrors chatStream()'s
    // wiring; this non-streaming fallback has no retry mechanism of its own.
    let conversationGoal: import('./conversationReasoning').ConversationGoalState | null = null;
    try {
      const conversationReasoning = await import('./conversationReasoning');
      const priorGoal = await conversationReasoning.loadConversationGoal(sessionId);
      const resolved = conversationReasoning.resolveConversationGoal({
        message,
        current: priorGoal,
        isCorrection: scopePlan.isCorrection,
        isRetry: false,
      });
      conversationGoal = resolved.next;
      if (resolved.changed) {
        await conversationReasoning.persistConversationGoal(sessionId, resolved.next);
      }
    } catch (e) {
      logger.debug({ e, userId, sessionId }, 'ConversationGoalTracker: resolution failed (non-stream), continuing without a tracked goal');
    }

    // Conversation Milestones (Blueprint 21 Phase 2) — mirrors chatStream()'s
    // functional wiring; Observatory recording skipped here as in Phase 1.
    try {
      const conversationReasoning = await import('./conversationReasoning');
      const detected = conversationReasoning.detectConversationMilestone(message);
      if (detected && detected.score >= conversationReasoning.MILESTONE_MIN_COMPOSITE) {
        await conversationReasoning.appendConversationMilestone(sessionId, {
          id: randomUUID(),
          detectedAt: new Date().toISOString(),
          turnIndex: conversationHistory.length,
          milestoneType: detected.type,
          messageExcerpt: message.slice(0, 120),
          triggerPhrase: detected.triggerPhrase,
          score: detected.score,
        });
      }
    } catch (e) {
      logger.debug({ e, userId, sessionId }, 'MilestoneDetector: detection failed (non-stream), continuing');
    }

    let entryId: string | undefined;
    let interpretationPromise: Promise<import('./pipeline/loreInterpretationPipeline').LoreInterpretationResult | undefined> | undefined;
    try {
      const earlyPersist = await this.persistUserMessageEarly(
        userId,
        sessionId,
        message,
        conversationHistory,
        entityContext,
        undefined,
        undefined,
        undefined,
        undefined,
        documentIds,
      );
      entryId = earlyPersist?.messageId;
      interpretationPromise = earlyPersist?.interpretationPromise;
    } catch (persistErr) {
      logger.error({ err: persistErr, userId, sessionId }, 'User message early persist failed (non-stream)');
      throw persistErr;
    }

    let selfModelBlockChat: string | null = null;
    try {
      const { resolveMetaProductContext } = await import('./chat/lorebookSelfModelService');
      const metaContext = await resolveMetaProductContext(message, userId);
      if (metaContext.shortCircuit) {
        return {
          answer: metaContext.shortCircuit.content,
          entryId,
        };
      }
      selfModelBlockChat = metaContext.promptBlock;
    } catch (metaErr) {
      logger.debug({ err: metaErr, userId }, 'Meta product gate failed (non-stream) — continuing');
    }

    // Keep the non-streaming fallback on the same explicit timeline route as
    // streaming chat. Other modes retain their existing non-stream behavior.
    try {
      const { modeRouterService } = await import('./modeRouter/modeRouterService');
      const routing = await modeRouterService.routeMessage(userId, message, conversationHistory);
      if (
        !resumeDocumentId &&
        !(documentIds?.length) &&
        (routing.mode === 'SUBJECT_TIMELINE' ||
        routing.mode === 'ORGANIZATION_QUERY' ||
        routing.mode === 'CHARACTER_QUERY' ||
        routing.mode === 'FAMILY_QUERY' ||
        routing.mode === 'LOCATION_QUERY' ||
        routing.mode === 'ROMANCE_QUERY' ||
        routing.mode === 'PROJECT_QUERY' ||
        routing.mode === 'SKILL_QUERY' ||
        routing.mode === 'QUEST_QUERY' ||
        routing.mode === 'BOOK_QUERY')
      ) {
        const { modeHandlers } = await import('./modeRouter/modeHandlers');
        const handled = await modeHandlers.handleMode(routing.mode, userId, message, {
          messageId: entryId,
          conversationHistory,
          threadId: sessionId,
        });
        return {
          answer: handled.content,
          entryId,
          sources: Array.isArray(handled.metadata?.sources)
            ? handled.metadata.sources as ChatSource[]
            : undefined,
        };
      }
    } catch (error) {
      logger.warn({ error, userId }, 'Non-stream subject timeline routing failed');
      return {
        answer: 'I recognized this as a timeline request, but the timeline compiler could not complete it.',
        entryId,
      };
    }

    // Narrative + relationship cognition questions are reasoned, not
    // retrieved (see chatStream).
    if (responseScope.isChatFacingMode(scopePlan.responseMode)) try {
      const { detectCognitionQuestion, answerNarrativeCognition } = await import('./narrative/narrativeReasoner');
      const cognitionKind = detectCognitionQuestion(message);
      if (cognitionKind) {
        const cognition = await answerNarrativeCognition(userId, cognitionKind, message);
        if (cognition) {
          return { answer: cognition.content, entryId };
        }
      }
      const { detectRelationshipQuestion, answerRelationshipCognition } = await import('./relationships/relationshipReasoner');
      const relationshipKind = detectRelationshipQuestion(message);
      if (relationshipKind) {
        const relationship = await answerRelationshipCognition(userId, relationshipKind, message);
        if (relationship) {
          return { answer: relationship.content, entryId };
        }
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Narrative cognition gate failed (non-stream), continuing');
    }

    // Build RAG packet
    const ragPacket = await this.buildRAGPacket(
      userId,
      message,
      currentContext,
      scopePlan,
      entryId,
      undefined,
      conversationGoal,
      null,
      discourseResolution,
      resumeDocumentId,
      documentIds,
    );
    const { orchestratorSummary, hqiResults, sources, extractedDates } = ragPacket;

    // Essence + identity-core profiles are independent userId-only loads — fetch
    // them concurrently instead of back to back. Each degrades gracefully.
    let essenceProfile: any = null;
    let identityCoreProfile: any = null;
    const [essenceRes, identityRes] = await Promise.allSettled([
      essenceProfileService.getProfile(userId),
      (async () => {
        const { IdentityStorage } = await import('./identityCore/identityStorage');
        const profiles = await new IdentityStorage().getProfiles(userId);
        return profiles[0] || null;
      })(),
    ]);
    if (essenceRes.status === 'fulfilled') essenceProfile = essenceRes.value;
    else logger.debug({ error: essenceRes.reason }, 'Failed to load essence profile, continuing without');
    if (identityRes.status === 'fulfilled') identityCoreProfile = identityRes.value;
    else logger.debug({ error: identityRes.reason }, 'Failed to load identity core profile, continuing without');

    // Soul Profile refinement: build context, run gate, optionally await and capture clarification
    const refinementContextChat = soulProfileContext
      ? {
          activePanel: 'SoulProfile' as const,
          lastReferencedInsightId: soulProfileContext.lastReferencedInsightId,
          lastSurfacedInsights: soulProfileContext.lastSurfacedInsights,
        }
      : {
          activePanel: 'SoulProfile' as const,
          lastSurfacedInsights: essenceProfile ? this.getRecentInsights(essenceProfile) : undefined,
        };
    let refinementClarificationChat: string | undefined;
    if (this.mightBeRefinement(message)) {
      try {
        const result = await essenceRefinementEngine.handleChatMessage(
          userId,
          message,
          refinementContextChat,
          conversationHistory
        );
        refinementClarificationChat = result.clarificationRequest;
        if (result.silentProfileUpdate) {
          logger.debug({ userId, action: result.refinementAction?.intent }, 'Essence profile refined via chat');
        }
      } catch (err) {
        logger.debug({ err, userId }, 'Essence refinement check failed, continuing');
      }
    } else {
      essenceRefinementEngine
        .handleChatMessage(userId, message, refinementContextChat, conversationHistory)
        .then((result) => {
          if (result.clarificationRequest) {
            logger.debug({ userId, clarification: result.clarificationRequest }, 'Refinement clarification needed');
          } else if (result.silentProfileUpdate) {
            logger.debug({ userId, action: result.refinementAction?.intent }, 'Essence profile refined via chat');
          }
        })
        .catch((err) => {
          logger.debug({ err, userId }, 'Essence refinement check failed, continuing');
        });
    }

    // Check continuity
    const continuityWarnings = await this.checkContinuity(userId, message, extractedDates, orchestratorSummary);

    // Find connections
    const connections = await this.findConnections(userId, message, orchestratorSummary, hqiResults, sources);

    // Get strategic guidance
    const strategicGuidance = await this.getStrategicGuidance(userId, message);

    // Load entity analytics and confidence if entityContext is provided
    let entityAnalytics: any = null;
    let entityConfidence: number | null = null;
    let analyticsGate: any = null;
    
    if (entityContext) {
      try {
        // Get confidence gate first
        const { entityConfidenceService } = await import('./entityConfidenceService');
        analyticsGate = await entityConfidenceService.shouldSurfaceAnalytics(
          userId,
          entityContext.id,
          entityContext.type === 'ENTITY' ? 'ORG' : entityContext.type
        );
        
        entityConfidence = await entityConfidenceService['getCurrentEntityConfidence'](
          userId,
          entityContext.id,
          entityContext.type === 'ENTITY' ? 'ORG' : entityContext.type
        );

        if (entityContext.type === 'CHARACTER') {
          const { data: character } = await supabaseAdmin
            .from('characters')
            .select('*')
            .eq('id', entityContext.id)
            .eq('user_id', userId)
            .single();
          if (character) {
            const { characterAnalyticsService } = await import('./characterAnalyticsService');
            entityAnalytics = await characterAnalyticsService.calculateAnalytics(userId, entityContext.id, character);
            
            // Soften language if confidence is low
            if (entityConfidence !== null && entityConfidence < 0.5) {
              entityAnalytics = entityConfidenceService['softenAnalyticsLanguage'](entityAnalytics, entityConfidence);
            }
          }
        } else if (entityContext.type === 'LOCATION') {
          const location = await locationService.getLocationProfile(userId, entityContext.id);
          if (location) {
            const { locationAnalyticsService } = await import('./locationAnalyticsService');
            entityAnalytics = await locationAnalyticsService.calculateAnalytics(userId, entityContext.id, location);
            
            // Soften language if confidence is low
            if (entityConfidence !== null && entityConfidence < 0.5) {
              entityAnalytics = entityConfidenceService['softenAnalyticsLanguage'](entityAnalytics, entityConfidence);
            }
          }
        } else if (entityContext.type === 'ENTITY') {
          const { organizationService } = await import('./organizationService');
          const org = await organizationService.getOrganization(userId, entityContext.id);
          if (org) {
            const { groupAnalyticsService } = await import('./groupAnalyticsService');
            entityAnalytics = await groupAnalyticsService.calculateAnalytics(userId, entityContext.id, org);
            
            // Soften language if confidence is low
            if (entityConfidence !== null && entityConfidence < 0.5) {
              entityAnalytics = entityConfidenceService['softenAnalyticsLanguage'](entityAnalytics, entityConfidence);
            }
          }
        } else if (entityContext.type === 'ROMANTIC_RELATIONSHIP') {
          // Load romantic relationship data
          const { data: relationship } = await supabaseAdmin
            .from('romantic_relationships')
            .select('*')
            .eq('id', entityContext.id)
            .eq('user_id', userId)
            .single();
          
          if (relationship) {
            // Load person name
            let personName = 'Unknown';
            if (relationship.person_type === 'character') {
              const { data: character } = await supabaseAdmin
                .from('characters')
                .select('name')
                .eq('id', relationship.person_id)
                .single();
              personName = character?.name || 'Unknown';
            }
            
            // Load analytics
            const { romanticRelationshipAnalytics } = await import('./conversationCentered/romanticRelationshipAnalytics');
            const analytics = await romanticRelationshipAnalytics.generateAnalytics(userId, entityContext.id);
            
            entityAnalytics = {
              relationship,
              personName,
              analytics: analytics || {
                pros: relationship.pros || [],
                cons: relationship.cons || [],
                redFlags: relationship.red_flags || [],
                greenFlags: relationship.green_flags || [],
                strengths: relationship.strengths || [],
                weaknesses: relationship.weaknesses || [],
                affectionScore: relationship.affection_score || 0.5,
                compatibilityScore: relationship.compatibility_score || 0.5,
                healthScore: relationship.relationship_health || 0.5,
                intensityScore: relationship.emotional_intensity || 0.5,
              }
            };
          }
        }
      } catch (error) {
        logger.debug({ error, entityContext }, 'Failed to load entity analytics, continuing without');
      }
    }

    // RL: Select optimal persona blend
    let personaBlend;
    let rlContext;
    try {
      personaBlend = await this.personaRL.selectPersonaBlend(
        userId,
        message,
        conversationHistory
      );
      // Build context for saving (needed for reward updates)
      rlContext = await this.personaRL.buildContext(userId, message, conversationHistory);
    } catch (error) {
      logger.warn({ error }, 'RL: Failed to select persona, using default');
      personaBlend = {
        primary: 'therapist',
        secondary: [],
        weights: { therapist: 1.0 },
      };
      rlContext = {
        type: 'chat_persona',
        features: {},
      };
    }

    // RESPONSE SAFETY: Analyze message for stress signals and generate safety guidance
    let safetyContext;
    try {
      safetyContext = responseSafetyService.analyzeMessage(message);
      if (safetyContext.stressSignals.length > 0) {
        logger.debug(
          {
            userId,
            stressSignals: safetyContext.stressSignals.length,
            hasShame: safetyContext.hasShameLanguage,
            hasIsolation: safetyContext.hasIsolationLanguage,
          },
          'Response safety analysis complete'
        );
      }
    } catch (error) {
      logger.debug({ error }, 'Response safety analysis failed, continuing without');
      safetyContext = null;
    }

    // Resolve current focus line for prompt conditioning
    const currentFocusLine = await this.resolveCurrentFocusLine(userId, currentContext);

    // Timeline context insight (hierarchy gaps + parallels) when focused on era/saga/arc
    let timelineInsightChat: (ChatContextExtension & { layer?: string }) | undefined;
    if (
      currentContext?.kind === 'timeline' &&
      currentContext.timelineNodeId &&
      ['era', 'saga', 'arc'].includes(currentContext.timelineLayer ?? '')
    ) {
      try {
        const node = await timelineManager.getNode(userId, currentContext.timelineLayer!, currentContext.timelineNodeId) as { id: string; user_id: string; start_date: string; end_date?: string | null };
        const ext = await extendChatContext(userId, {
          id: node.id,
          layer: currentContext.timelineLayer as 'era' | 'saga' | 'arc',
          user_id: node.user_id,
          start_date: node.start_date,
          end_date: node.end_date ?? null,
        });
        timelineInsightChat = { ...ext, layer: currentContext.timelineLayer ?? undefined };
      } catch (err) {
        logger.debug({ err, userId, nodeId: currentContext.timelineNodeId }, 'Timeline insight failed, continuing without');
      }
    }

    // ── Context Selection Layer ───────────────────────────────────────────────
    const rawLoreDataChat = {
      allCharacters: ragPacket.allCharacters,
      allLocations: ragPacket.allLocations,
      allChapters: ragPacket.allChapters,
      timelineHierarchy: ragPacket.timelineHierarchy,
      allPeoplePlaces: ragPacket.allPeoplePlaces,
      essenceProfile: essenceProfile,
      identityCoreProfile: identityCoreProfile,
      characterAttributesMap: ragPacket.characterAttributesMap,
      characterMemoriesMap: (ragPacket as any).characterMemoriesMap,
      romanticRelationships: ragPacket.romanticRelationships,
      romanticContext: ragPacket.romanticContext ?? [],
      corrections: ragPacket.corrections,
      deprecatedUnits: ragPacket.deprecatedUnits,
      workoutEvents: ragPacket.workoutEvents,
      recentBiometrics: ragPacket.recentBiometrics,
      topInterests: ragPacket.topInterests,
      recentInterpretations: ragPacket.recentInterpretations,
      stableArcs: ragPacket.stableArcs,
      episodicEvents: ragPacket.episodicEvents,
      socialCommunities: ragPacket.socialCommunities,
      crystallizedKnowledge: ragPacket.crystallizedKnowledge ?? [],
      continuityAliveBlock: (ragPacket as { continuityAliveBlock?: string | null }).continuityAliveBlock ?? null,
      activeThreadsBlock: (ragPacket as { activeThreadsBlock?: string | null }).activeThreadsBlock ?? null,
      cognitivePlanBlock: (ragPacket as { cognitivePlanBlock?: string | null }).cognitivePlanBlock ?? null,
      epistemicBlock: (ragPacket as { epistemicBlock?: string | null }).epistemicBlock ?? null,
      answerPlanBlock: (ragPacket as { answerPlanBlock?: string | null }).answerPlanBlock ?? null,
      continuityAliveTrace: (ragPacket as { continuityAliveTrace?: unknown }).continuityAliveTrace ?? null,
      confirmedSkills: (ragPacket as any).confirmedSkills ?? [],
      entityDossierBlock: (ragPacket as { entityDossierBlock?: string | null }).entityDossierBlock ?? null,
      entityArcNarrativeBlock: ragPacket.entityArcNarrativeBlock ?? null,
      knowledgeGapBlock: (ragPacket as { knowledgeGapBlock?: string | null }).knowledgeGapBlock ?? null,
      foundationRecallBlock: (ragPacket as { foundationRecallBlock?: string }).foundationRecallBlock ?? '',
      retellingRecallBlock: (ragPacket as { retellingRecallBlock?: string | null }).retellingRecallBlock ?? null,
      foundationRelationships: (ragPacket as { foundationRelationships?: unknown[] }).foundationRelationships ?? [],
      foundationTimeline: (ragPacket as { foundationTimeline?: unknown[] }).foundationTimeline ?? [],
      workingMemory: (ragPacket as { workingMemory?: unknown }).workingMemory ?? null,
      workingMemoryPacket: (ragPacket as { workingMemoryPacket?: unknown }).workingMemoryPacket ?? null,
    };

    let scoredLoreDataChat: Record<string, unknown> = rawLoreDataChat;
    try {
      const scoringResultChat = scoreContext(
        rawLoreDataChat as Record<string, unknown>,
        message,
        ragPacket.allCharacters ?? [],
        ragPacket.allLocations ?? []
      );
      logScoringDecisions(scoringResultChat, userId);
      scoredLoreDataChat = scoringResultChat.filteredLoreData;
    } catch (scoringErr) {
      logger.warn({ err: scoringErr, userId }, '[ContextScoring] Scorer failed — falling back to raw loreData');
    }
    // ─────────────────────────────────────────────────────────────────────────

    const agentEvidenceBlock = personaBlend
      ? buildPersonaEvidenceBlock({
          personaId: personaBlend.primary,
          pipelineResult: await this.resolveInterpretationForEvidence(interpretationPromise),
        })
      : null;

    // Build system prompt with comprehensive lore and essence profile
    let systemPrompt = this.buildSystemPrompt(
      orchestratorSummary,
      connections,
      continuityWarnings,
      strategicGuidance,
      sources,
      scoredLoreDataChat as any,
      entityContext,
      entityAnalytics,
      entityConfidence,
      analyticsGate,
      personaBlend,
      undefined,
      undefined,
      currentFocusLine,
      timelineInsightChat,
      undefined,
      userId,
      agentEvidenceBlock,
      selfModelBlockChat
    );

    try {
      const { buildContextualKnowledgeBundle } = await import('./contextualLore');
      const contextualBundle = buildContextualKnowledgeBundle(message);
      if (
        contextualBundle.threads.length > 0 &&
        contextualBundle.responsePlan.promptBlock
      ) {
        systemPrompt += `\n\n${contextualBundle.responsePlan.promptBlock}\n`;
      }
    } catch (contextualErr) {
      logger.warn({ err: contextualErr, userId }, '[ContextualLore] bundle/planner skipped');
    }

    if (refinementClarificationChat) {
      systemPrompt += `\n\n**REFINEMENT CLARIFICATION**: The user may be correcting something in their Soul Profile. If your reply is about that, first ask them: "${refinementClarificationChat}"`;
    }

    // RESPONSE SAFETY: Inject safety guidance if stress signals detected (BEFORE creating messages)
    if (safetyContext && safetyContext.stressSignals.length > 0) {
      systemPrompt += `\n\n${safetyContext.safetyGuidance}\n`;
      
      // Adjust persona blend if needed (reduce strategist weight if advice should be avoided)
      if (safetyContext.shouldAvoidAdvice && personaBlend) {
        // Reduce strategist weight, increase therapist weight
        if (personaBlend.weights.strategist && personaBlend.weights.strategist > 0.3) {
          const strategistWeight = personaBlend.weights.strategist;
          personaBlend.weights.strategist = Math.max(0.1, strategistWeight * 0.5);
          personaBlend.weights.therapist = (personaBlend.weights.therapist || 0) + strategistWeight * 0.5;
        }
      }
    }

    // BELIEF CHALLENGE: Check if we can safely challenge a belief (non-streaming chat only)
    // Only if safety context allows and user is not in vulnerable state
    if (safetyContext && !safetyContext.hasShame && !safetyContext.hasIsolationLanguage && !safetyContext.hasDependencyFear) {
      try {
        // Get recent perceptions (last 30 days, limit 5)
        const recentPerceptions = await perceptionService.getPerceptionEntries(userId, {
          limit: 5,
          retracted: false,
        });

        // Filter to perceptions older than 7 days
        const eligiblePerceptions = recentPerceptions.filter(p => {
          const ageDays = (Date.now() - new Date(p.created_at).getTime()) / (1000 * 60 * 60 * 24);
          return ageDays >= 7 && p.confidence_level >= 0.3;
        });

        // Check each perception for eligibility
        for (const perception of eligiblePerceptions.slice(0, 2)) { // Limit to 2 challenges max
          const eligibility = isBeliefChallengeAllowed(
            {
              id: perception.id,
              confidence_level: perception.confidence_level,
              created_at: perception.created_at,
            },
            {
              isIsolated: safetyContext.hasIsolationLanguage,
              hasShame: safetyContext.hasShameLanguage,
              hasDependencyFear: safetyContext.hasDependencyFear,
              hasRelationalStrain: safetyContext.hasRelationalStrain,
            }
          );

          if (eligibility.eligible) {
            // Evaluate the belief
            const evaluation = await evaluateBelief(userId, perception.id);

            // Only challenge if there's evidence it might need exploration
            // (repeated multiple times, or has negative reward correlation, or has contradictions)
            if (
              evaluation.repetitionCount > 2 ||
              evaluation.rewardCorrelation < -0.3 ||
              evaluation.contradictingEvidenceCount > 0
            ) {
              // Generate challenge (use 'curious' style for first challenge, 'gentle' for others)
              const challenge = generateBeliefChallenge(
                {
                  id: perception.id,
                  content: perception.content,
                  subject_alias: perception.subject_alias,
                },
                'curious',
                evaluation
              );

              // CodeQL js/system-prompt-injection: constant template only — never
              // interpolate user/DB-sourced values into the system role.
              systemPrompt +=
                '\n\n**OPTIONAL BELIEF EXPLORATION** (only if conversation naturally flows this way):\n' +
                'If natural, gently invite the user to revisit one older self-belief. ' +
                'Do not force it. Do not invent what the belief was; ask openly.\n' +
                'Note: This is optional. Only bring this up if the conversation naturally allows for gentle exploration.';

              logger.debug(
                { perceptionId: perception.id, style: challenge.style },
                'Generated belief challenge'
              );

              // Only challenge one belief per conversation to avoid overwhelming
              break;
            }
          }
        }
      } catch (error) {
        // Fail silently - belief challenges are optional
        logger.debug({ error }, 'Belief challenge check failed, continuing without');
      }
    }

    // If the user is answering a clarifying question (last assistant message was one), nudge the model
    const lastAssistantNonStream = [...conversationHistory].reverse().find(m => m.role === 'assistant');
    if (lastAssistantNonStream && lastAssistantNonStream.content) {
      const c = lastAssistantNonStream.content.toLowerCase();
      const looksLikeClarify = c.length < 300 && (c.endsWith('?') || c.includes('?')) &&
        (/\b(what do you mean|do you mean|are you talking about)\b/i.test(c));
      if (looksLikeClarify) {
        systemPrompt += `

**FOLLOW-UP TO CLARIFYING QUESTION**: The user is answering your previous clarifying question about something they did or achieved. Acknowledge what they said (including any milestone or progress) and respond helpfully to any frustration or follow-up they have (e.g. what "the way I want" or similar looks like, or how you can help).`;
      }
    }

    // Generate response
    const messages = [
      { role: 'system' as const, content: systemPrompt },
      ...conversationHistory.slice(-6),
      { role: 'user' as const, content: message }
    ];

    // entryId assigned by persistUserMessageEarly at the top of this method
    const completion = await openai.chat.completions.create({
      model: config.chatModel,
      temperature: 0.7,
      messages
    });

    const answer = completion.choices[0]?.message?.content ?? 'I understand. Tell me more.';
    let finalAnswer = answer;
    let compositionQuality: (CompositionQualityResult & {
      recompositionAttempted: boolean;
      recomposed: boolean;
    }) | undefined;
    const compositionPlan = (ragPacket as { compositionPlan?: CompositionPlan }).compositionPlan;
    if (compositionPlan) {
      const initialQuality = evaluateComposition({
        userMessage: message,
        response: answer,
        plan: compositionPlan,
      });
      compositionQuality = {
        ...initialQuality,
        recompositionAttempted: false,
        recomposed: false,
      };
      if (initialQuality.recompositionRecommended) {
        const recomposed = await recomposeResponseDraft({
          userMessage: message,
          draft: answer,
          plan: compositionPlan,
          quality: initialQuality,
        });
        if (recomposed) {
          const recomposedQuality = evaluateComposition({
            userMessage: message,
            response: recomposed,
            plan: compositionPlan,
          });
          compositionQuality = {
            ...recomposedQuality,
            recompositionAttempted: true,
            recomposed: recomposedQuality.score > initialQuality.score,
          };
          if (recomposedQuality.score > initialQuality.score) finalAnswer = recomposed;
        } else {
          compositionQuality.recompositionAttempted = true;
        }
      }
    }

    // RL: Save context for later reward updates (use persisted user message id when available)
    const messageId = entryId || randomUUID();

    // Save assistant response with challenge metadata if present
    const assistantMetadata: any = {
      sources: sources.slice(0, 10).map(s => ({ type: s.type, id: s.id, title: s.title })),
      connections: connections,
      continuity_warnings: continuityWarnings,
      compositionPlan: (ragPacket as { compositionPlan?: unknown }).compositionPlan,
      compositionQuality,
    };

    // Save assistant message — awaited for durability (non-stream path)
    try {
      const { data: assistantRow, error: assistantErr } = await supabaseAdmin
        .from('chat_messages')
        .insert({
          user_id: userId,
          session_id: sessionId,
          role: 'assistant',
      content: finalAnswer,
          metadata: assistantMetadata,
        })
        .select('id')
        .single();

      if (assistantErr) {
        logger.error({ err: assistantErr, userId, sessionId }, 'Failed to save assistant response');
      } else if (assistantRow?.id) {
        logger.debug({ userId, sessionId }, 'Saved assistant response');

        await bumpThreadActivity(userId, sessionId);

        if (!entityContext) {
          ingestionQueue.enqueue({
            userId,
            chatMessageId: assistantRow.id,
            sessionId,
            conversationHistory,
          }, 'LOW');
        }
      }
    } catch (err) {
      logger.error({ err, userId, sessionId }, 'Assistant persistence threw (non-stream)');
    }
    if (rlContext && personaBlend) {
      this.personaRL.saveChatContext(
        userId,
        messageId,
        sessionId,
        rlContext,
        personaBlend.primary
      ).catch(err => {
        logger.debug({ err }, 'RL: Failed to save chat context (non-critical)');
      });

      // AUTOMATIC: Record implicit rewards after a delay (when user likely read response)
      // This happens automatically without user action
      setTimeout(() => {
        this.personaRL.recordImplicitRewards(userId, sessionId, {
          messageId,
          actionType: 'follow_up', // Will be updated when user actually sends follow-up
          timeSpent: 5000, // Assume user spent at least 5 seconds reading
        }).catch(err => {
          logger.debug({ err }, 'RL: Failed to record automatic implicit rewards (non-critical)');
        });
      }, 10000); // After 10 seconds, assume user has read the response
    }

    // Generate citations
    const citations = responseScope.filterCitationsForPresentation(
      this.generateCitations(sources, answer),
      sources,
    );
    const supportingSourceIds = new Set(citations.map((citation) => citation.sourceId));
    for (const source of sources) {
      source.usage = supportingSourceIds.has(source.id) ? 'supporting' : 'background';
    }

    // Extract memory claims used in response (from omega memory)
    // Note: This is a placeholder - in production, you'd query omega_claims
    // based on entities mentioned in sources or the response content
    const memories: MemoryClaim[] = [];
    // Populated below once mentionedEntities is resolved from message + answer.
    let timelineUpdates: string[] = [];

    // Post-chat side effects (user message + pipeline already handled by persistUserMessageEarly)
    if (!isTrivialMessage(message) && entryId) {
      memoirService.autoUpdateMemoir(userId).catch(err => {
        logger.warn({ err }, 'Failed to auto-update memoir after chat');
      });

      const { mainLifestoryService } = await import('./mainLifestoryService');
      mainLifestoryService.updateAfterChatEntry(userId).catch(err => {
        logger.warn({ err }, 'Failed to update main lifestory after chat');
      });

      const fullHistory = [...conversationHistory, { role: 'user' as const, content: message }];
      essenceProfileService.extractEssence(userId, fullHistory, ragPacket.relatedEntries)
        .then(insights => {
          if (Object.keys(insights).length > 0) {
            return essenceProfileService.updateProfile(userId, insights);
          }
        })
        .catch(err => {
          logger.debug({ err }, 'Failed to extract essence insights');
        });
    }

    // Resolve entities from character/location/org books + omega_entities (not legacy people_places).
    // Scan both the user's message AND the generated reply — names the assistant
    // itself introduces (e.g. from retrieval context) should still get chips.
    const rawDisplayEntities = await resolveMessageEntitiesForDisplay(userId, `${message}\n${answer}`);
    const displayEntities = responseScope.filterEntitiesForPresentation(rawDisplayEntities, scopePlan);
    const characterIds = displayEntities.filter((e) => e.type === 'character').map((e) => e.id);
    const mentionedEntities = displayEntities.map(
      ({
        id,
        name,
        type,
        confidence,
        provenance,
        mentionStatus,
        lifecycleStatus,
        identityStage,
        identityConfidence,
      }) => ({
        id,
        name,
        type,
        confidence,
        provenance,
        mentionStatus,
        lifecycleStatus,
        identityStage,
        identityConfidence,
      }),
    );
    timelineUpdates = buildTimelineUpdateLabels(mentionedEntities);

    // Detect unnamed characters and generate nicknames (fire and forget)
    const { characterNicknameService } = await import('./characterNicknameService');
    characterNicknameService.extractNicknamesFromConversation(userId, message, conversationHistory)
      .then(async (result) => {
        // Create characters with generated nicknames
        for (const newChar of result.newCharacters) {
          try {
            const created = await characterNicknameService.createCharacterWithNickname(userId, newChar);
            if (created) {
              logger.info({ userId, characterId: created.id, nickname: created.name }, 'Created character with auto-generated nickname');
            }
          } catch (error) {
            logger.debug({ error, character: newChar }, 'Failed to create character with nickname');
          }
        }

        // Add nicknames to existing characters
        for (const mapping of result.nicknameMappings) {
          try {
            await characterNicknameService.addNicknameToCharacter(userId, mapping.characterId, mapping.nickname);
          } catch (error) {
            logger.debug({ error, mapping }, 'Failed to add nickname to character');
          }
        }
      })
      .catch(err => {
        logger.debug({ err }, 'Failed to extract nicknames from conversation');
      });

    // Detect memory suggestion (proactive memory capture)
    let memorySuggestion: MemorySuggestion | null = null;
    const memorySuggestionDecision = resolveDecoratorPlan(message).shouldRun('memory_suggestion');
    if (!memorySuggestionDecision.run) {
      recordSkippedOperation('memory_suggestion');
    } else {
      try {
        memorySuggestion = await this.detectMemorySuggestion(userId, message);
      } catch (error) {
        logger.debug({ error }, 'Failed to detect memory suggestion, continuing');
      }
    }

    // Detect groups in conversation (fire-and-forget). Routes through the
    // candidate service, which detects, dedups, and upserts review candidates.
    import('./groupCandidateService').then(({ groupCandidateService }) => {
      const conversationTexts = conversationHistory.map(m => m.content);
      void groupCandidateService
        .processChatMessage(userId, message, undefined, conversationTexts)
        .catch(err => logger.debug({ err, userId }, 'Group detection failed'));
    }).catch(err => {
      logger.debug({ err }, 'Failed to import group candidate service');
    });

    // Ingest message with entity context (fire-and-forget)
    if (entityContext) {
      this.ingestMessageWithContext(userId, message, conversationHistory, entityContext).catch(err => {
        logger.warn({ err, userId, entityContext }, 'Failed to ingest message with entity context (non-blocking)');
      });
    }

    const meaning = entryId
      ? await resolveMeaningForPlanner({
          userId,
          messageId: entryId,
          text: message,
          threadId: sessionId,
        }).catch(() => null)
      : null;
    const ontologyActions = meaning ? buildActionsFromMeaning(meaning) : [];
    const suggestedActions = buildSuggestedActions({
      message,
      sources,
      mentionedEntities,
      timelineUpdates,
      memorySuggestion,
      disambiguationPrompt: null,
      ontologyActions,
    });

    return {
      answer,
      entryId,
      messageId,
      sessionId,
      characterIds,
      activePersona: personaBlend?.primary || 'therapist',
      mentionedEntities: mentionedEntities.length > 0 ? mentionedEntities : undefined,
      connections,
      continuityWarnings,
      timelineUpdates,
      strategicGuidance: strategicGuidance || undefined,
      extractedDates,
      sources: sources.slice(0, 10),
      citations,
      compositionPlan: (ragPacket as { compositionPlan?: CompositionPlan }).compositionPlan,
      compositionQuality,
      memorySuggestion: memorySuggestion || undefined,
      suggestedActions,
    };
  }

  private async getStrategicGuidance(userId: string, message: string): Promise<string | null> {
    return _getStrategicGuidance(userId, message);
  }

  /**
   * Detect memory-worthy content and create suggestion
   * Proactive memory capture - better than ChatGPT
   */
  private async detectMemorySuggestion(
    userId: string,
    message: string
  ): Promise<MemorySuggestion | null> {
    return _detectMemorySuggestion(userId, message);
  }

  /**
   * Helper: Get or create a chat session for the user
   */
  private async getOrCreateChatSession(userId: string): Promise<string> {
    return _getOrCreateChatSession(userId);
  }

  /**
   * Persist a standalone block of user text (e.g. the onboarding narrative) as a
   * message and enqueue it through the durable ingestion pipeline, so it populates
   * every book (people→characters, organizations, places, skills, projects, …)
   * exactly the way chat does. Returns the message id, or null on failure.
   */
  async ingestStandaloneText(
    userId: string,
    text: string,
    opts?: { source?: string; priority?: JobPriority; occurredAt?: string },
  ): Promise<string | null> {
    const content = text?.trim();
    if (!content) return null;
    try {
      const sessionId = await this.getOrCreateChatSession(userId);
      const occurredAt =
        opts?.occurredAt && Number.isFinite(Date.parse(opts.occurredAt))
          ? new Date(opts.occurredAt).toISOString()
          : undefined;
      const { data, error } = await supabaseAdmin
        .from('chat_messages')
        .insert({
          user_id: userId,
          session_id: sessionId,
          role: 'user',
          content,
          metadata: {
            source: opts?.source ?? 'standalone',
            // Occurrence stays distinct from recorded/imported time.
            ...(occurredAt
              ? { occurredAt, sourceCreatedAt: occurredAt, importedAt: new Date().toISOString() }
              : {}),
          },
        })
        .select('id')
        .single();
      if (error || !data?.id) {
        logger.warn({ err: error, userId }, 'ingestStandaloneText: message persist failed');
        return null;
      }
      ingestionQueue.enqueue(
        { userId, chatMessageId: data.id, sessionId, conversationHistory: [], force: false },
        opts?.priority ?? 'NORMAL',
      );
      return data.id;
    } catch (err) {
      logger.warn({ err, userId }, 'ingestStandaloneText failed');
      return null;
    }
  }

  /**
   * Lightweight gate: does the message look like a Soul Profile correction/refinement?
   * Used to decide whether to await refinement (and possibly inject clarification) or fire-and-forget.
   */
  private mightBeRefinement(message: string): boolean {
    return _mightBeRefinement(message);
  }

  /**
   * Helper: Get recent insights from essence profile for refinement context
   */
  private getRecentInsights(profile: any): Array<{ id: string; category: string; text: string; confidence: number }> {
    return _getRecentInsights(profile);
  }

  /**
   * Ingest message with entity context (fire-and-forget)
   */
  private async ingestMessageWithContext(
    userId: string,
    message: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    entityContext: { type: 'CHARACTER' | 'LOCATION' | 'PERCEPTION' | 'MEMORY' | 'ENTITY' | 'GOSSIP' | 'ROMANTIC_RELATIONSHIP'; id: string }
  ): Promise<void> {
    return _ingestMessageWithContext(userId, message, conversationHistory, entityContext);
  }
}

export const omegaChatService = new OmegaChatService();
