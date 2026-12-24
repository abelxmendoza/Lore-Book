import { describe, expect, it } from 'vitest';

import {
  chooseResolvedSubject,
  compileSubjectTimeline,
  extractFocusedEvidence,
  interpretSubjectTimelineQuery,
  journalRowsToTimelineItems,
} from '../../src/services/timeline/subjectTimelineCompiler';
import type { StitchedTimelineItem } from '../../src/services/chronologyV2/stitchedTimelineService';

function item(overrides: Partial<StitchedTimelineItem>): StitchedTimelineItem {
  return {
    id: 'event:default',
    kind: 'event',
    sourceId: 'default',
    sortTime: '2026-06-24T09:00:00.000Z',
    userSortIndex: null,
    title: 'Timeline event',
    body: '',
    sourceKind: 'resolved_event',
    sourceIds: ['default'],
    sourceType: 'resolved_event',
    timePrecision: 'date',
    timeConfidence: 0.9,
    ...overrides,
  };
}

describe('subject timeline compiler', () => {
  it('interprets employment generation separately from evidence search', () => {
    expect(interpretSubjectTimelineQuery('My time at Vanguard Robotics')).toMatchObject({
      mode: 'EMPLOYMENT_TIMELINE',
      subjectQuery: 'Vanguard Robotics',
      perspective: 'FIRST_PERSON_EXPERIENCE',
    });
    expect(interpretSubjectTimelineQuery('Show every journal mentioning Vanguard Robotics')).toMatchObject({
      mode: 'EVIDENCE_SEARCH',
      subjectQuery: 'Vanguard Robotics',
    });
  });

  it('extracts subjects from conversational timeline phrasing', () => {
    expect(interpretSubjectTimelineQuery('How did MemoVault develop over time?').subjectQuery)
      .toBe('MemoVault');
    expect(
      interpretSubjectTimelineQuery('What happened during my time in the Harbor scene?').subjectQuery,
    ).toBe('the Harbor scene');
  });

  it('requires clarification for similarly scored fuzzy subjects', () => {
    const choice = chooseResolvedSubject([
      {
        entityId: '11111111-1111-4111-8111-111111111111',
        entityType: 'organization',
        displayName: 'Vanguard Robotics',
        aliases: [],
        knownStatus: 'known',
        confidence: 0.81,
        source: 'organizations',
        matchKind: 'fuzzy',
      },
      {
        entityId: '22222222-2222-4222-8222-222222222222',
        entityType: 'organization',
        displayName: 'Vanguard Research',
        aliases: [],
        knownStatus: 'known',
        confidence: 0.78,
        source: 'organizations',
        matchKind: 'fuzzy',
      },
    ]);
    expect(choice.subject).toBeNull();
    expect(choice.ambiguity).toHaveLength(2);
  });

  it('extracts only the subject-bearing span from a mixed journal', () => {
    const focused = extractFocusedEvidence(
      'Jamie hosted a graduation party. We talked for hours. I start at Vanguard Robotics next week. I am excited to join the lab. Then I drove home.',
      ['vanguard', 'robotics'],
    );
    expect(focused).toContain('I start at Vanguard Robotics next week.');
    expect(focused).toContain('I am excited to join the lab.');
    expect(focused).not.toContain('graduation party');
  });

  it('ranks direct work above an incidental product mention and reports coverage gaps', () => {
    const intent = interpretSubjectTimelineQuery('My time at Vanguard Robotics');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: '11111111-1111-4111-8111-111111111111',
        entityType: 'organization',
        displayName: 'Vanguard Robotics',
        aliases: ['Vanguard'],
        confidence: 1,
        matchKind: 'exact',
      },
      directSourceIds: new Set(['work-event']),
      items: [
        item({
          id: 'event:work',
          sourceId: 'work-event',
          sourceIds: ['work-event'],
          title: 'Investigated a sensor failure',
          body: 'Worked in the lab and reproduced the failure.',
          sortTime: '2026-07-10T09:00:00.000Z',
        }),
        item({
          id: 'moment:product',
          sourceId: 'product-memory',
          sourceIds: ['product-memory'],
          sourceKind: 'journal_entry',
          title: 'Graduation party',
          body: 'I noticed a Vanguard Robotics toy at the party.',
          sortTime: '2026-06-10T09:00:00.000Z',
        }),
      ],
    });

    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]).toMatchObject({
      source_id: 'work-event',
      subjectRelation: 'DIRECT_WORK_ACTIVITY',
    });
    expect(compilation.contextEvents).toHaveLength(1);
    expect(compilation.contextEvents[0]?.subjectRelation).toBe('INCIDENTAL_MENTION');
    expect(compilation.coverage.missingPhases).toContain('transition');
  });

  it('retrieves a keyword-free event through a canonical source link', () => {
    const intent = interpretSubjectTimelineQuery('My time at Vanguard Robotics');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: '11111111-1111-4111-8111-111111111111',
        entityType: 'organization',
        displayName: 'Vanguard Robotics',
        aliases: [],
        confidence: 1,
      },
      directSourceIds: new Set(['linked-event']),
      items: [
        item({
          id: 'event:linked',
          sourceId: 'linked-event',
          sourceIds: ['linked-event'],
          title: 'Reproduced the memory-pool error',
          body: 'The lab test isolated a queue failure.',
        }),
      ],
    });
    expect(compilation.events[0]?.source_id).toBe('linked-event');
    expect(compilation.events[0]?.relevance).toBeGreaterThan(0.9);
  });

  it('scopes a generic career timeline to career-domain events only', () => {
    const intent = interpretSubjectTimelineQuery('Build my career timeline');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: null,
      items: [
        item({
          id: 'event:job',
          sourceId: 'job',
          title: 'Joined Vanguard Robotics',
          body: 'I started a robotics engineering role in the lab.',
          sortTime: '2025-04-01T09:00:00.000Z',
        }),
        item({
          id: 'event:relationship',
          sourceId: 'relationship',
          title: 'Dinner with Jamie',
          body: 'We talked about our relationship over dinner.',
          sortTime: '2025-03-01T09:00:00.000Z',
        }),
        item({
          id: 'event:shopping',
          sourceId: 'shopping',
          title: 'Shopping trip',
          body: 'I bought groceries at Northwind Market.',
          sortTime: '2025-02-01T09:00:00.000Z',
        }),
      ],
    });

    expect(intent.mode).toBe('EMPLOYMENT_TIMELINE');
    expect(compilation.events.map((event) => event.source_id)).toEqual(['job']);
    expect(compilation.contextEvents).toHaveLength(0);
  });

  it('keeps reference-only people on the subject timeline but labels WHY they matched', () => {
    const intent = interpretSubjectTimelineQuery('Priya timeline');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent: { ...intent, mode: 'SUBJECT_TIMELINE' },
      subject: {
        entityId: 'char-priya',
        entityType: 'person',
        displayName: 'Priya',
        aliases: [],
        confidence: 1,
        matchKind: 'exact',
      },
      directSourceIds: new Set(['concert']),
      items: [
        item({
          id: 'event:concert',
          sourceId: 'concert',
          sourceIds: ['concert'],
          title: 'Northwind Hall outing',
          body: 'I went to a concert with Maya. I thought about Priya afterward.',
          sortTime: '2026-06-01T09:00:00.000Z',
        }),
      ],
    });
    expect(compilation.events).toEqual([]);
    expect(compilation.contextEvents[0]?.subjectRelation).toBe('INCIDENTAL_MENTION');
    expect(compilation.contextEvents[0]?.whyIncluded).toContain('thought_about');
  });

  it('keeps a mention-only person as a primary subject association', () => {
    const intent = interpretSubjectTimelineQuery('Marcus timeline');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: 'char-marcus',
        entityType: 'person',
        displayName: 'Marcus',
        aliases: [],
        confidence: 1,
        matchKind: 'exact',
      },
      items: [
        item({
          id: 'event:graduation',
          sourceId: 'graduation',
          sourceIds: ['graduation'],
          title: 'Graduation',
          body: 'Marcus graduated alongside me in June 2024.',
          occurredAt: '2024-06-01T00:00:00.000Z',
        }),
      ],
    });
    expect(compilation.contextEvents).toEqual([]);
    expect(compilation.events[0]).toMatchObject({
      source_id: 'graduation',
      subjectRelation: 'SUBJECT_ASSOCIATION',
    });
    expect(compilation.events[0]?.whyIncluded).toContain('mention_only');
    expect(compilation.events[0]?.relevance).toBeGreaterThanOrEqual(0.48);
  });

  it('keeps a mention-only place as a primary subject association', () => {
    const intent = interpretSubjectTimelineQuery('Harbor City timeline');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: 'loc-harbor-city',
        entityType: 'place',
        displayName: 'Harbor City',
        aliases: [],
        confidence: 1,
        matchKind: 'exact',
      },
      items: [
        item({
          id: 'event:move',
          sourceId: 'move',
          sourceIds: ['move'],
          title: 'The move',
          body: 'Harbor City became home that spring.',
          occurredAt: '2024-03-01T00:00:00.000Z',
        }),
      ],
    });
    expect(compilation.contextEvents).toEqual([]);
    expect(compilation.events[0]).toMatchObject({
      source_id: 'move',
      subjectRelation: 'SUBJECT_ASSOCIATION',
    });
    expect(compilation.events[0]?.whyIncluded).toContain('place_mention_only');
  });

  it.each([
    ['person', 'Marcus', 'Marcus was not there for the ceremony.'],
    ['place', 'Harbor City', 'We talked about Harbor City all evening.'],
  ] as const)('keeps strong-negative %s attribution incidental', (entityType, displayName, body) => {
    const intent = interpretSubjectTimelineQuery(`${displayName} timeline`);
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: `entity-${displayName}`,
        entityType,
        displayName,
        aliases: [],
        confidence: 1,
        matchKind: 'exact',
      },
      items: [item({ id: 'event:neg', sourceId: 'neg', sourceIds: ['neg'], body })],
    });
    expect(compilation.events).toEqual([]);
    expect(compilation.contextEvents[0]?.subjectRelation).toBe('INCIDENTAL_MENTION');
  });

  it('compiles unresolved items too, deduped against resolved items', () => {
    const intent = interpretSubjectTimelineQuery('Marcus timeline');
    const resolved = item({
      id: 'event:graduation',
      sourceId: 'graduation',
      sourceIds: ['graduation', 'journal-graduation'],
      title: 'Graduation',
      body: 'Marcus graduated alongside me in June 2024.',
      occurredAt: '2024-06-01T00:00:00.000Z',
    });
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery,
      intent,
      subject: {
        entityId: 'char-marcus',
        entityType: 'person',
        displayName: 'Marcus',
        aliases: [],
        confidence: 1,
        matchKind: 'exact',
      },
      items: [resolved],
      unresolvedItems: [
        // Same evidence merged under the resolved item — must not compile twice.
        item({
          id: 'journal:journal-graduation',
          sourceId: 'journal-graduation',
          sourceIds: ['journal-graduation'],
          sourceKind: 'journal_entry',
          title: 'Graduation',
          body: 'Marcus graduated alongside me in June 2024.',
          occurredAt: null,
          occurrenceStatus: 'unresolved',
        }),
        // Undated subject evidence only present in the unresolved tray.
        item({
          id: 'journal:road-trip',
          sourceId: 'road-trip',
          sourceIds: ['road-trip'],
          sourceKind: 'journal_entry',
          title: 'Road trip',
          body: 'Marcus drove the whole way home.',
          occurredAt: null,
          occurrenceStatus: 'unresolved',
        }),
      ],
    });
    const sourceIds = [...compilation.events, ...compilation.contextEvents].map(
      (event) => event.source_id,
    );
    expect(sourceIds.sort()).toEqual(['graduation', 'road-trip']);
    const unresolved = compilation.events.find((event) => event.source_id === 'road-trip');
    expect(unresolved).toMatchObject({
      subjectRelation: 'SUBJECT_ASSOCIATION',
      occurrence_status: 'unresolved',
      occurred_at: null,
    });
  });
});

