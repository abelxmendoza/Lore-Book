import { describe, expect, it } from 'vitest';

import {
  bucketsCompatible,
  contentDedupeKey,
  findDuplicateCandidate,
  isDedupeEligible,
  journalContentHash,
  mergeProvenanceMetadata,
  normalizeJournalContent,
  occurredBucket,
  planContentHashBackfill,
  type BackfillJournalRow,
  type BackfillLinkRow,
} from './contentHashDedupe';

const FACT = 'Started a new job at AnySignal as an Assembly Integration and Test Technician.';
const NOW = new Date('2026-12-28T20:00:00.000Z');

describe('normalize + hash', () => {
  it('is case/punctuation/whitespace/accent insensitive', () => {
    expect(normalizeJournalContent('  Started a NEW job — at AnySignal!! ')).toBe(
      'started a new job at anysignal',
    );
    expect(normalizeJournalContent('Tío Juan visited')).toBe('tio juan visited');
    expect(journalContentHash(FACT)).toBe(
      journalContentHash(FACT.toUpperCase().replace(/\./g, '...')),
    );
  });

  it('different facts hash differently', () => {
    expect(journalContentHash(FACT)).not.toBe(
      journalContentHash('Started a new job at Northwind Signal last week.'),
    );
  });

  it('short entries are not dedupe-eligible', () => {
    expect(isDedupeEligible('Went to the gym')).toBe(false);
    expect(isDedupeEligible(FACT)).toBe(true);
    expect(isDedupeEligible('')).toBe(false);
    expect(isDedupeEligible(null)).toBe(false);
  });
});

describe('occurred bucket', () => {
  it('buckets at the row precision', () => {
    expect(occurredBucket('2026-12-18T10:00:00.000Z', 'day')).toBe('2026-12-18');
    expect(occurredBucket('2026-12-01T00:00:00.000Z', 'month')).toBe('2026-12');
    expect(occurredBucket('2026-01-01T00:00:00.000Z', 'year')).toBe('2026');
    expect(occurredBucket(null, 'day')).toBe('undated');
    expect(occurredBucket('not-a-date', 'day')).toBe('undated');
  });

  it('coarser periods contain finer ones; undated only matches undated', () => {
    expect(bucketsCompatible('2026-12', '2026-12-18')).toBe(true);
    expect(bucketsCompatible('2026', '2026-12-18')).toBe(true);
    expect(bucketsCompatible('2026-12-18', '2026-12-19')).toBe(false);
    expect(bucketsCompatible('2026-11', '2026-12-18')).toBe(false);
    expect(bucketsCompatible('undated', 'undated')).toBe(true);
    expect(bucketsCompatible('undated', '2026-12-18')).toBe(false);
  });
});

describe('findDuplicateCandidate (ingest lookup)', () => {
  const key = contentDedupeKey(FACT, '2026-11-16T08:00:00.000Z', 'day');

  it('matches a legacy row with no stamped hash, formatting aside', () => {
    const hit = findDuplicateCandidate(
      [
        {
          id: 'legacy',
          content: FACT.toLowerCase(),
          date: '2026-11-16T00:00:00.000Z',
          time_precision: 'day',
          metadata: {},
        },
      ],
      key,
    );
    expect(hit?.id).toBe('legacy');
  });

  it('matches a stamped month-precision row inside the same month', () => {
    const hit = findDuplicateCandidate(
      [
        {
          id: 'stamped',
          content: 'unrelated stored wording',
          date: '2026-11-01T00:00:00.000Z',
          time_precision: 'month',
          metadata: { content_hash: key.hash, occurred_bucket: '2026-11' },
        },
      ],
      key,
    );
    expect(hit?.id).toBe('stamped');
  });

  it('never returns an archived row or a different-date twin', () => {
    expect(
      findDuplicateCandidate(
        [
          {
            id: 'archived',
            content: FACT,
            date: '2026-11-16T00:00:00.000Z',
            time_precision: 'day',
            metadata: { archived: true, merged_into: 'keeper' },
          },
          {
            id: 'other-day',
            content: FACT,
            date: '2026-12-16T00:00:00.000Z',
            time_precision: 'day',
            metadata: {},
          },
        ],
        key,
      ),
    ).toBeNull();
  });
});

describe('mergeProvenanceMetadata', () => {
  it('unions provenance ids and sources, counts the hit, keeps keeper fields', () => {
    const merged = mergeProvenanceMetadata(
      { source_message_id: 'm1', dedupe_hits: 2, occurrenceStatus: 'grounded' },
      { source_message_id: 'm2', session_id: 's9', dedupe_sources: ['chat'] },
      { source: 'chat', entryId: 'loser-1', now: NOW },
    );
    expect(merged.source_message_ids).toEqual(['m1', 'm2']);
    expect(merged.session_ids).toEqual(['s9']);
    expect(merged.dedupe_sources).toEqual(['chat']);
    expect(merged.merged_entry_ids).toEqual(['loser-1']);
    expect(merged.dedupe_hits).toBe(3);
    expect(merged.last_duplicate_at).toBe(NOW.toISOString());
    expect(merged.occurrenceStatus).toBe('grounded');
  });
});

const row = (overrides: Partial<BackfillJournalRow>): BackfillJournalRow => ({
  id: 'r1',
  user_id: 'user-1',
  content: FACT,
  date: '2026-11-16T00:00:00.000Z',
  time_precision: 'day',
  tags: [],
  source: 'chat',
  created_at: '2026-11-16T09:00:00.000Z',
  metadata: {},
  ...overrides,
});

