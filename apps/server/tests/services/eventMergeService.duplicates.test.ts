import { describe, expect, it } from 'vitest';

import { buildEventDuplicateGroups, type EventDuplicateRow } from '../../src/services/eventMergeService';

function row(overrides: Partial<EventDuplicateRow> & { id: string }): EventDuplicateRow {
  return {
    title: null,
    summary: null,
    start_time: '2026-03-14T20:00:00.000Z',
    created_at: '2026-03-15T08:00:00.000Z',
    people: [],
    locations: [],
    activities: [],
    metadata: { thread_id: 'thread-a' },
    ...overrides,
  };
}

describe('buildEventDuplicateGroups', () => {
  it('groups paraphrased captures of the same moment, canonical first', () => {
    const groups = buildEventDuplicateGroups([
      row({
        id: 'b-dup',
        title: 'Vanguard Robotics demo day with Marcus',
        summary: 'Showed the rover prototype to Marcus at the Vanguard Robotics demo day.',
        people: ['p-marcus'],
      }),
      row({
        id: 'a-dup',
        title: 'Vanguard Robotics demo day',
        summary: 'Rover prototype demo with Marcus at Vanguard Robotics demo day.',
        people: ['p-marcus'],
      }),
      row({
        id: 'c-other',
        title: 'Hiking with Jamie',
        summary: 'Long trail hike with Jamie in the mountains.',
        start_time: '2026-05-02T15:00:00.000Z',
        people: ['p-jamie'],
      }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].match_type).toBe('duplicate');
    expect(groups[0].events.map((e) => e.id)).toEqual(['a-dup', 'b-dup']);
  });

  it('returns no groups when nothing repeats', () => {
    const groups = buildEventDuplicateGroups([
      row({ id: 'x', title: 'MemoVault launch party', summary: 'Launch party for MemoVault.' }),
      row({
        id: 'y',
        title: 'Hiking with Jamie',
        summary: 'Trail hike with Jamie.',
        start_time: '2026-07-01T15:00:00.000Z',
      }),
    ]);
    expect(groups).toEqual([]);
  });

  it('does not offer cross-thread recaps the physical-merge policy refuses', () => {
    const groups = buildEventDuplicateGroups([
      row({ id: 'r1', title: 'Recap of this thread', summary: 'Recap of this thread.', metadata: { thread_id: 't1' } }),
      row({ id: 'r2', title: 'Recap of this thread', summary: 'Recap of this thread.', metadata: { thread_id: 't2' } }),
    ]);
    expect(groups).toEqual([]);
  });
});
