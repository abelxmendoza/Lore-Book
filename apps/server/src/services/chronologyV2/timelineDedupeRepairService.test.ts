import { describe, expect, it } from 'vitest';

import { projectCanonicalTimeline } from '../chronologyAuthority/canonicalTimelineProjector';
import {
  planJournalDedupe,
  planTimelineEventDedupe,
  planPrecisionRepair,
  repairTimelineDuplicates,
  type JournalRepairRow,
  type ResolvedRepairRow,
  type RowPatch,
  type TimelineRepairStore,
} from './timelineDedupeRepairService';

const NOW = new Date('2026-12-23T12:00:00.000Z');

function journal(partial: Partial<JournalRepairRow> & { id: string }): JournalRepairRow {
  return {
    content: 'Marcus graduated from Vanguard Robotics training in June 2025',
    date: '2025-06-01T00:00:00.000Z',
    end_time: '2025-06-30T23:59:59.999Z',
    time_precision: 'month',
    time_confidence: 0.9,
    tags: ['dated-event'],
    created_at: '2026-12-01T00:00:00.000Z',
    metadata: { event_date: '2025-06-01', time_precision: 'month' },
    ...partial,
  };
}

function fakeStore(journalRows: JournalRepairRow[], resolvedRows: ResolvedRepairRow[]) {
  const journalState = new Map(journalRows.map((r) => [r.id, { ...r }]));
  const resolvedState = new Map(resolvedRows.map((r) => [r.id, { ...r }]));
  const indexRows: RowPatch[] = [];
  let backfillCalls = 0;
  const store: TimelineRepairStore = {
    loadJournal: async () => [...journalState.values()].map((r) => ({ ...r })),
    loadResolved: async () => [...resolvedState.values()].map((r) => ({ ...r })),
    updateJournal: async (_userId, id, patch) => {
      journalState.set(id, { ...journalState.get(id)!, ...patch } as JournalRepairRow);
    },
    updateResolved: async (_userId, id, patch) => {
      resolvedState.set(id, { ...resolvedState.get(id)!, ...patch } as ResolvedRepairRow);
    },
    upsertChronologyIndex: async (rows) => {
      indexRows.push(...rows);
    },
    backfillJournal: async () => {
      backfillCalls += 1;
      // Simulates journaling the THOUGHT marathon plan from extracted_units.
      if (!journalState.has('marathon')) {
        journalState.set(
          'marathon',
          journal({
            id: 'marathon',
            content: 'Jamie decided to run a marathon in October 2027',
            date: '2027-10-01T00:00:00.000Z',
            end_time: '2027-10-31T23:59:59.999Z',
            time_precision: 'month',
            tags: ['decision', 'planned', 'dated-event'],
            metadata: {
              event_date: '2027-10-01',
              time_precision: 'month',
              unit_type: 'THOUGHT',
              planned: true,
              occurrence_status: 'planned',
              extracted_unit_id: 'unit-marathon',
            },
          }),
        );
      }
      return { journaled: 1 };
    },
  };
  return { store, journalState, resolvedState, indexRows, backfillCalls: () => backfillCalls };
}

describe('planPrecisionRepair', () => {
  it('repairs a June month-precision row stored as May 31 (TZ shift)', () => {
    const repair = planPrecisionRepair({
      storedStart: '2025-05-31T07:00:00.000Z',
      storedEnd: null,
      columnPrecision: 'day',
      metadata: { event_date: '2025-06-01', time_precision: 'month' },
    });
    expect(repair).toMatchObject({
      startIso: '2025-06-01T00:00:00.000Z',
      endIso: '2025-06-30T23:59:59.999Z',
      columnPrecision: 'month',
      calendarDate: '2025-06-01',
    });
  });

  it('snaps a day-precision row to UTC midnight of the metadata day (Mar 3, not Mar 2)', () => {
    const repair = planPrecisionRepair({
      storedStart: '2025-03-03T08:00:00.000Z',
      columnPrecision: 'day',
      metadata: { event_date: '2025-03-03', time_precision: 'date' },
    });
    expect(repair?.startIso).toBe('2025-03-03T00:00:00.000Z');
    expect(repair?.columnPrecision).toBe('day');
  });

  it('leaves correct month rows and exact timestamps alone', () => {
    expect(
      planPrecisionRepair({
        storedStart: '2025-06-01T00:00:00.000Z',
        storedEnd: '2025-06-30T23:59:59.999Z',
        columnPrecision: 'month',
        metadata: { event_date: '2025-06-01', time_precision: 'month' },
      }),
    ).toBeNull();
    expect(
      planPrecisionRepair({
        storedStart: '2025-03-03T17:45:00.000Z',
        columnPrecision: 'exact',
        metadata: { event_date: '2025-03-03' },
      }),
    ).toBeNull();
  });
});