describe('planContentHashBackfill', () => {
  it('collapses the audit shape: same fact filed 3x, earliest kept, losers archived not deleted', () => {
    const rows = [
      row({ id: 'first', tags: ['work'], metadata: { source_message_id: 'm1' } }),
      row({
        id: 'second',
        content: FACT.toUpperCase(),
        created_at: '2026-12-01T09:00:00.000Z',
        tags: ['career'],
        metadata: { source_message_id: 'm2' },
      }),
      row({ id: 'third', created_at: '2026-12-18T09:00:00.000Z' }),
      row({
        id: 'unrelated',
        content: 'She suggested a studio near Torrance, close to AnySignal.',
        date: '2026-12-01T00:00:00.000Z',
      }),
    ];
    const plan = planContentHashBackfill(rows, [], NOW);
    expect(plan.stats.duplicateGroups).toBe(1);
    expect(plan.stats.rowsToArchive).toBe(2);
    expect(plan.groups[0]).toMatchObject({ keeperId: 'first', loserIds: ['second', 'third'] });

    const keeperPatch = plan.journalPatches.find((p) => p.id === 'first')!.patch;
    expect(keeperPatch.tags).toEqual(['work', 'career']);
    const keeperMeta = keeperPatch.metadata as Record<string, unknown>;
    expect(keeperMeta.content_hash).toBe(journalContentHash(FACT));
    expect(keeperMeta.source_message_ids).toEqual(['m1', 'm2']);
    expect(keeperMeta.merged_entry_ids).toEqual(['second', 'third']);

    for (const loserId of ['second', 'third']) {
      const meta = plan.journalPatches.find((p) => p.id === loserId)!.patch
        .metadata as Record<string, unknown>;
      expect(meta.archived).toBe(true);
      expect(meta.merged_into).toBe('first');
      expect(meta.archived_reason).toBe('duplicate_content_hash');
    }
    // No patch ever deletes: patches only set metadata/tags.
    for (const p of plan.journalPatches) {
      expect(Object.keys(p.patch).sort()).toEqual(
        p.id === 'first' ? ['metadata', 'tags'] : ['metadata'],
      );
    }
  });

  it('does not merge across users, dates, or into undated', () => {
    const plan = planContentHashBackfill(
      [
        row({ id: 'a' }),
        row({ id: 'b', user_id: 'user-2' }),
        row({ id: 'c', date: '2026-12-16T00:00:00.000Z' }),
        row({ id: 'd', date: null }),
      ],
      [],
      NOW,
    );
    expect(plan.stats.duplicateGroups).toBe(0);
  });

  it('month-precision keeper absorbs day-precision twin in that month only', () => {
    const plan = planContentHashBackfill(
      [
        row({ id: 'month', date: '2026-11-01T00:00:00.000Z', time_precision: 'month' }),
        row({ id: 'day-in', created_at: '2026-11-20T09:00:00.000Z' }),
        row({
          id: 'day-out',
          date: '2026-12-16T00:00:00.000Z',
          created_at: '2026-12-20T09:00:00.000Z',
        }),
      ],
      [],
      NOW,
    );
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]).toMatchObject({ keeperId: 'month', loserIds: ['day-in'] });
  });

  it('repoints loser character links to keeper; archives links the keeper already has', () => {
    const rows = [
      row({ id: 'keeper' }),
      row({ id: 'loser', created_at: '2026-12-01T09:00:00.000Z' }),
    ];
    const links: BackfillLinkRow[] = [
      { id: 'l-keeper', user_id: 'user-1', character_id: 'char-a', journal_entry_id: 'keeper', metadata: {} },
      { id: 'l-dup', user_id: 'user-1', character_id: 'char-a', journal_entry_id: 'loser', metadata: {} },
      { id: 'l-move', user_id: 'user-1', character_id: 'char-b', journal_entry_id: 'loser', metadata: {} },
    ];
    const plan = planContentHashBackfill(rows, links, NOW);
    expect(plan.stats.linksToArchive).toBe(1);
    expect(plan.stats.linksToRepoint).toBe(1);
    const dup = plan.linkPatches.find((p) => p.id === 'l-dup')!.patch;
    expect((dup.metadata as Record<string, unknown>).archived).toBe(true);
    expect(dup.journal_entry_id).toBeUndefined();
    const move = plan.linkPatches.find((p) => p.id === 'l-move')!.patch;
    expect(move.journal_entry_id).toBe('keeper');
    expect((move.metadata as Record<string, unknown>).repointed_from).toBe('loser');
  });

  it('is idempotent: planning over the post-apply state finds nothing', () => {
    const rows = [
      row({ id: 'keeper' }),
      row({ id: 'loser', created_at: '2026-12-01T09:00:00.000Z' }),
    ];
    const first = planContentHashBackfill(rows, [], NOW);
    const applied = rows.map((r) => {
      const patch = first.journalPatches.find((p) => p.id === r.id)?.patch;
      return patch ? { ...r, metadata: patch.metadata as Record<string, unknown> } : r;
    });
    const second = planContentHashBackfill(applied, [], NOW);
    expect(second.stats.duplicateGroups).toBe(0);
    expect(second.journalPatches).toHaveLength(0);
    expect(second.stats.alreadyArchived).toBe(1);
  });

  it('skips short entries even when identical', () => {
    const plan = planContentHashBackfill(
      [
        row({ id: 'a', content: 'Went to the gym' }),
        row({ id: 'b', content: 'went to the gym!', created_at: '2026-12-01T09:00:00.000Z' }),
      ],
      [],
      NOW,
    );
    expect(plan.stats.duplicateGroups).toBe(0);
    expect(plan.stats.eligible).toBe(0);
  });
});
