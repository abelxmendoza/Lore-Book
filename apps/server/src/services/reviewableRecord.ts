/**
 * Shared truth-state policy for derived records.
 *
 * Import provenance is evidence until the user confirms it. Internal writers
 * may still read pending rows for deduplication and confirmation workflows;
 * display/query surfaces should use isReviewPending unless they explicitly
 * request the review queue.
 */
export function isExplicitlyUserConfirmed(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const value = metadata as Record<string, unknown>;
  return value.user_confirmed === true
    || value.review_state === 'user_confirmed'
    || value.truth_state === 'user_confirmed';
}

export function isReviewPending(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  if (isExplicitlyUserConfirmed(metadata)) return false;
  const value = metadata as Record<string, unknown>;
  const state = String(value.review_state ?? value.truth_state ?? '').toLowerCase();
  return value.review_required === true
    || ['pending', 'review_required', 'pending_verification'].includes(state);
}

/**
 * Soft-archived duplicate (timeline dedupe repair): the row is preserved
 * for provenance/audit but merged into a keeper row and must not surface
 * on timeline/search/count surfaces. Never hard-deleted.
 */
export function isSoftArchived(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const value = metadata as Record<string, unknown>;
  return value.archived === true
    || value.lifecycle_status === 'archived'
    || (typeof value.merged_into === 'string' && value.merged_into.length > 0);
}

/**
 * Archived on any surface: the status column where the table has one
 * (characters), or the soft-archive metadata flags the character sweep
 * writes for organizations / locations, whose status columns have no
 * 'archived' value. List loaders must use this — reading only the status
 * column is why sweep-approved archives kept showing in Groups/Places.
 */
export function isArchivedRecord(metadata: unknown, status?: string | null): boolean {
  return String(status ?? '').toLowerCase() === 'archived' || isSoftArchived(metadata);
}