describe('planJournalDedupe', () => {
  it('does not merge recurring same-text events on distinct days', () => {
    const rows = [
      journal({
        id: 'gym-1',
        content: 'Jamie went to the gym with Marcus',
        date: '2025-06-02T00:00:00.000Z',
        time_precision: 'day',
        metadata: { event_date: '2025-06-02', time_precision: 'date' },
      }),
      journal({
        id: 'gym-2',
        content: 'Jamie went to the gym with Marcus',
        date: '2025-06-09T00:00:00.000Z',
        time_precision: 'day',
        metadata: { event_date: '2025-06-09', time_precision: 'date' },
      }),
    ];
    expect(planJournalDedupe(rows, NOW).groups).toEqual([]);
  });
});

describe('repairTimelineDuplicates', () => {
  it('merges duplicates, repairs precision/planned, backfills marathon, and is idempotent', async () => {
    const journalRows = [
      // Keeper candidate: honest June month precision.
      journal({
        id: 'grad-keeper',
        metadata: {
          event_date: '2025-06-01',
          time_precision: 'month',
          extracted_unit_id: 'unit-a',
          source_message_id: 'msg-a',
        },
      }),
      // Refiled copy: same text, stored May 31 with day precision (TZ drift).
      journal({
        id: 'grad-dupe',
        date: '2025-05-31T07:00:00.000Z',
        end_time: null,
        time_precision: 'day',
        time_confidence: 0.6,
        tags: ['dated-event', 'graduation'],
        created_at: '2026-12-02T00:00:00.000Z',
        metadata: {
          event_date: '2025-06-01',
          time_precision: 'month',
          extracted_unit_id: 'unit-b',
          source_message_id: 'msg-b',
          utterance_id: 'utt-b',
        },
      }),
      // Future THOUGHT plan already journaled without planned metadata.
      journal({
        id: 'trail-plan',
        content: 'Jamie decided to hike the MemoVault trail in May 2027',
        date: '2027-05-01T00:00:00.000Z',
        end_time: '2027-05-31T23:59:59.999Z',
        metadata: {
          event_date: '2027-05-01',
          time_precision: 'month',
          unit_type: 'THOUGHT',
        },
      }),
    ];
    const resolvedRows: ResolvedRepairRow[] = [
      {
        id: 'event-keeper',
        title: 'Vanguard Robotics graduation',
        summary: 'Marcus graduated from Vanguard Robotics training',
        start_time: '2025-06-01T00:00:00.000Z',
        end_time: '2025-06-30T23:59:59.999Z',
        temporal_precision: 'month',
        confidence: 0.9,
        tags: ['career'],
        people: ['person-1'],
        locations: [],
        activities: [],
        source_fingerprint: 'fp-1',
        source_message_id: 'msg-a',
        created_at: '2026-12-01T00:00:00.000Z',
        metadata: { event_date: '2025-06-01', time_precision: 'month' },
      },
      {
        id: 'event-dupe',
        title: 'Vanguard Robotics graduation',
        summary: 'Marcus graduated from Vanguard Robotics training',
        start_time: '2025-06-01T00:00:00.000Z',
        end_time: '2025-06-30T23:59:59.999Z',
        temporal_precision: 'month',
        confidence: 0.7,
        tags: ['milestone'],
        people: ['person-2'],
        locations: ['place-1'],
        activities: [],
        source_fingerprint: 'fp-2',
        source_message_id: 'msg-b',
        created_at: '2026-12-02T00:00:00.000Z',
        metadata: { event_date: '2025-06-01', time_precision: 'month' },
      },
    ];
    const fake = fakeStore(journalRows, resolvedRows);

    const first = await repairTimelineDuplicates('user-1', { now: NOW, store: fake.store });
    expect(first.journalDuplicateGroups).toBe(1);
    expect(first.journalArchived).toBe(1);
    expect(first.resolvedDuplicateGroups).toBe(1);
    expect(first.resolvedArchived).toBe(1);
    expect(first.precisionRepaired).toBeGreaterThanOrEqual(1);
    expect(first.plannedRepaired).toBe(1);
    expect(fake.backfillCalls()).toBe(1);
    expect(fake.journalState.has('marathon')).toBe(true);

    const loser = fake.journalState.get('grad-dupe')!;
    expect(loser.metadata).toMatchObject({
      archived: true,
      merged_into: 'grad-keeper',
      archived_reason: 'duplicate_content_key',
    });
    // Never hard-deleted: loser row still exists with its content.
    expect(loser.content).toContain('Marcus graduated');

    const keeper = fake.journalState.get('grad-keeper')!;
    expect(keeper.tags).toEqual(expect.arrayContaining(['dated-event', 'graduation']));
    expect(keeper.metadata?.merged_provenance).toMatchObject({
      extracted_unit_ids: expect.arrayContaining(['unit-a', 'unit-b']),
      source_message_ids: expect.arrayContaining(['msg-a', 'msg-b']),
      utterance_ids: ['utt-b'],
      merged_entry_ids: ['grad-dupe'],
    });

    const eventKeeper = fake.resolvedState.get('event-keeper')!;
    expect(eventKeeper.people).toEqual(expect.arrayContaining(['person-1', 'person-2']));
    expect(eventKeeper.locations).toEqual(['place-1']);
    expect(fake.resolvedState.get('event-dupe')!.metadata).toMatchObject({
      archived: true,
      merged_into: 'event-keeper',
    });

    const trail = fake.journalState.get('trail-plan')!;
    expect(trail.metadata).toMatchObject({ planned: true, occurrence_status: 'planned' });
    expect(trail.tags).toEqual(expect.arrayContaining(['planned']));

    // Chronology index synced for the keeper at the honest period start.
    expect(fake.indexRows).toContainEqual(
      expect.objectContaining({
        journal_entry_id: 'grad-keeper',
        start_time: '2025-06-01T00:00:00.000Z',
        time_precision: 'month',
        month_bucket: '2025-06-01',
      }),
    );

    // Second run: converged, zero new repairs.
    const second = await repairTimelineDuplicates('user-1', { now: NOW, store: fake.store });
    expect(second.journalDuplicateGroups).toBe(0);
    expect(second.resolvedDuplicateGroups).toBe(0);
    expect(second.journalArchived).toBe(0);
    expect(second.resolvedArchived).toBe(0);
    expect(second.precisionRepaired).toBe(0);
    expect(second.plannedRepaired).toBe(0);
    expect(second.chronologyIndexSynced).toBe(0);
  });

  it('dry-run plans without writing or backfilling', async () => {
    const fake = fakeStore(
      [journal({ id: 'a' }), journal({ id: 'b', created_at: '2026-12-02T00:00:00.000Z' })],
      [],
    );
    const summary = await repairTimelineDuplicates('user-1', {
      now: NOW,
      dryRun: true,
      store: fake.store,
    });
    expect(summary.dryRun).toBe(true);
    expect(summary.journalArchived).toBe(1);
    expect(fake.backfillCalls()).toBe(0);
    expect(fake.journalState.get('b')!.metadata).not.toMatchObject({ archived: true });
    expect(fake.indexRows).toEqual([]);
  });
});

