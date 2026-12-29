import { describe, expect, it } from 'vitest';

import {
  isArchivedRecord,
  isExplicitlyUserConfirmed,
  isReviewPending,
  isSoftArchived,
} from './reviewableRecord';

describe('reviewableRecord', () => {
  it('recognizes pending imported metadata', () => {
    expect(isReviewPending({ review_required: true })).toBe(true);
    expect(isReviewPending({ review_state: 'pending' })).toBe(true);
    expect(isReviewPending({ review_state: 'pending_verification' })).toBe(true);
  });

  it('lets explicit user confirmation override pending provenance', () => {
    const metadata = {
      review_required: true,
      review_state: 'pending',
      user_confirmed: true,
    };

    expect(isExplicitlyUserConfirmed(metadata)).toBe(true);
    expect(isReviewPending(metadata)).toBe(false);
  });

  it('recognizes sweep soft-archive flags on any table', () => {
    expect(isSoftArchived({ archived: true })).toBe(true);
    expect(isSoftArchived({ lifecycle_status: 'archived' })).toBe(true);
    expect(isSoftArchived({ lifecycle_status: 'active' })).toBe(false);
    expect(isArchivedRecord({}, 'archived')).toBe(true);
    expect(isArchivedRecord({ archived: true }, 'active')).toBe(true);
    expect(isArchivedRecord({}, 'active')).toBe(false);
    expect(isArchivedRecord(null, null)).toBe(false);
  });
});
