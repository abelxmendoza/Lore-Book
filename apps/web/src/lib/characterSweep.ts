import { fetchJson } from './api';

/**
 * Character confirm queue — Wisp 👻 proposes character-graph fixes
 * (retype, merge, archive junk, relationship signals, aliases, subtitles)
 * and the owner confirms each one with a tap. Nothing here auto-applies:
 * every mutation is an explicit approve / reject / edit decision, and the
 * last decision can be undone.
 *
 * Server contract:
 *   GET  /api/entities/sweep/proposals
 *        -> { success: true, proposals: SweepProposal[] }
 *   POST /api/entities/sweep/decide { proposalId, decision, editedValue? }
 *        -> { success: true, proposalId, decision }
 *   POST /api/entities/sweep/undo { proposalId }
 *        -> { success: true, proposalId }
 */

export type SweepDecision = 'approve' | 'reject' | 'edit';

export interface SweepEditable {
  /** Field the edit changes, e.g. "type", "relationshipSignal", "subtitle". */
  field: string;
  /** Current / proposed value shown pre-filled in the edit control. */
  value: string;
  /** When present, the edit control is a select over these values. */
  options?: string[];
}

/** What approving applies, as the server will execute it. */
export type SweepAction =
  | { type: 'retype'; fromType: string; toType: string }
  | {
      type: 'merge_duplicate';
      keepEntityId: string;
      keepEntityName: string;
      keepType: string;
      archiveEntityId: string;
      transferAliases: string[];
    }
  | { type: 'archive_junk'; archiveEntityId: string }
  | { type: 'relationship_signal'; signal: string }
  | { type: 'subtitle'; subtitle: string; previousSubtitle: string | null }
  | { type: string; [key: string]: unknown };

export interface SweepProposal {
  id: string;
  /** 'high' = structural/mechanical, bulk-eligible. 'review' = truth judgment, manual only. */
  confidence?: 'high' | 'review';
  confidenceReason?: string;
  /** "retype" | "merge_duplicate" | "archive_junk" | "relationship_signal" | "subtitle". */
  kind: string;
  entityId: string;
  entityName: string;
  /** The one-tap question, e.g. "Is AnySignal your employer, not a person?" */
  question: string;
  /** Why Wisp is asking. */
  reason: string;
  /** Optional supporting quote / mention summary. */
  evidence?: string;
  action: SweepAction;
  editable?: SweepEditable;
}

export interface SweepGroupSummary {
  kind: string;
  total: number;
  obvious: number;
  review: number;
}

export interface SweepSummary {
  total: number;
  obvious: number;
  review: number;
  groups: SweepGroupSummary[];
}

export interface SweepProposalsResponse {
  success: boolean;
  proposals: SweepProposal[];
  summary?: SweepSummary;
}

export interface SweepBatchResponse {
  success: boolean;
  batchId: string;
  applied: string[];
  skipped: Array<{ proposalId: string; reason: string }>;
  remaining: SweepSummary;
}

export interface SweepDecideResponse {
  success: boolean;
  proposalId: string;
  decision: SweepDecision;
}

export interface SweepUndoResponse {
  success: boolean;
  proposalId: string;
}

/** A decision the owner just made, kept so it can be undone. */
export interface LastSweepDecision {
  proposal: SweepProposal;
  decision: SweepDecision;
  /** Queue index the proposal sat at, so undo returns to the same card. */
  index: number;
  editedValue?: string;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in characterSweep.test.ts)
// ---------------------------------------------------------------------------

/** "3 of 12" — 1-based position of the current card, clamped to the queue. */
export function queueProgressLabel(index: number, total: number): string {
  if (total <= 0) return '0 of 0';
  const position = Math.min(Math.max(index + 1, 1), total);
  return `${position} of ${total}`;
}

/** Header copy: "Wisp found 1 thing to confirm" / "…12 things…". */
export function sweepHeaderLabel(remaining: number): string {
  if (remaining <= 0) return 'Wisp has nothing to confirm';
  return remaining === 1
    ? 'Wisp found 1 thing to confirm'
    : `Wisp found ${remaining} things to confirm`;
}

