import type { LoreReadinessEvaluateRequest, LoreReadinessEvaluation } from './types';
import { loreReadinessService } from './loreReadinessService';
import { constraintsForForm, isBiographyForm } from '../biographyGeneration/lorebookForm';
import type { BiographyForm } from '../biographyGeneration/types';

export type CompileGateMode = 'ready' | 'soft_blocked' | 'hard_blocked';

export type CompileGateResult = {
  allowed: boolean;
  mode: CompileGateMode;
  canForce: boolean;
  evaluation: LoreReadinessEvaluation;
  message: string;
  warning?: string;
};

const DEFAULT_SOFT_GATE_PROGRESS = 0.45;

function resolveForm(request: LoreReadinessEvaluateRequest): BiographyForm {
  if (isBiographyForm(request.form)) return request.form;
  if (isBiographyForm(request.spec?.form)) return request.spec.form;
  return 'book';
}

export async function checkCompileGate(
  userId: string,
  request: LoreReadinessEvaluateRequest,
  options?: { force?: boolean }
): Promise<CompileGateResult> {
  const evaluation = await loreReadinessService.evaluate(userId, request);
  const force = options?.force === true;
  const form = resolveForm(request);
  const constraints = constraintsForForm(form);
  const softProgress = constraints.softProgress ?? DEFAULT_SOFT_GATE_PROGRESS;

  // Form-aware atom floor: vignette/chapter/short_book can compile below full topic readiness.
  if (evaluation.atomCount >= constraints.minAtoms) {
    const fullyReady = evaluation.canGenerate;
    const formReady =
      form === 'book' || form === 'epic'
        ? fullyReady
        : evaluation.progress >= softProgress || evaluation.atomCount >= constraints.minAtoms;

    if (fullyReady || formReady) {
      return {
        allowed: true,
        mode: fullyReady ? 'ready' : 'soft_blocked',
        canForce: !fullyReady,
        evaluation,
        message: fullyReady
          ? 'Ready to compile'
          : `Ready to compile a ${form.replace('_', ' ')} with available knowledge`,
        warning: fullyReady
          ? undefined
          : `Compiling as ${form.replace('_', ' ')} — add more stories to unlock a fuller LoreBook.`,
      };
    }
  }

  if (evaluation.canGenerate) {
    return {
      allowed: true,
      mode: 'ready',
      canForce: false,
      evaluation,
      message: 'Ready to compile',
    };
  }

  if (evaluation.progress >= softProgress) {
    if (force) {
      return {
        allowed: true,
        mode: 'soft_blocked',
        canForce: true,
        evaluation,
        message: 'Compiling with partial knowledge',
        warning: `This book is ${Math.round(evaluation.progress * 100)}% ready — output may feel thin. ${evaluation.suggestions[0] ?? ''}`.trim(),
      };
    }
    return {
      allowed: false,
      mode: 'soft_blocked',
      canForce: true,
      evaluation,
      message: `Not fully ready (${Math.round(evaluation.progress * 100)}%). Pass force=true to compile a thinner book, or choose a smaller form (vignette/chapter).`,
    };
  }

  if (force) {
    return {
      allowed: true,
      mode: 'hard_blocked',
      canForce: true,
      evaluation,
      message: 'Force-compiling with insufficient knowledge',
      warning: evaluation.suggestions[0] ?? 'Add more stories before compiling for best results.',
    };
  }

  return {
    allowed: false,
    mode: 'hard_blocked',
    canForce: true,
    evaluation,
    message:
      evaluation.suggestions[0] ??
      `Not enough knowledge to compile this ${form.replace('_', ' ')} yet.`,
  };
}

export type QuestPrompt = {
  id: string;
  topicId: string;
  label: string;
  prompt: string;
  progress: number;
  /** Memories (entries) already counted toward this topic — chips show counts, not %. */
  memoryCount: number;
  /** Memories still needed to reach the topic's entry floor (0 when met). */
  memoriesNeeded: number;
};

/**
 * Real memory count for a quest chip, derived from the same summary the
 * gaps page reads — never above the topic's own memory (atom) count or
 * the user's total memories, however inflated a stored entry count is.
 */