describe('subject compiler journal evidence + dedupe (round 3)', () => {
  it('finds a visible journal memory naming the subject', () => {
    const intent = interpretSubjectTimelineQuery('Northwind Clinic');
    const items = journalRowsToTimelineItems([
      {
        id: 'journal-1',
        content: 'I started at Northwind Clinic on March 3, 2025.',
        date: '2025-03-03T00:00:00.000Z',
        source: 'chat',
        tags: ['dated-event'],
        time_precision: 'day',
        time_confidence: 0.95,
        created_at: '2026-12-22T00:00:00.000Z',
        metadata: {},
      },
    ]);
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery, intent, subject: null, items,
    });
    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]).toMatchObject({ source_id: 'journal-1', time_precision: 'date' });
  });

  it('dedupes identical compiled moments from refile+backfill', () => {
    const intent = interpretSubjectTimelineQuery('Northwind Clinic');
    const rows = ['journal-1', 'journal-2'].map((id) => ({
      id,
      content: 'I started at Northwind Clinic on March 3, 2025.',
      date: '2025-03-03T00:00:00.000Z',
      source: 'chat', tags: [], time_precision: 'day', time_confidence: 0.95,
      created_at: '2026-12-22T00:00:00.000Z', metadata: {},
    }));
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery, intent, subject: null,
      items: journalRowsToTimelineItems(rows),
    });
    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]!.source_ids.sort()).toEqual(['journal-1', 'journal-2']);
  });
});

