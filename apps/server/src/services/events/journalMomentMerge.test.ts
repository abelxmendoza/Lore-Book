import { describe, expect, it } from 'vitest';

import {
  isJournalMomentRow,
  journalRowToMomentEvent,
  mergeJournalMoments,
  type JournalMomentRow,
  type ResolvedMomentLike,
} from './journalMomentMerge';

function journal(partial: Partial<JournalMomentRow> & { id: string }): JournalMomentRow {
  return {
    content: 'Marcus graduated from Vanguard Robotics training with Jamie cheering',
    summary: null,
    date: '2025-06-15T00:00:00.000Z',
    end_time: null,
    time_precision: 'day',
    time_confidence: 0.9,
    tags: ['dated-event'],
    source: 'chat',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    metadata: { event_date: '2025-06-15', time_precision: 'date', confidence: 0.85 },
    ...partial,
  };
}

function resolved(partial: Partial<ResolvedMomentLike> & { id: string }): ResolvedMomentLike {
  return {
    title: 'Vanguard Robotics graduation',
    summary: 'Marcus graduated from Vanguard Robotics training with Jamie cheering',
    start_time: '2025-06-15T00:00:00.000Z',
    temporal_precision: 'date',
    metadata: {},
    created_at: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

describe('mergeJournalMoments', () => {
  it('surfaces dated journal moments when resolved_events is empty (chat-only user)', () => {
    const merged = mergeJournalMoments([], [
      journal({ id: 'j-grad' }),
      journal({
        id: 'j-move',
        content: 'Jamie helped Marcus move into the Harbor Street apartment',
        date: '2025-03-03T00:00:00.000Z',
        metadata: { event_date: '2025-03-03', time_precision: 'date' },
      }),
      journal({
        id: 'j-marathon',
        content: 'Jamie decided to run a marathon in October 2027',
        date: '2027-10-01T00:00:00.000Z',
        end_time: '2027-10-31T23:59:59.999Z',
        time_precision: 'month',
        metadata: { event_date: '2027-10-01', time_precision: 'month', planned: true },
      }),
    ]);

    expect(merged.map((e) => e.id)).toEqual(['journal:j-marathon', 'journal:j-grad', 'journal:j-move']);
  });

  it('maps a journal row to the web Event shape', () => {
    const event = journalRowToMomentEvent(
      journal({
        id: 'j-1',
        summary: 'Vanguard graduation day',
        metadata: {
          event_date: '2025-06-15',
          confidence: 0.85,
          character_names: ['Jamie', 'Me'],
          character_ids: ['char-marcus'],
          location_names: ['Vanguard Robotics'],
          activities: ['graduation ceremony'],
        },
      }),
    );

    expect(event).toMatchObject({
      id: 'journal:j-1',
      title: 'Vanguard graduation day',
      summary: 'Marcus graduated from Vanguard Robotics training with Jamie cheering',
      type: 'moment',
      start_time: '2025-06-15T00:00:00.000Z',
      end_time: null,
      temporal_precision: 'date',
      confidence: 0.85,
      people: ['Jamie', 'char-marcus'],
      locations: ['Vanguard Robotics'],
      activities: ['graduation ceremony'],
      source_count: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    expect(event.metadata).toMatchObject({
      created_via: 'journal_entry',
      journal_entry_id: 'j-1',
    });
  });

  it('derives a title from content when there is no summary or metadata title', () => {
    const event = journalRowToMomentEvent(journal({ id: 'j-2' }));
    expect(event.title).toBe('Marcus graduated from Vanguard Robotics training with Jamie cheering');
  });

  it('excludes undated, soft-archived, review-pending, and empty journal rows', () => {
    const rows = [
      journal({ id: 'j-undated', date: null }),
      journal({ id: 'j-archived', metadata: { archived: true, merged_into: 'j-keeper' } }),
      journal({ id: 'j-merged', metadata: { merged_into: 'j-keeper' } }),
      journal({ id: 'j-pending', metadata: { review_required: true } }),
      journal({ id: 'j-empty', content: '  ', summary: null }),
      journal({ id: 'j-live' }),
    ];
    expect(rows.filter(isJournalMomentRow).map((r) => r.id)).toEqual(['j-live']);
    expect(mergeJournalMoments([], rows).map((e) => e.id)).toEqual(['journal:j-live']);
  });

  it('dedupes a journal twin of a resolved event (exact text, same day)', () => {
    const merged = mergeJournalMoments([resolved({ id: 'evt-1' })], [journal({ id: 'j-grad' })]);
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('dedupes a near-duplicate paraphrase in the same period', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-1',
          title: 'Graduation',
          summary: 'Marcus finished Vanguard Robotics training and graduated while Jamie cheered loudly',
        }),
      ],
      [
        journal({
          id: 'j-grad',
          content: 'Marcus graduated Vanguard Robotics training while Jamie cheered',
        }),
      ],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('dedupes by provenance identity even when wording drifted', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-1', metadata: { journal_entry_id: 'j-grad' } })],
      [journal({ id: 'j-grad', content: 'A completely reworded note about the ceremony' })],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);

    const byUnit = mergeJournalMoments(
      [resolved({ id: 'evt-2', metadata: { extracted_unit_id: 'unit-9' } })],
      [journal({ id: 'j-other', metadata: { extracted_unit_id: 'unit-9' } })],
    );
    expect(byUnit.map((e) => e.id)).toEqual(['evt-2']);
  });

  it('does not resurrect a withheld resolved event via its journal twin', () => {
    const merged = mergeJournalMoments([], [journal({ id: 'j-grad' })], {
      dedupeAgainst: [resolved({ id: 'evt-quarantined' })],
    });
    expect(merged).toEqual([]);
  });

  it('dedupes within journal, keeping the strongest copy', () => {
    const merged = mergeJournalMoments([], [
      journal({ id: 'j-weak', time_confidence: 0.4 }),
      journal({ id: 'j-strong', time_confidence: 0.95 }),
      journal({
        id: 'j-paraphrase',
        content: 'Marcus graduated Vanguard Robotics training while Jamie cheered',
        time_confidence: 0.6,
      }),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-strong']);
  });

  it('keeps recurring same-text moments on distinct fine days', () => {
    const merged = mergeJournalMoments([], [
      journal({ id: 'j-june', date: '2025-06-15T00:00:00.000Z', metadata: { event_date: '2025-06-15' } }),
      journal({ id: 'j-july', date: '2025-07-15T00:00:00.000Z', metadata: { event_date: '2025-07-15' } }),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-july', 'journal:j-june']);
  });

  it('merges a coarse month copy with a fine day copy of the same fact', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-1' })],
      [
        journal({
          id: 'j-month',
          date: '2025-06-01T00:00:00.000Z',
          end_time: '2025-06-30T23:59:59.999Z',
          time_precision: 'month',
          metadata: { event_date: '2025-06-01', time_precision: 'month' },
        }),
      ],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('dedupes by provenance even when the copies carry different months', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-1',
          start_time: '2025-09-01T00:00:00.000Z',
          metadata: { journal_entry_id: 'j-grad' },
        }),
      ],
      [journal({ id: 'j-grad', content: 'A completely reworded note about the ceremony' })],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('merges a year-precision journal copy with a fine day resolved copy', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-1' })],
      [
        journal({
          id: 'j-year',
          date: '2025-01-01T00:00:00.000Z',
          end_time: '2025-12-31T23:59:59.999Z',
          time_precision: 'year',
          metadata: { event_date: '2025-01-01', time_precision: 'year' },
        }),
      ],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('keeps distinct moments that merely share a day', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-1' })],
      [
        journal({
          id: 'j-dinner',
          content: 'Jamie cooked MemoVault launch dinner for the whole robotics team',
          metadata: { event_date: '2025-06-15' },
        }),
      ],
    );
    expect(merged.map((e) => e.id).sort()).toEqual(['evt-1', 'journal:j-dinner']);
  });

  // ── round 10: paraphrase / recording-dated twins ──────────────────────
  // Live shape: Moments 7 = 3 dated facts × 2 + 1 undated, timeline
  // canonical 3 + 1. One copy is grounded on the occurrence date; the
  // twin was re-filed on the recording day (2026-12-22) and reworded.

  const harborGrounded = () =>
    journal({
      id: 'j-harbor-grounded',
      content: 'I started working as a nurse at Harbor Clinic on March 3, 2025.',
      date: '2025-03-03T00:00:00.000Z',
      time_confidence: 0.9,
      created_at: '2026-12-20T00:00:00.000Z',
      metadata: { event_date: '2025-03-03', time_precision: 'date' },
    });

  const harborRecording = (partial: Partial<JournalMomentRow> = {}) =>
    journal({
      id: 'j-harbor-recording',
      content: 'I started working as a nurse at Harbor Clinic downtown.',
      date: '2026-12-22T00:00:00.000Z',
      time_precision: 'approximate',
      time_confidence: 0.1,
      created_at: '2026-12-22T10:00:00.000Z',
      metadata: {},
      ...partial,
    });

  it('collapses a recording-dated paraphrase twin onto the grounded copy', () => {
    // Recording copy first, and confident/longer: grounded still keeps.
    const merged = mergeJournalMoments([], [
      harborRecording({ time_confidence: 0.95 }),
      harborGrounded(),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-harbor-grounded']);
    expect(merged[0]!.start_time).toBe('2025-03-03T00:00:00.000Z');
  });

  it('collapses a twin whose only recording signal is its textual date', () => {
    // Stored day-precision/high-confidence on the recording day, but the
    // text dates the fact to March 3, 2025.
    const merged = mergeJournalMoments([], [
      harborGrounded(),
      harborRecording({
        content: 'Started working as a nurse at Harbor Clinic on March 3, 2025, downtown.',
        time_precision: 'day',
        time_confidence: 0.9,
        created_at: '2026-12-23T00:00:00.000Z',
      }),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-harbor-grounded']);
  });

  it('collapses a recording twin carrying a month-year textual claim', () => {
    const merged = mergeJournalMoments([], [
      journal({
        id: 'j-rosa-grounded',
        content: 'My mother Rosa moved into my house in June 2025 after a family dinner.',
        date: '2025-06-01T00:00:00.000Z',
        time_precision: 'month',
        metadata: { event_date: '2025-06-01', time_precision: 'month' },
      }),
      journal({
        id: 'j-rosa-recording',
        content: 'Rosa, my mother, moved into my house during June 2025; family dinner together.',
        date: '2026-12-22T00:00:00.000Z',
        time_precision: 'day',
        time_confidence: 0.9,
        created_at: '2026-12-22T10:00:00.000Z',
        metadata: {},
      }),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-rosa-grounded']);
  });

  it('matches text variants when title/summary wording dilutes containment', () => {
    // Concatenated title+summary vs summary+content shares only the core
    // 4 tokens out of 8+ per side (< 0.6 containment); the summary/content
    // variants are identical.
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-1',
          title: 'Spring cohort ceremony celebration',
          summary: 'Marcus graduated Vanguard Robotics',
        }),
      ],
      [
        journal({
          id: 'j-grad',
          summary: 'Family dinner afterwards together proudly',
          content: 'Marcus graduated Vanguard Robotics',
        }),
      ],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('merges a short summary fully contained in its same-day twin', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-1', title: 'Graduation', summary: 'Marcus graduated Vanguard' })],
      [journal({ id: 'j-grad', content: 'Marcus graduated Vanguard Robotics training' })],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-1']);
  });

  it('keeps distinct same-day moments sharing person and place tokens', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-1',
          title: 'Clinic visit',
          summary: 'Jamie visited Harbor Clinic downtown',
        }),
      ],
      [
        journal({
          id: 'j-street',
          content: 'Jamie visited Harbor Street apartment',
          metadata: { event_date: '2025-06-15' },
        }),
      ],
    );
    expect(merged.map((e) => e.id).sort()).toEqual(['evt-1', 'journal:j-street']);
  });

  it('keeps grounded recurring paraphrases on distinct fine days', () => {
    const merged = mergeJournalMoments([], [
      journal({
        id: 'j-checkup-2025',
        content: 'I went to Harbor Clinic for a checkup with the nurse today.',
        date: '2025-03-03T00:00:00.000Z',
        metadata: { event_date: '2025-03-03' },
      }),
      journal({
        id: 'j-checkup-2026',
        content: 'Went to Harbor Clinic for a checkup with the nurse.',
        date: '2026-12-22T00:00:00.000Z',
        time_precision: 'day',
        time_confidence: 0.9,
        created_at: '2026-12-22T10:00:00.000Z',
        metadata: { event_date: '2026-12-22' },
      }),
    ]);
    expect(merged.map((e) => e.id)).toEqual(['journal:j-checkup-2026', 'journal:j-checkup-2025']);
  });

  it('keeps distinct ungrounded moments that are not paraphrases', () => {
    const merged = mergeJournalMoments([], [
      harborRecording(),
      journal({
        id: 'j-other-recording',
        content: 'Jamie cooked MemoVault launch dinner for the whole robotics team.',
        date: '2026-12-22T00:00:00.000Z',
        time_precision: 'approximate',
        time_confidence: 0.1,
        created_at: '2026-12-22T11:00:00.000Z',
        metadata: {},
      }),
    ]);
    expect(merged).toHaveLength(2);
  });

  it('grounded journal copy displaces a recording-dated resolved twin', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-harbor-recording',
          title: 'Harbor Clinic',
          summary: 'I started working as a nurse at Harbor Clinic downtown.',
          start_time: '2026-12-22T00:00:00.000Z',
          temporal_precision: 'approximate',
          created_at: '2026-12-22T10:00:00.000Z',
        }),
      ],
      [harborGrounded()],
    );
    expect(merged.map((e) => e.id)).toEqual(['journal:j-harbor-grounded']);
    expect(merged[0]!.start_time).toBe('2025-03-03T00:00:00.000Z');
  });

  it('collapses resolved-side recording paraphrase twins to the grounded copy', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-harbor-recording',
          title: 'Harbor Clinic',
          summary: 'I started working as a nurse at Harbor Clinic downtown.',
          start_time: '2026-12-22T00:00:00.000Z',
          temporal_precision: 'approximate',
          created_at: '2026-12-22T10:00:00.000Z',
        }),
        resolved({
          id: 'evt-harbor-grounded',
          title: 'Harbor Clinic',
          summary: 'I started working as a nurse at Harbor Clinic on March 3, 2025.',
          start_time: '2025-03-03T00:00:00.000Z',
          temporal_precision: 'date',
        }),
      ],
      [],
    );
    expect(merged.map((e) => e.id)).toEqual(['evt-harbor-grounded']);
  });

  it('canonicalizes the live 7 (3 dated × 2 + 1 undated) to 4, Harbor search 1', () => {
    const merged = mergeJournalMoments(
      [
        resolved({
          id: 'evt-undated',
          title: 'MemoVault sketch',
          summary: 'Sketched the MemoVault idea on a napkin with Jamie.',
          start_time: null,
          temporal_precision: null,
        }),
      ],
      [
        harborGrounded(),
        harborRecording(),
        journal({
          id: 'j-rosa-grounded',
          content: 'My mother Rosa moved into my house in June 2025 after a family dinner.',
          date: '2025-06-01T00:00:00.000Z',
          time_precision: 'month',
          metadata: { event_date: '2025-06-01', time_precision: 'month' },
        }),
        journal({
          id: 'j-rosa-recording',
          content: 'Rosa, my mother, moved into my house during June 2025; family dinner together.',
          date: '2026-12-22T00:00:00.000Z',
          time_precision: 'approximate',
          time_confidence: 0.1,
          created_at: '2026-12-22T10:00:00.000Z',
          metadata: {},
        }),
        journal({
          id: 'j-marathon-grounded',
          content: 'Jamie decided to run a marathon in October 2027.',
          date: '2027-10-01T00:00:00.000Z',
          end_time: '2027-10-31T23:59:59.999Z',
          time_precision: 'month',
          metadata: { event_date: '2027-10-01', time_precision: 'month', planned: true },
        }),
        journal({
          id: 'j-marathon-recording',
          content: 'Jamie decided she will run the marathon during October 2027.',
          date: '2026-12-22T00:00:00.000Z',
          time_precision: 'approximate',
          time_confidence: 0.1,
          created_at: '2026-12-22T10:00:00.000Z',
          metadata: {},
        }),
      ],
    );

    expect(merged.map((e) => e.id)).toEqual([
      'journal:j-marathon-grounded',
      'journal:j-rosa-grounded',
      'journal:j-harbor-grounded',
      'evt-undated',
    ]);
    const harborHits = merged.filter((e) =>
      `${e.title ?? ''} ${e.summary ?? ''}`.toLowerCase().includes('harbor'),
    );
    expect(harborHits).toHaveLength(1);
    expect(harborHits[0]!.start_time).toBe('2025-03-03T00:00:00.000Z');
  });

  it('sorts merged moments newest-first with resolved events interleaved', () => {
    const merged = mergeJournalMoments(
      [resolved({ id: 'evt-mid', start_time: '2025-05-01T00:00:00.000Z', summary: 'MemoVault shipped its first beta to Vanguard Robotics' })],
      [
        journal({
          id: 'j-old',
          content: 'Marcus started Vanguard Robotics training in the spring cohort',
          date: '2025-03-01T00:00:00.000Z',
          metadata: { event_date: '2025-03-01' },
        }),
        journal({ id: 'j-new' }),
      ],
    );
    expect(merged.map((e) => e.id)).toEqual(['journal:j-new', 'evt-mid', 'journal:j-old']);
  });
});