export function questMemoryCount(
  summary: Awaited<ReturnType<typeof loreReadinessService.getSummary>>,
  topic: Awaited<ReturnType<typeof loreReadinessService.getSummary>>['topics'][number]
): { memoryCount: number; memoriesNeeded: number } {
  const bounds = [topic.entryCount, topic.atomCount];
  if (summary.stats.totalNarrativeAtoms > 0) bounds.push(summary.stats.totalNarrativeAtoms);
  const memoryCount = Math.max(0, Math.min(...bounds));
  return {
    memoryCount,
    memoriesNeeded: Math.max(0, topic.topic.minEntries - memoryCount),
  };
}

export function evaluationToQuestPrompts(
  summary: Awaited<ReturnType<typeof loreReadinessService.getSummary>>
): QuestPrompt[] {
  const building = summary.topics
    .filter((t) => !t.canGenerate && t.progress >= 0.2)
    .sort((a, b) => b.progress - a.progress || a.atomsNeeded - b.atomsNeeded);

  const quests: QuestPrompt[] = [];

  for (const topic of building) {
    // Skip gaps whose floor is already met, and derive the shortfall in
    // the prompt from the topic's current counts — a stored suggestion
    // can carry a stale number that contradicts the chip's own
    // "memories so far / more to unlock" counts.
    const gap =
      topic.gaps?.find((g) => g.severity === 'blocker' && gapShortfall(topic, g) > 0) ??
      topic.gaps?.find((g) => gapShortfall(topic, g) > 0);
    if (!gap?.suggestion) continue;
    quests.push({
      id: `${topic.topic.id}-${gap.id}`,
      topicId: topic.topic.id,
      label: topic.topic.label,
      prompt: gapPromptForTopic(topic, gap),
      progress: topic.progress,
      ...questMemoryCount(summary, topic),
    });
    if (quests.length >= 3) break;
  }

  if (quests.length === 0) {
    const nearest = summary.topics
      .filter((t) => !t.canGenerate && t.progress > 0)
      .sort((a, b) => b.progress - a.progress)[0];
    if (nearest) {
      quests.push({
        id: `${nearest.topic.id}-default`,
        topicId: nearest.topic.id,
        label: nearest.topic.label,
        prompt: `Tell me more about ${nearest.topic.label.toLowerCase()} — a specific moment that shaped you.`,
        progress: nearest.progress,
        ...questMemoryCount(summary, nearest),
      });
    }
  }

  return quests;
}

type QuestTopic = Awaited<ReturnType<typeof loreReadinessService.getSummary>>['topics'][number];
type QuestGap = NonNullable<QuestTopic['gaps']>[number];

/** Current shortfall for a gap; non-count gaps keep their stored shape. */
export function gapShortfall(topic: QuestTopic, gap: QuestGap): number {
  if (gap.id === 'atoms') return Math.max(0, topic.atomsNeeded);
  if (gap.id === 'entries') return Math.max(0, topic.entriesNeeded);
  if (typeof gap.required === 'number' && typeof gap.current === 'number') {
    return Math.max(0, gap.required - gap.current);
  }
  return 1;
}

export function gapPromptForTopic(topic: QuestTopic, gap: QuestGap): string {
  const needed = gapShortfall(topic, gap);
  if (gap.id === 'atoms' && needed > 0) {
    return `Share ${needed} more ${needed === 1 ? 'story' : 'stories'} about ${topic.topic.label.toLowerCase()} — can you walk me through one?`;
  }
  if (gap.id === 'entries' && needed > 0) {
    return `Add ${needed} more journal or chat ${needed === 1 ? 'episode' : 'episodes'} for ${topic.topic.label.toLowerCase()} — can you walk me through one?`;
  }
  return gapPromptToChatPrompt(gap.suggestion ?? '', topic.topic.label);
}

function gapPromptToChatPrompt(suggestion: string, topicLabel: string): string {
  if (suggestion.length > 20 && suggestion.length < 160) {
    return suggestion.endsWith('.') ? `${suggestion.slice(0, -1)} — can you walk me through one?` : suggestion;
  }
  return `I'd like to explore my ${topicLabel.toLowerCase()} — ask me about a moment that mattered.`;
}

export async function getQuestPrompts(userId: string) {
  const summary = await loreReadinessService.getSummary(userId);
  return evaluationToQuestPrompts(summary);
}