const KIND_LABELS: Record<string, string> = {
  retype: 'Wrong type',
  'merge-duplicate': 'Possible duplicate',
  merge: 'Possible duplicate',
  duplicate: 'Possible duplicate',
  'archive-junk': 'Junk card',
  archive: 'Junk card',
  junk: 'Junk card',
  'relationship-signal': 'Relationship',
  relationship: 'Relationship',
  alias: 'Alias check',
  subtitle: 'Subtitle',
  rename: 'Name check',
};

const KIND_ICONS: Record<string, string> = {
  retype: '⇄',
  'merge-duplicate': '⧉',
  merge: '⧉',
  duplicate: '⧉',
  'archive-junk': '🗄',
  archive: '🗄',
  junk: '🗄',
  'relationship-signal': '♥',
  relationship: '♥',
  alias: '🏷',
  subtitle: '✎',
  rename: '✎',
};

/** Human label for a proposal kind; unknown kinds are title-cased, never hidden. */
export function kindLabel(kind: string): string {
  const known = KIND_LABELS[kind.replace(/_/g, '-')];
  if (known) return known;
  const words = kind.replace(/[-_]+/g, ' ').trim();
  if (!words) return 'Confirm';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Small glyph shown beside the kind label. */
export function kindIconText(kind: string): string {
  return KIND_ICONS[kind.replace(/_/g, '-')] ?? '👻';
}

/** Plain-words "if you approve" line derived from the server action. */
export function actionSummary(proposal: SweepProposal): string {
  const { action, entityName } = proposal;
  switch (action.type) {
    case 'retype':
      return `Retype ${entityName} from ${(action as { fromType: string }).fromType} to ${(action as { toType: string }).toType}.`;
    case 'merge_duplicate':
      return `Merge into ${(action as { keepEntityName: string }).keepEntityName} and archive this duplicate.`;
    case 'archive_junk':
      return `Archive ${entityName} — hidden from connected AIs, restorable in-app, never deleted.`;
    case 'relationship_signal':
      return `Mark ${entityName} as ${(action as { signal: string }).signal.replace(/_/g, ' ')}.`;
    case 'subtitle':
      return `Set ${entityName}'s subtitle to “${(action as { subtitle: string }).subtitle}”.`;
    default:
      return `Apply Wisp's fix to ${entityName}.`;
  }
}

/**
 * Index to show after deciding the card at `index`. Returns `total` when the
 * queue is finished (the empty / all-confirmed state).
 */
export function nextIndexAfterDecision(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(Math.max(index + 1, 0), total);
}

/** Undo is offered only while a not-yet-undone decision exists and nothing is in flight. */
export function canUndo(lastDecision: LastSweepDecision | null, busy = false): boolean {
  return lastDecision !== null && !busy;
}

/** Horizontal swipe distance (px) that counts as a decision. */
export const SWIPE_THRESHOLD_PX = 80;

/** Swipe right approves, swipe left rejects, short drags decide nothing. */
export function swipeDecision(
  deltaX: number,
  threshold: number = SWIPE_THRESHOLD_PX,
): 'approve' | 'reject' | null {
  if (deltaX >= threshold) return 'approve';
  if (deltaX <= -threshold) return 'reject';
  return null;
}

/** Keyboard shortcuts: → approve, ← reject. Anything else decides nothing. */
export function decisionForKey(key: string): 'approve' | 'reject' | null {
  if (key === 'ArrowRight') return 'approve';
  if (key === 'ArrowLeft') return 'reject';
  return null;
}

/**
 * An edit is submittable when it is non-empty, differs from the proposed
 * value, and (for select edits) is one of the offered options.
 */
export function isEditedValueValid(proposal: SweepProposal, editedValue: string): boolean {
  const editable = proposal.editable;
  if (!editable) return false;
  const value = editedValue.trim();
  if (!value || value === editable.value.trim()) return false;
  if (editable.options?.length && !editable.options.includes(value)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Fetch wrappers — every call is triggered by the owner's tap, never on load
// beyond the initial proposals read.
// ---------------------------------------------------------------------------

export function fetchSweepProposals(): Promise<SweepProposalsResponse> {
  return fetchJson<SweepProposalsResponse>('/api/entities/sweep/proposals', undefined, {
    cache: false,
  });
}

export function decideSweepProposal(
  proposalId: string,
  decision: SweepDecision,
  editedValue?: string,
): Promise<SweepDecideResponse> {
  return fetchJson<SweepDecideResponse>('/api/entities/sweep/decide', {
    method: 'POST',
    body: JSON.stringify({
      proposalId,
      decision,
      ...(decision === 'edit' && editedValue !== undefined ? { editedValue } : {}),
    }),
  });
}

/** Group proposals by kind for summary + grouped manual review. */
export function groupSweepProposals(
  proposals: SweepProposal[],
): Array<{ kind: string; obvious: SweepProposal[]; review: SweepProposal[] }> {
  const groups = new Map<string, { kind: string; obvious: SweepProposal[]; review: SweepProposal[] }>();
  for (const proposal of proposals) {
    const group = groups.get(proposal.kind) ?? { kind: proposal.kind, obvious: [], review: [] };
    (proposal.confidence === 'high' ? group.obvious : group.review).push(proposal);
    groups.set(proposal.kind, group);
  }
  return [...groups.values()];
}

export function summarizeSweep(proposals: SweepProposal[]): SweepSummary {
  const groups = groupSweepProposals(proposals).map((g) => ({
    kind: g.kind,
    total: g.obvious.length + g.review.length,
    obvious: g.obvious.length,
    review: g.review.length,
  }));
  const obvious = groups.reduce((sum, g) => sum + g.obvious, 0);
  return { total: proposals.length, obvious, review: proposals.length - obvious, groups };
}

export function decideSweepBatchObvious(): Promise<SweepBatchResponse> {
  return fetchJson<SweepBatchResponse>('/api/entities/sweep/decide-batch', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function undoSweepBatch(
  batchId: string,
): Promise<{ success: boolean; batchId: string; undone: string[]; failed: string[] }> {
  return fetchJson('/api/entities/sweep/undo-batch', {
    method: 'POST',
    body: JSON.stringify({ batchId }),
  });
}

export function undoSweepDecision(proposalId: string): Promise<SweepUndoResponse> {
  return fetchJson<SweepUndoResponse>('/api/entities/sweep/undo', {
    method: 'POST',
    body: JSON.stringify({ proposalId }),
  });
}

// ---------------------------------------------------------------------------
// Decision history — undo any past decision, not just the last one
// ---------------------------------------------------------------------------

export interface SweepHistoryEntry {
  proposalId: string;
  entityId: string;
  entityName: string;
  table: string;
  kind: string;
  decision: SweepDecision;
  decidedAt: string;
  batchId?: string;
  editedValue?: string;
}

export interface SweepHistoryResponse {
  success: boolean;
  history: SweepHistoryEntry[];
  count: number;
}

/** Newest first, one entry per proposal (server copy wins on ties). */
export function mergeSweepHistory(
  current: SweepHistoryEntry[],
  incoming: SweepHistoryEntry[],
): SweepHistoryEntry[] {
  const byId = new Map<string, SweepHistoryEntry>();
  for (const entry of current) byId.set(entry.proposalId, entry);
  for (const entry of incoming) byId.set(entry.proposalId, entry);
  return [...byId.values()].sort(
    (a, b) =>
      b.decidedAt.localeCompare(a.decidedAt) || a.proposalId.localeCompare(b.proposalId),
  );
}

export function removeSweepHistoryEntry(
  history: SweepHistoryEntry[],
  proposalId: string,
): SweepHistoryEntry[] {
  return history.filter((entry) => entry.proposalId !== proposalId);
}

/** "Approved · Wrong type · Northwind Signal" for a history row. */
export function sweepHistoryLabel(entry: SweepHistoryEntry): string {
  const verb =
    entry.decision === 'approve'
      ? 'Approved'
      : entry.decision === 'reject'
        ? 'Rejected'
        : 'Edited';
  return `${verb} · ${kindLabel(entry.kind)} · ${entry.entityName}`;
}

/** True when history holds an approval whose list reflection can be repaired. */
export function hasRepairableHistory(history: SweepHistoryEntry[]): boolean {
  return history.some(
    (entry) =>
      entry.decision !== 'reject' &&
      ['archive_junk', 'merge_duplicate', 'retype'].includes(entry.kind),
  );
}

export function fetchSweepHistory(): Promise<SweepHistoryResponse> {
  return fetchJson<SweepHistoryResponse>('/api/entities/sweep/history', undefined, {
    cache: false,
  });
}

export function repairSweepReflections(): Promise<{
  success: boolean;
  checked: number;
  repaired: string[];
}> {
  return fetchJson('/api/entities/sweep/repair-reflections', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}
