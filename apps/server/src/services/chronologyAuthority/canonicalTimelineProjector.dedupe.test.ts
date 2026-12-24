import { describe, expect, it } from 'vitest';
import { projectCanonicalTimeline, type ProjectableTimelineItem } from './canonicalTimelineProjector';

function baseItem(overrides: Partial<ProjectableTimelineItem> & Pick<ProjectableTimelineItem, 'id' | 'sourceId' | 'sourceKind' | 'sortTime' | 'title' | 'body'>): ProjectableTimelineItem {
  return {
    kind: 'moment',
    sourceIds: [overrides.sourceId],
    sourceType: 'manual',
    tags: [],
    confidence: 0.9,
    timePrecision: 'exact',
    timeConfidence: 0.9,
    temporalSource: 'user_stated',
    occurredAt: overrides.sortTime,
    mentionedAt: null,
    recordedAt: overrides.sortTime,
    knownFrom: overrides.sortTime,
    validFrom: null,
    validUntil: null,
    metadata: null,
    ...overrides,
  };
}

describe('projectCanonicalTimeline — journal/resolved_event dedupe', () => {
  it('collapses a journal moment under a resolved event on the same day with a genuinely matching title', () => {
    const items: ProjectableTimelineItem[] = [
      baseItem({
        id: 'event-1', sourceId: 'event-1', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2026-06-01T18:00:00Z', title: 'Dinner with Marcus', body: 'Had dinner with Marcus downtown.',
      }),
      baseItem({
        id: 'journal-1', sourceId: 'journal-1', sourceKind: 'journal_entry',
        sortTime: '2026-06-01T20:00:00Z', title: 'Dinner with Marcus', body: 'Went to dinner with Marcus tonight.',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    expect(evidenceHidden).toBe(1);
    expect(canonical.filter((i) => i.sourceKind === 'journal_entry')).toHaveLength(0);
    expect(canonical.filter((i) => i.sourceKind === 'resolved_event')).toHaveLength(1);
  });

  it('does NOT collapse two distinct same-day events that merely share one common word (two separate gym visits)', () => {
    const items: ProjectableTimelineItem[] = [
      baseItem({
        id: 'event-gym-marcus', sourceId: 'event-gym-marcus', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2026-06-01T09:00:00Z', title: 'Gym session with Marcus', body: 'Lifted weights with Marcus in the morning.',
      }),
      baseItem({
        id: 'journal-gym-priya', sourceId: 'journal-gym-priya', sourceKind: 'journal_entry',
        sortTime: '2026-06-01T19:00:00Z', title: 'Evening gym session', body: 'Went back to the gym in the evening with Priya, totally different session.',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    // Both must survive as distinct occurrences — a single shared token
    // ("session") is not enough evidence they're the same real-world event.
    expect(evidenceHidden).toBe(0);
    expect(canonical).toHaveLength(2);
  });

  it('collapses when the journal entry title exactly matches the event title, even with different body wording', () => {
    const items: ProjectableTimelineItem[] = [
      baseItem({
        id: 'event-grad', sourceId: 'event-grad', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2026-05-15T14:00:00Z', title: 'Graduation ceremony', body: 'Walked across the stage.',
      }),
      baseItem({
        id: 'journal-grad', sourceId: 'journal-grad', sourceKind: 'journal_entry',
        sortTime: '2026-05-15T22:00:00Z', title: 'Graduation ceremony', body: 'Cannot believe it is finally over, feeling so many things right now.',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    expect(evidenceHidden).toBe(1);
    expect(canonical).toHaveLength(1);
    expect(canonical[0].sourceKind).toBe('resolved_event');
  });

  it('a stable shared-source id always wins and skips the text heuristic entirely', () => {
    const items: ProjectableTimelineItem[] = [
      baseItem({
        id: 'event-1', sourceId: 'event-1', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2026-06-01T18:00:00Z', title: 'Completely different wording here',
        body: 'No shared vocabulary with the journal entry at all whatsoever.',
        sourceIds: ['event-1', 'journal-linked'],
      }),
      baseItem({
        id: 'journal-linked', sourceId: 'journal-linked', sourceKind: 'journal_entry',
        sortTime: '2026-06-01T20:00:00Z', title: 'Another unrelated phrase entirely',
        body: 'Also nothing in common textually, but the same underlying source id.',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    expect(evidenceHidden).toBe(1);
    expect(canonical).toHaveLength(1);
  });

  it('does not collapse two events on different days even with identical titles', () => {
    const items: ProjectableTimelineItem[] = [
      baseItem({
        id: 'event-a', sourceId: 'event-a', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2026-06-01T18:00:00Z', title: 'Weekly team dinner', body: 'The usual crew.',
      }),
      baseItem({
        id: 'journal-b', sourceId: 'journal-b', sourceKind: 'journal_entry',
        sortTime: '2026-06-08T18:00:00Z', title: 'Weekly team dinner', body: 'The usual crew, different week.',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    expect(evidenceHidden).toBe(0);
    expect(canonical).toHaveLength(2);
  });

  it('routes pending imported events to unresolved without hiding them as canon', () => {
    const pending = baseItem({
      id: 'pending-resume', sourceId: 'pending-resume', sourceKind: 'journal_entry',
      sortTime: '2026-06-10T12:00:00Z', title: 'Pending resume role', body: 'Worked at a company.',
      metadata: { source_type: 'resume', review_required: true, review_state: 'pending' },
    });
    const confirmed = baseItem({
      id: 'confirmed-resume', sourceId: 'confirmed-resume', sourceKind: 'journal_entry',
      sortTime: '2026-06-11T12:00:00Z', title: 'Confirmed resume role', body: 'Worked at a company.',
      metadata: { source_type: 'resume', review_required: true, review_state: 'user_confirmed' },
    });

    const result = projectCanonicalTimeline([pending, confirmed]);

    expect(result.canonical.map((item) => item.id)).toEqual(['confirmed-resume']);
    expect(result.unresolved.map((item) => item.id)).toEqual(['pending-resume']);
  });
});

describe('projectCanonicalTimeline — identical journal dedupe (round 3)', () => {
  it('collapses same text+date journal rows from refile+backfill into one', () => {
    const items = [
      baseItem({
        id: 'moment:a', sourceId: 'a', sourceKind: 'journal_entry',
        sortTime: '2025-03-03T00:00:00.000Z', title: 'Started at Northwind Clinic',
        body: 'I started at Northwind Clinic on March 3, 2025.', timePrecision: 'date',
      }),
      baseItem({
        id: 'moment:b', sourceId: 'b', sourceKind: 'journal_entry',
        sortTime: '2025-03-03T00:00:00.000Z', title: 'Started at Northwind Clinic',
        body: 'I started at Northwind Clinic on March 3, 2025.', timePrecision: 'date',
      }),
      baseItem({
        id: 'moment:c', sourceId: 'c', sourceKind: 'journal_entry',
        sortTime: '2025-06-01T00:00:00.000Z', title: 'Met Rosa',
        body: 'I met Rosa in June 2025.', timePrecision: 'month',
      }),
      baseItem({
        id: 'moment:d', sourceId: 'd', sourceKind: 'journal_entry',
        sortTime: '2025-06-30T00:00:00.000Z', title: 'Met Rosa',
        body: 'I met Rosa in June 2025.', timePrecision: 'month',
      }),
    ];
    const { canonical } = projectCanonicalTimeline(items);
    expect(canonical).toHaveLength(2);
  });

  it('preserves hidden journal evidence text on the canonical event for search', () => {
    const items = [
      baseItem({
        id: 'event-1', sourceId: 'event-1', sourceKind: 'resolved_event', kind: 'event',
        sortTime: '2025-03-03T00:00:00.000Z', title: 'Started a new job',
        body: 'Started a new job in March.', timePrecision: 'date',
      }),
      baseItem({
        id: 'moment:a', sourceId: 'a', sourceKind: 'journal_entry',
        sortTime: '2025-03-03T00:00:00.000Z', title: 'Started a new job',
        body: 'I started a new job at Northwind Clinic on March 3, 2025.', timePrecision: 'date',
      }),
    ];
    const { canonical, evidenceHidden } = projectCanonicalTimeline(items);
    expect(evidenceHidden).toBe(1);
    expect(canonical).toHaveLength(1);
    expect(canonical[0]!.body).toContain('Northwind Clinic');
    expect(canonical[0]!.sourceIds).toContain('a');
  });

  it('keeps a future planned moment canonical', () => {
    const items = [
      baseItem({
        id: 'moment:future', sourceId: 'future', sourceKind: 'journal_entry',
        sortTime: '2027-10-01T00:00:00.000Z', title: 'Marathon',
        body: 'I decided to run a marathon in October 2027.',
        timePrecision: 'month', tags: ['decision', 'planned'],
        metadata: { planned: true, occurrence_status: 'planned' },
      }),
    ];
    const { canonical, unresolved } = projectCanonicalTimeline(items);
    expect(canonical).toHaveLength(1);
    expect(unresolved).toHaveLength(0);
  });

  it('collapses timeline_event twin under journal keeper (round5)', () => {
    const items=[
      baseItem({id:'moment:j1',sourceId:'j1',sourceKind:'journal_entry',sortTime:'2025-06-01T00:00:00.000Z',title:'Mother Rosa moved',body:'My mother Rosa moved to Austin in June 2025.',timePrecision:'month'}),
      baseItem({id:'event:t1',sourceId:'t1',sourceKind:'timeline_event',kind:'event',sortTime:'2025-06-01T00:00:00.000Z',title:'Family Move — Rosa to Austin',body:'Rosa moved to Austin.',timePrecision:'date'}),
      baseItem({id:'moment:j2',sourceId:'j2',sourceKind:'journal_entry',sortTime:'2025-03-03T00:00:00.000Z',title:'Harbor Clinic',body:'I started working as a nurse at Harbor Clinic on March 3, 2025.',timePrecision:'date'}),
      baseItem({id:'event:t2',sourceId:'t2',sourceKind:'timeline_event',kind:'event',sortTime:'2025-03-03T00:00:00.000Z',title:'Harbor Clinic Checkup and Family Updates',body:'Started at Harbor Clinic as nurse.',timePrecision:'date'}),
    ];
    const {canonical}=projectCanonicalTimeline(items);
    expect(canonical).toHaveLength(2);
  });
});

describe('round6 identical twins', () => {
  it('month copy + day copy identical Rosa text collapse to one', () => {
    const body='My mother Rosa moved to Austin in June 2025.';
    const {canonical}=projectCanonicalTimeline([
      baseItem({id:'moment:a',sourceId:'a',sourceKind:'journal_entry',sortTime:'2025-06-01T00:00:00.000Z',title:'Rosa',body,timePrecision:'month'}),
      baseItem({id:'moment:b',sourceId:'b',sourceKind:'journal_entry',sortTime:'2025-06-15T00:00:00.000Z',title:'Rosa',body,timePrecision:'day'}),
    ]);
    expect(canonical).toHaveLength(1);
    expect(canonical[0]!.sourceIds).toEqual(expect.arrayContaining(['a','b']));
  });
  it('recording-dated Harbor refile copy does not show as second moment', () => {
    const body='I started working as a nurse at Harbor Clinic on March 3, 2025.';
    const {canonical,unresolved}=projectCanonicalTimeline([
      baseItem({id:'moment:a',sourceId:'a',sourceKind:'journal_entry',sortTime:'2025-03-03T00:00:00.000Z',title:'Harbor',body,timePrecision:'day'}),
      baseItem({id:'moment:b',sourceId:'b',sourceKind:'journal_entry',sortTime:'2026-12-22T00:00:00.000Z',title:'Harbor',body,timePrecision:'approximate',timeConfidence:0.1,temporalSource:'recording_fallback',occurredAt:null,recordedAt:'2026-12-22T00:00:00.000Z'}),
    ]);
    expect(canonical).toHaveLength(1);
    expect(unresolved).toHaveLength(0);
  });
  it('grounded recurring identical text on distinct days stays two', () => {
    const body='I went to Harbor Clinic for a checkup today.';
    const {canonical}=projectCanonicalTimeline([
      baseItem({id:'moment:a',sourceId:'a',sourceKind:'journal_entry',sortTime:'2025-03-03T00:00:00.000Z',title:'Harbor',body,timePrecision:'day'}),
      baseItem({id:'moment:b',sourceId:'b',sourceKind:'journal_entry',sortTime:'2026-12-22T00:00:00.000Z',title:'Harbor',body,timePrecision:'day'}),
    ]);
    expect(canonical).toHaveLength(2);
  });
});
