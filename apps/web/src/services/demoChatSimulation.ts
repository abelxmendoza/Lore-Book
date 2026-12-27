import type { ChatFocus } from '../types/chatFocus';
import { shouldSimulateChat, shouldUseMockData } from '../hooks/useShouldUseMockData';
import { getDemoFocusResponse, streamDemoFocusReply } from '../lib/demoFocusChat';
import {
  getGuestLoreSnapshot,
  type GuestLoreUpdates,
} from './guestLoreStore';
import { deriveTitleFromFirstUserMessage } from '../features/chat/utils/threadTitleUtils';
import type { Message } from '../features/chat/message/ChatMessage';
import type { ChatThread } from '../features/chat/hooks/useChatThreads';
import { emitDemoEffect, demoEffectMessage, type DemoEffectKind } from './demoMutationEffects';
import { dispatchStoryDataUpdated } from '../lib/storyRefresh';
import {
  compileChatLoreContext,
  deriveChatThreadSubtitle,
  toMessageMentionedEntities,
} from '../lib/chatLoreContext';
import { DEMO_ENTITY_FALLBACKS } from '../lib/demoEntityFallbacks';
import { getLoreEntity, loreKindForChip } from '../lib/loreEntities';
import { CONVERSATION_SCENARIOS } from '../lib/storyForge/conversationScenarios';
import { scenariosToDemoThreads } from '../lib/storyForge/scenarioToDemoThread';
import { maybeNotedSignatureResponse, shouldShowNotedLeadIn } from '../lib/notedSignature';

export type DemoChatLoadingStage =
  | 'analyzing'
  | 'searching'
  | 'connecting'
  | 'reasoning'
  | 'generating';

export type DemoChatSendResult = {
  content: string;
  /** Occasional themed "Noted." lead-in on a normal demo reply. */
  notedLeadIn?: boolean;
  mentionedEntities?: Message['mentionedEntities'];
  connections?: string[];
  timelineUpdates?: string[];
  modeDecision?: Message['modeDecision'];
  subtitle?: string;
  dominantEntities?: string[];
  loreUpdates?: GuestLoreUpdates;
  creationOutcomes?: Message['creationOutcomes'];
  creationOutcomeSummary?: Message['creationOutcomeSummary'];
};

export type ChatSimulationMode = 'demo' | 'guest';

const DEMO_KNOWN_ENTITIES = DEMO_ENTITY_FALLBACKS;

function detectEntities(text: string): NonNullable<Message['mentionedEntities']> {
  const ctx = compileChatLoreContext(text, { fallbackEntities: DEMO_KNOWN_ENTITIES });
  return toMessageMentionedEntities(ctx.entities);
}

const STAGE_DELAYS: Array<{ stage: DemoChatLoadingStage; progress: number; ms: number }> = [
  { stage: 'analyzing', progress: 18, ms: 420 },
  { stage: 'searching', progress: 38, ms: 520 },
  { stage: 'connecting', progress: 58, ms: 480 },
  { stage: 'reasoning', progress: 74, ms: 440 },
  { stage: 'generating', progress: 88, ms: 360 },
];

/** Demo-only surfaces (seed threads, etc.) — not blank guest mode. */
export function isDemoChatMockup(): boolean {
  return shouldUseMockData();
}

/** Guest + demo chat — never hits OpenAI. */
export function isSimulatedChatRuntime(): boolean {
  return shouldSimulateChat();
}

export function createDemoSeedThreads(): ChatThread[] {
  return scenariosToDemoThreads(CONVERSATION_SCENARIOS);
}

/** Seed demo threads when guest demo storage is empty. */
export function seedDemoChatThreadsIfEmpty(threads: ChatThread[]): ChatThread[] {
  if (!isDemoChatMockup() || threads.length > 0) return threads;
  return createDemoSeedThreads();
}

function deriveDemoSubtitle(message: string): string {
  return deriveChatThreadSubtitle(message);
}

export function deriveDemoThreadMeta(messages: Message[]): {
  subtitle?: string;
  dominantEntities?: string[];
} {
  const recent = messages.slice(-6);
  const text = recent.map((m) => m.content).join(' ');
  const entities = detectEntities(text);
  return {
    subtitle: deriveDemoSubtitle(text),
    dominantEntities: entities.slice(0, 3).map((e) => e.name),
  };
}