describe('subject compiler chat-echo dedupe (round 8)', () => {
  const canonicalRow = {
    id: 'journal-canonical',
    content: 'I started working as a nurse at Northwind Clinic on March 3, 2025.',
    date: '2025-03-03T00:00:00.000Z',
    source: 'chat', tags: [], time_precision: 'day', time_confidence: 0.95,
    created_at: '2026-12-22T00:00:00.000Z', metadata: {},
  };
  const compileRows = (rows: Array<Record<string, any>>) => {
    const intent = interpretSubjectTimelineQuery('Northwind Clinic');
    return compileSubjectTimeline({
      query: intent.rawQuery, intent, subject: null,
      items: journalRowsToTimelineItems(rows),
    });
  };

  it('merges a paraphrased Dec 2026 chat echo into the Mar 2025 dated memory, echo first', () => {
    const compilation = compileRows([
      {
        id: 'journal-echo',
        content: 'I began working as a nurse at Northwind Clinic in March 2025.',
        date: '2026-12-22T00:00:00.000Z',
        source: 'chat', tags: [], time_precision: 'day', time_confidence: 0.95,
        created_at: '2026-12-22T00:00:00.000Z', metadata: {},
      },
      canonicalRow,
    ]);
    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]).toMatchObject({
      source_id: 'journal-canonical',
      start_time: '2025-03-03T00:00:00.000Z',
    });
    expect(compilation.events[0]!.source_ids.sort()).toEqual([
      'journal-canonical', 'journal-echo',
    ]);
  });

  it('merges an identical chat echo even with day precision and high confidence', () => {
    const compilation = compileRows([
      canonicalRow,
      {
        ...canonicalRow,
        id: 'journal-echo',
        date: '2026-12-22T00:00:00.000Z',
      },
    ]);
    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]!.source_id).toBe('journal-canonical');
    expect(compilation.events[0]!.source_ids.sort()).toEqual([
      'journal-canonical', 'journal-echo',
    ]);
  });

  it('keeps strongly dated manual repeats of the same wording separate', () => {
    const checkup = 'I went to Northwind Clinic for a checkup today.';
    const compilation = compileRows([
      {
        id: 'journal-first', content: checkup,
        date: '2025-03-03T00:00:00.000Z',
        source: 'manual', tags: [], time_precision: 'day', time_confidence: 0.95,
        created_at: '2025-03-03T00:00:00.000Z', metadata: {},
      },
      {
        id: 'journal-second', content: checkup,
        date: '2026-12-22T00:00:00.000Z',
        source: 'manual', tags: [], time_precision: 'day', time_confidence: 0.95,
        created_at: '2026-12-22T00:00:00.000Z', metadata: {},
      },
    ]);
    expect(compilation.events).toHaveLength(2);
  });

  it('keeps a distinct later chat fact about the same subject separate', () => {
    const compilation = compileRows([
      canonicalRow,
      {
        id: 'journal-checkup',
        content: 'I went to Northwind Clinic for a checkup and my blood pressure was normal.',
        date: '2026-12-22T00:00:00.000Z',
        source: 'chat', tags: [], time_precision: 'day', time_confidence: 0.95,
        created_at: '2026-12-22T00:00:00.000Z', metadata: {},
      },
    ]);
    expect(compilation.events).toHaveLength(2);
  });

  it('keeps a repeat occurrence in a different year separate', () => {
    const compilation = compileRows([
      canonicalRow,
      {
        id: 'journal-return',
        content: 'I started working as a nurse at Northwind Clinic again in March 2026.',
        date: '2026-12-22T00:00:00.000Z',
        source: 'chat', tags: [], time_precision: 'day', time_confidence: 0.95,
        created_at: '2026-12-22T00:00:00.000Z', metadata: {},
      },
    ]);
    expect(compilation.events).toHaveLength(2);
  });

  it('merges an undated current-thread echo into the dated memory', () => {
    const intent = interpretSubjectTimelineQuery('Northwind Clinic');
    const compilation = compileSubjectTimeline({
      query: intent.rawQuery, intent, subject: null,
      items: [
        ...journalRowsToTimelineItems([canonicalRow]),
        item({
          id: 'thread:msg-1:0',
          sourceId: 'msg-1',
          sourceIds: ['msg-1'],
          sourceKind: 'timeline_event',
          sourceType: 'current_thread',
          title: 'Started nursing at Northwind Clinic in March 2025',
          body: 'I started nursing at Northwind Clinic in March 2025.',
          occurredAt: null,
          timePrecision: 'sequence_only',
          timeConfidence: 0.2,
        }),
      ],
    });
    expect(compilation.events).toHaveLength(1);
    expect(compilation.events[0]!.source_id).toBe('journal-canonical');
    expect(compilation.events[0]!.source_ids.sort()).toEqual([
      'journal-canonical', 'msg-1',
    ]);
  });
});