describe('canonical projector archived exclusion', () => {
  it('excludes soft-archived duplicates from every surface list', () => {
    const base = {
      kind: 'moment' as const,
      sortTime: '2025-06-01T00:00:00.000Z',
      title: 'Marcus graduated',
      body: 'Marcus graduated from Vanguard Robotics training in June 2025',
      sourceKind: 'journal_entry' as const,
      sourceType: 'chat',
      timePrecision: 'month',
      timeConfidence: 0.9,
      temporalSource: 'user_stated',
      occurredAt: '2025-06-01T00:00:00.000Z',
      occurredEnd: '2025-06-30T23:59:59.999Z',
    };
    const result = projectCanonicalTimeline([
      { ...base, id: 'moment:keeper', sourceId: 'keeper', sourceIds: ['keeper'], metadata: {} },
      {
        ...base,
        id: 'moment:dupe',
        sourceId: 'dupe',
        sourceIds: ['dupe'],
        metadata: { archived: true, merged_into: 'keeper' },
      },
    ]);
    expect(result.canonical.map((i) => i.sourceId)).toEqual(['keeper']);
    expect(result.unresolved.map((i) => i.sourceId)).not.toContain('dupe');
    expect(result.excluded.map((i) => i.sourceId)).toContain('dupe');
  });
});

describe('planTimelineEventDedupe (round5)', () => {
  it('archives timeline_event twin of journal fact, scans when resolved empty', () => {
    const j=[journal({id:'j1',content:'My mother Rosa moved to Austin in June 2025'})];
    const rows=[{id:'t1',title:'Family Move — Rosa to Austin',description:'Rosa moved to Austin.',event_date:'2025-06-01T00:00:00.000Z',occurred_at:'2025-06-01T00:00:00.000Z',metadata:{}}];
    const {groups,patches}=planTimelineEventDedupe(rows,j,NOW);
    expect(groups).toHaveLength(1);
    expect((patches.get('t1')!.metadata as any).archived).toBe(true);
  });
});