function simulationLabel(mode: ChatSimulationMode): string {
  return mode === 'guest' ? 'Guest preview — simulated response' : 'Demo mode — simulated response';
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function entityConnectionLabel(entity: {
  name: string;
  type: import('../types/certifiedEntity').CertifiedEntityType;
  characterVariant?: import('../types/certifiedEntity').CharacterVariant;
  loreKind?: import('../lib/loreEntities').LoreEntityKind;
}): string {
  const kind = loreKindForChip(entity);
  const def = getLoreEntity(kind);
  return `${def.shortLabel} · ${entity.name}`;
}

function timelineLabelForEntity(entity: {
  name: string;
  type: import('../types/certifiedEntity').CertifiedEntityType;
  characterVariant?: import('../types/certifiedEntity').CharacterVariant;
  loreKind?: import('../lib/loreEntities').LoreEntityKind;
}): string {
  const kind = loreKindForChip(entity);
  const icon =
    kind === 'person' || kind === 'relationship'
      ? '👤'
      : kind === 'place'
        ? '📍'
        : kind === 'skill'
          ? '⚡'
          : kind === 'project'
            ? '📦'
            : kind === 'event'
              ? '📅'
              : kind === 'organization' || kind === 'group'
                ? '🏢'
                : '📓';
  return `${icon} Linked ${entity.name} (${getLoreEntity(kind).shortLabel})`;
}

function demoEffectForEntity(entity: {
  type: import('../types/certifiedEntity').CertifiedEntityType;
  characterVariant?: import('../types/certifiedEntity').CharacterVariant;
  loreKind?: import('../lib/loreEntities').LoreEntityKind;
}): DemoEffectKind {
  const kind = loreKindForChip(entity);
  if (kind === 'place') return 'location_added';
  if (kind === 'skill') return 'skill_added';
  if (kind === 'group' || kind === 'organization') return 'group_added';
  return 'character_saved';
}

function snapshotFallbackEntities(guestId?: string): typeof DEMO_ENTITY_FALLBACKS {
  if (!guestId) return [];
  const snapshot = getGuestLoreSnapshot(guestId);
  return [
    ...snapshot.characters.map((c) => ({
      pattern: new RegExp(`\\b${escapeRegex(c.name)}\\b`, 'i'),
      id: c.id,
      name: c.name,
      type: 'character' as const,
    })),
    ...snapshot.locations.map((l) => ({
      pattern: new RegExp(`\\b${escapeRegex(l.name)}\\b`, 'i'),
      id: l.id,
      name: l.name,
      type: 'location' as const,
    })),
  ];
}

/** Lexical guest-lore extraction — no LLM. */
export function extractSimulatedGuestLore(
  message: string,
  guestId?: string,
): GuestLoreUpdates {
  const snapshot = guestId ? getGuestLoreSnapshot(guestId) : { characters: [], entries: [], locations: [] };
  const lore = compileChatLoreContext(message, {
    fallbackEntities: snapshotFallbackEntities(guestId),
  });

  const characters = lore.entities
    .filter((e) => e.type === 'character')
    .map((e) => ({
      name: e.name,
      summary: `Mentioned in chat: ${message.slice(0, 120)}`,
    }));

  const locations = lore.entities
    .filter((e) => e.type === 'location')
    .map((e) => ({
      name: e.name,
      summary: `Mentioned in chat`,
    }));

  const mentionedEntities = [
    ...characters.map((c) => ({
      id: snapshot.characters.find((s) => s.name.toLowerCase() === c.name.toLowerCase())?.id ?? c.name,
      name: c.name,
      type: 'character' as const,
    })),
    ...locations.map((l) => ({
      id: snapshot.locations.find((s) => s.name.toLowerCase() === l.name.toLowerCase())?.id ?? l.name,
      name: l.name,
      type: 'location' as const,
    })),
  ];

  return {
    characters,
    locations,
    entries: message.trim()
      ? [{ content: message.trim(), summary: message.trim().slice(0, 120) }]
      : [],
    mentionedEntities,
  };
}

function buildGenericDemoResponse(
  message: string,
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
  mode: ChatSimulationMode = 'demo',
  guestId?: string,
): DemoChatSendResult {
  const fallbacks = mode === 'demo' ? DEMO_KNOWN_ENTITIES : snapshotFallbackEntities(guestId);
  const noted = maybeNotedSignatureResponse({ message, conversationHistory });
  if (noted) {
    const lore = compileChatLoreContext(message, { fallbackEntities: fallbacks });
    const entities = lore.entities;
    return {
      content: `*(${simulationLabel(mode)})*\n\n${noted}`,
      mentionedEntities: entities.length > 0 ? toMessageMentionedEntities(entities) : undefined,
      connections: entities.length > 0 ? [`Logged ${entities.map((e) => e.name).join(', ')}`] : ['Logged to your story'],
      timelineUpdates: ['📅 Entry captured'],
      modeDecision: { mode: 'ACTION_LOG', confidence: 0.95, reasoning: 'Signature acknowledgment' },
      subtitle: deriveDemoSubtitle(message),
      dominantEntities: entities.slice(0, 3).map((e) => e.name),
    };
  }

  const lower = message.toLowerCase();
  const lore = compileChatLoreContext(message, { fallbackEntities: fallbacks });
  const entities = lore.entities;
  const names = entities.map((e) => e.name);
  const creationOutcomes: Message['creationOutcomes'] = entities.map((entity) => ({
    mention: entity.name,
    action: 'merge',
    entityId: entity.id,
    entityName: entity.name,
    reason: `Type-aware ${getLoreEntity(loreKindForChip(entity)).shortLabel.toLowerCase()} match; available for correction before persistence.`,
    authority: 'core',
  }));
  const entityLine =
    names.length > 0
      ? `The people and places I’m holding in context are **${names.join('**, **')}**.`
      : 'I’m listening for what happened, how it affected you, and what feels unresolved—not only the facts.';

  const ontologyLine =
    lore.ontologyHits.length > 0
      ? `\n\n_Lexical signals: ${lore.ontologyHits.slice(0, 4).map((h) => `${h.name} (${h.category})`).join(', ')}${lore.ontologyHits.length > 4 ? '…' : ''}_`
      : '';
  const relationshipLine =
    lore.relationshipHints.length > 0
      ? `\n_Relationship hints: ${lore.relationshipHints.slice(0, 3).join(', ')}_`
      : '';
  const priorLine =
    lore.priorMentionedNames.length > 0
      ? `\n_Thread memory: ${lore.priorMentionedNames.slice(0, 4).join(', ')}_`
      : '';

  let body: string;
  if (/remember|recall|what do you know|what did i/.test(lower)) {
    if (mode === 'guest') {
      // Honest guest recall: read back only what this browser session stored.
      const snapshot = guestId
        ? getGuestLoreSnapshot(guestId)
        : { characters: [], entries: [], locations: [] };
      const people = snapshot.characters.map((c) => c.name);
      const places = snapshot.locations.map((l) => l.name);
      const recent = snapshot.entries.slice(-3).map((e) => `- ${e.summary || e.content.slice(0, 120)}`);
      body =
        snapshot.entries.length === 0 && people.length === 0 && places.length === 0
          ? 'This guest preview has nothing stored yet — it only remembers what you share in this browser session, and replies are simulated. Tell me something first, then ask again, or create a free account for live AI memory.'
          : [
              'From this guest session in your browser (simulated preview, not live AI):',
              people.length ? `People spotted: ${people.join(', ')}.` : null,
              places.length ? `Places spotted: ${places.join(', ')}.` : null,
              recent.length ? `Recent entries:\n${recent.join('\n')}` : null,
              'Name/place spotting here is basic and can be wrong — check Characters. A free account unlocks live AI recall.',
            ]
              .filter(Boolean)
              .join('\n\n');
    } else {
      body =
        "Here is the thread I’m hearing from what you shared—not just a list of facts, but the part that may still matter now.\n\n" +
        entityLine;
    }
  } else if (/villain|character|who is|tell me about/.test(lower)) {
    body =
      entityLine +
      '\n\nWhat feels most important about this person: what they did, how you feel around them, or the pattern they bring out in you?';
  } else if (/log this|save this|remember this|journal/.test(lower)) {
    body =
      'I’ve got the event. Before we move on, the part worth holding onto may be what it changed for you—or what you wish you had done differently.\n\n' +
      entityLine +
      '\n\nWhat meaning do you want your future self to remember with it?';
  } else if (/feel|felt|anxious|excited|overwhelmed|happy|sad|stress/.test(lower)) {
    body =
      "That feeling deserves more than a label. Sometimes the useful question is what the emotion was trying to protect, ask for, or warn you about.\n\n" +
      entityLine +
      '\n\nWhat happened just before the feeling became strongest?';
  } else {
    body =
      mode === 'guest'
        ? "There is probably more underneath that than the event itself—what you hoped would happen, what surprised you, or what you are still carrying now.\n\n" +
          entityLine +
          '\n\nWhat part keeps replaying in your mind?'
        : "There is probably more underneath that than the event itself—what you hoped would happen, what surprised you, or what you are still carrying now.\n\n" +
          entityLine +
          '\n\nWhat part keeps replaying in your mind?';
  }

  const timelineUpdates =
    entities.length > 0
      ? entities.slice(0, 3).map(timelineLabelForEntity)
      : ['📅 Conversation logged to your demo timeline'];

  const loreUpdates = mode === 'guest' ? extractSimulatedGuestLore(message, guestId) : undefined;
  const notedLeadIn = shouldShowNotedLeadIn({ message, conversationHistory });
  const lead = notedLeadIn ? 'Noted.\n\n' : '';

  return {
    content: `${lead}*(${simulationLabel(mode)})*\n\n${body}${ontologyLine}${relationshipLine}${priorLine}`,
    notedLeadIn: notedLeadIn || undefined,
    mentionedEntities: entities.length > 0 ? toMessageMentionedEntities(entities) : undefined,
    connections:
      entities.length > 0
        ? entities.slice(0, 4).map(entityConnectionLabel)
        : ['Added to your running conversation context'],
    timelineUpdates,
    modeDecision: { mode: 'SUPPORTIVE', confidence: 0.92, reasoning: `${mode} simulation — supportive reflection` },
    subtitle: deriveDemoSubtitle(message),
    dominantEntities: names.slice(0, 3),
    loreUpdates,
    creationOutcomes: creationOutcomes.length > 0 ? creationOutcomes : undefined,
    creationOutcomeSummary:
      creationOutcomes.length > 0
        ? `${creationOutcomes.length} typed ${creationOutcomes.length === 1 ? 'entity' : 'entities'} resolved with correction controls.`
        : undefined,
  };
}

export function buildDemoChatResponse(
  message: string,
  chatFocus?: ChatFocus,
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
  mode: ChatSimulationMode = 'demo',
  guestId?: string,
): DemoChatSendResult {
  if (chatFocus) {
    const content = getDemoFocusResponse(message, chatFocus);
    const isPerceptionFocus = chatFocus.entityType === 'perception';
    // Message.mentionedEntities[].type only supports this subset of
    // ChatFocusEntityType; pass focus types through unchanged when possible
    // instead of re-guessing, so e.g. an 'event' focus doesn't get relabeled
    // as 'character' in the chat transcript.
    const CHIP_COMPATIBLE_ENTITY_TYPES = new Set(['character', 'location', 'organization', 'skill', 'event']);
    const entityType = CHIP_COMPATIBLE_ENTITY_TYPES.has(chatFocus.entityType)
      ? (chatFocus.entityType as 'character' | 'location' | 'organization' | 'skill' | 'event')
      : 'character';
    return {
      content: `*(${simulationLabel(mode)})*\n\n${content}`,
      mentionedEntities: isPerceptionFocus
        ? undefined
        : [
            {
              id: chatFocus.entityId,
              name: chatFocus.entityName,
              type: entityType,
              mentionStatus: 'confirmed',
            },
          ],
      connections: [`Focused on ${chatFocus.entityName} from ${chatFocus.sourceLabel}`],
      timelineUpdates: [`📅 Deepened ${chatFocus.entityName} focus thread`],
      modeDecision: { mode: 'SOCIAL_FOCUS', confidence: 0.95, reasoning: 'Demo focus chat simulation' },
      subtitle: chatFocus.sourceLabel,
      dominantEntities: [chatFocus.entityName],
      loreUpdates: mode === 'guest' ? extractSimulatedGuestLore(message, guestId) : undefined,
      creationOutcomes: isPerceptionFocus
        ? undefined
        : [{
            mention: chatFocus.entityName,
            action: 'merge',
            entityId: chatFocus.entityId,
            entityName: chatFocus.entityName,
            reason: `Linked from ${chatFocus.sourceLabel}; available for correction.`,
            authority: 'core',
          }],
      creationOutcomeSummary: isPerceptionFocus
        ? undefined
        : 'Focused entity linked with provenance and correction controls.',
    };
  }
  return buildGenericDemoResponse(message, conversationHistory, mode, guestId);
}

export async function runDemoLoadingStages(
  onStage: (stage: DemoChatLoadingStage, progress: number) => void,
): Promise<void> {
  for (const step of STAGE_DELAYS) {
    onStage(step.stage, step.progress);
    await sleep(step.ms);
  }
  onStage('generating', 100);
}

export async function simulateDemoChatSend(options: {
  message: string;
  chatFocus?: ChatFocus;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  mode?: ChatSimulationMode;
  guestId?: string;
  onStage?: (stage: DemoChatLoadingStage, progress: number) => void;
  onChunk: (chunk: string) => void;
}): Promise<DemoChatSendResult> {
  const mode = options.mode ?? (shouldUseMockData() ? 'demo' : 'guest');

  if (options.onStage) {
    await runDemoLoadingStages(options.onStage);
  }

  const result = buildDemoChatResponse(
    options.message,
    options.chatFocus,
    options.conversationHistory,
    mode,
    options.guestId,
  );
  // Keep the preview readable: it should feel conversational, not like a log dump.
  await streamDemoFocusReply(result.content, options.onChunk, { chunkSize: 9, delayMs: 42 });

  const primaryEntity = result.mentionedEntities?.[0];
  if (primaryEntity) {
    const effectKind = demoEffectForEntity(primaryEntity);
    emitDemoEffect({
      kind: effectKind,
      ...demoEffectMessage(effectKind, primaryEntity.name),
      showToast: false,
    });
  }

  dispatchStoryDataUpdated({
    scopes: ['characters', 'timeline', 'story'],
    delayMs: 800,
  });

  return result;
}

export function deriveDemoThreadTitle(firstUserMessage: string): string {
  return deriveTitleFromFirstUserMessage(firstUserMessage);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
