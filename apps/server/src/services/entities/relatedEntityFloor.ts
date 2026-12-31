/**
 * Related-entity floor (AnySignal nesting audit, 2026-12-28, fix #6).
 *
 * Related entities were rendering with sharedReferenceCount 0 and a
 * placeholder label ("unknown" / "related_to"), and junk roster
 * entries (extraction fragments like "Assembly Integration" / "Me")
 * were co-mentioned into the list. The floor:
 *
 *  - Hide a related entity with 0 shared references AND no recorded
 *    relationship label. Placeholder labels are not recorded labels.
 *  - A recorded label (coworker, cousin, employer, …) keeps the entity
 *    visible even at 0 shared — the record says they are related.
 *  - Shared references keep a co-mentioned entity visible, but junk
 *    roster entries are excluded from co-mention entirely until the
 *    owner confirms them in the queue (extractionGuard proposals).
 *
 * Standalone helper on purpose: the related list is built in
 * entityReferences.ts (chronology lane), so integration is one call —
 * `relatedEntities: applyRelatedEntityFloor([...related.values()])`
 * and `roster: filterCoMentionRoster(input.roster ?? [])` before the
 * co-mention loop — without this module importing that one.
 *
 * Pure and deterministic; structural types so both the server
 * RelatedEntity shape and web mirrors can pass through unchanged.
 */
import { isJunkEntityName } from './extractionGuard';

/** Labels that mean "no relationship was recorded" — never evidence. */
const NON_RECORDED_LABELS = new Set([
  '',
  'unknown',
  'related',
  'related_to',
  'related to',
  'co-mentioned',
  'co_mentioned',
  'co mentioned',
  'mention',
  'mentions',
  'associated',
  'association',
  'connection',
  'connected',
  'relationship',
  'other',
  'none',
  'n/a',
  'na',
  'unspecified',
  'unclassified',
]);

export function normalizeRelationshipLabel(label: string | null | undefined): string {
  return (label ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** True only when a real relationship label was recorded. */
export function isRecordedRelationshipLabel(
  label: string | null | undefined,
): boolean {
  const normalized = normalizeRelationshipLabel(label);
  return normalized.length >= 2 && !NON_RECORDED_LABELS.has(normalized);
}

export interface RelatedEntityLike {
  id: string;
  name: string;
  relation?: string | null;
  sharedReferenceCount?: number | null;
}

/**
 * The floor itself: visible iff it shares at least one reference or
 * carries a recorded relationship label. Junk names never pass —
 * they belong in the confirm queue, not in a related list.
 */
export function passesRelatedEntityFloor(entity: RelatedEntityLike): boolean {
  if (!entity.id || !entity.name?.trim()) return false;
  if (isJunkEntityName(entity.name)) return false;
  const shared = entity.sharedReferenceCount ?? 0;
  if (shared > 0) return true;
  return isRecordedRelationshipLabel(entity.relation);
}

export function applyRelatedEntityFloor<T extends RelatedEntityLike>(
  related: T[],
): T[] {
  return related.filter(passesRelatedEntityFloor);
}

export interface CoMentionRosterEntry {
  id: string;
  name: string;
  aliases?: string[];
  type?: string;
  archived?: boolean;
  status?: string | null;
}

/**
 * Roster entries eligible for co-mention detection: not the entity
 * itself, not archived, name long enough to match safely, and not a
 * junk fragment (junk is excluded until confirmed, so fragments stop
 * nesting under real entities).
 */
export function isCoMentionEligible(
  entry: CoMentionRosterEntry,
  selfId?: string,
): boolean {
  if (!entry.id || (selfId && entry.id === selfId)) return false;
  if (entry.archived === true) return false;
  if (String(entry.status ?? '').toLowerCase() === 'archived') return false;
  const name = entry.name?.trim() ?? '';
  if (name.length < 3) return false;
  if (isJunkEntityName(name)) return false;
  return true;
}

export function filterCoMentionRoster<T extends CoMentionRosterEntry>(
  roster: T[],
  selfId?: string,
): T[] {
  return roster.filter((entry) => isCoMentionEligible(entry, selfId));
}