describe('round6 repair twins', () => {
  it('metadata day snaps approximate recording-dated copy (Harbor)', () => {
    const r=planPrecisionRepair({storedStart:'2026-12-22T00:00:00.000Z',columnPrecision:'approximate',metadata:{event_date:'2025-03-03'}});
    expect(r?.startIso).toBe('2025-03-03T00:00:00.000Z');
  });
  it('journal dedupe archives recording-dated identical twin, keeper grounded', () => {
    const body='I started working as a nurse at Harbor Clinic on March 3, 2025.';
    const rows=[
      journal({id:'grounded',content:body,date:'2025-03-03T00:00:00.000Z',end_time:null,time_precision:'day',metadata:{event_date:'2025-03-03',time_precision:'day'}}),
      journal({id:'refile',content:body,date:'2026-12-22T00:00:00.000Z',end_time:null,time_precision:'approximate',time_confidence:0.1,created_at:'2026-12-22T10:00:00.000Z',metadata:{}}),
    ];
    const {groups,patches}=planJournalDedupe(rows,NOW);
    expect(groups).toEqual([{keeperId:'grounded',loserIds:['refile']}]);
    expect((patches.get('refile')!.metadata as any).archived).toBe(true);
  });
  it('summary scans journal even when resolved/timeline tables empty', async () => {
    const {store}=fakeStore([journal({id:'only'})],[]);
    const s=await repairTimelineDuplicates('u1',{dryRun:true,store});
    expect(s.journalScanned).toBe(1);
    expect(s.resolvedScanned).toBe(0);
    expect(s.timelineEventsScanned).toBe(0);
    expect(s.timelineDuplicateGroups).toBe(0);
  });
});

describe('round7 live shapes', () => {
  it('paraphrase twins same month dedupe (Rosa/Harbor live pattern)', () => {
    const rows=[
      journal({id:'a',content:'My mother Rosa, 58, moved into my house in June 2025 after dinner with family.',date:'2025-06-01T00:00:00+00:00',time_precision:'month',metadata:{time_precision:'month'}}),
      journal({id:'b',content:'Rosa my mother moved into my house during June 2025, family dinner together.',date:'2025-06-15T00:00:00+00:00',time_precision:'approximate',metadata:{}}),
    ];
    expect(planJournalDedupe(rows,NOW).groups).toHaveLength(1);
  });
  it('exact UTC-midnight snaps to day precision (Mar3 label)', () => {
    const r=planPrecisionRepair({storedStart:'2025-03-03T00:00:00+00:00',columnPrecision:'exact',metadata:{}});
    expect(r?.columnPrecision).toBe('day'); expect(r?.calendarDate).toBe('2025-03-03');
  });
  it('distinct same-month events do not merge', () => {
    const rows=[
      journal({id:'a',content:'Started nursing job at Harbor Clinic downtown Seattle.',date:'2025-03-03T00:00:00+00:00',time_precision:'day'}),
      journal({id:'b',content:'Ran marathon training long run along waterfront pier.',date:'2025-03-03T00:00:00+00:00',time_precision:'day'}),
    ];
    expect(planJournalDedupe(rows,NOW).groups).toHaveLength(0);
  });
});

describe('round8 residual precision labels', () => {
  it('metadata date claim beats a column drifted to exact (with calendar date)', () => {
    const r = planPrecisionRepair({
      storedStart: '2025-03-03T17:45:00.000Z',
      columnPrecision: 'exact',
      metadata: { event_date: '2025-03-03', time_precision: 'date' },
    });
    expect(r).toMatchObject({ columnPrecision: 'day', calendarDate: '2025-03-03', startIso: '2025-03-03T00:00:00.000Z' });
  });
  it('metadata day claim beats exact even without a calendar-date field', () => {
    const r = planPrecisionRepair({
      storedStart: '2025-06-01T07:00:00.000Z',
      columnPrecision: 'exact',
      metadata: { temporal_precision: 'day' },
    });
    expect(r).toMatchObject({ columnPrecision: 'day', calendarDate: '2025-06-01' });
  });
  it('bare-date and naive-midnight exact snap to day; real exact times untouched', () => {
    expect(
      planPrecisionRepair({ storedStart: '2025-03-03', columnPrecision: 'exact', metadata: {} }),
    ).toMatchObject({ columnPrecision: 'day', calendarDate: '2025-03-03' });
    expect(
      planPrecisionRepair({ storedStart: '2025-03-03T00:00:00', columnPrecision: 'time_of_day', metadata: {} }),
    ).toMatchObject({ columnPrecision: 'day', calendarDate: '2025-03-03' });
    expect(
      planPrecisionRepair({ storedStart: '2025-03-03T17:45:00.000Z', columnPrecision: 'exact', metadata: {} }),
    ).toBeNull();
  });
});
