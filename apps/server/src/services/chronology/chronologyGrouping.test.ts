import { describe, expect, it } from 'vitest';

import {
  aboutTierRange,
  classifyReferenceTier,
  dedupeReferences,
  distinguishSameName,
  groupReferencesByTime,
  validOccurredAt,
  weekendKey,
  type ChronologyReference,
} from './chronologyGrouping';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const ref = (
  citationId: string,
  title: string,
  occurredAt: string | null,
  excerpt = '',
  provenance = 'chat',
): ChronologyReference => ({ citationId, title, excerpt: excerpt || title, occurredAt, provenance });

describe('validOccurredAt', () => {
  it('rejects future and impossible dates, keeps real ones', () => {
    expect(validOccurredAt('2027-06-01', NOW)).toBeNull();
    expect(validOccurredAt('2026-02-31', NOW)).toBeNull();
    expect(validOccurredAt('not-a-date', NOW)).toBeNull();
    expect(validOccurredAt('2026-11-16', NOW)).toBe('2026-11-16');
    expect(validOccurredAt(null, NOW)).toBeNull();
  });
});

describe('classifyReferenceTier — about vs mentioned vs linked-only', () => {
  const names = ['Vanguard Robotics'];
  it('employer subject story is about; housing/before anchors are mentioned', () => {
    expect(
      classifyReferenceTier(
        { title: 'Started at Vanguard Robotics', excerpt: 'Started at Vanguard Robotics as a technician.' },
        names,
      ).tier,
    ).toBe('about');
    expect(
      classifyReferenceTier(
        { title: 'Studio hunt', excerpt: 'She suggested a studio near Vanguard Robotics, close to work.' },
        names,
      ).tier,
    ).toBe('mentioned');
    expect(
      classifyReferenceTier(
        { title: 'Prior role', excerpt: 'It was my longest robotics role before Vanguard Robotics.' },
        names,
      ).tier,
    ).toBe('mentioned');
    expect(
      classifyReferenceTier(
        { title: 'Career chronology', excerpt: 'A long summary with no employer named.' },
        names,
      ).tier,
    ).toBe('linked-only');
  });
});

describe('dedupe + about-tier range (employer Nov–Dec only)', () => {
  it('collapses duplicates, tangential mentions cannot extend the range', () => {
    const rows = [
      ref('old', 'Career chronology update', '2014-01-01', 'Career chronology with no employer named.'),
      ref('prior', 'Prior role', '2025-01-01', 'Longest role before Vanguard Robotics.'),
      ref('start1', 'Started at Vanguard Robotics', '2026-11-16', 'Started at Vanguard Robotics.'),
      ref('start2', 'Started at Vanguard Robotics', '2026-11-16', 'Started at Vanguard Robotics.'),
      ref('start3', 'Started at Vanguard Robotics!', '2026-11-16', 'Started at Vanguard Robotics', 'journal'),
      ref('housing', 'Studio hunt', '2026-12-01', 'Studio near Vanguard Robotics.'),
      ref('work', 'Vanguard Robotics calibration', '2026-12-16', 'Vanguard Robotics calibration and thermal testing.'),
      ref('undated', 'Vanguard Robotics note', null, 'Vanguard Robotics note, no date.'),
    ];
    const { references, flags } = dedupeReferences(rows, ['Vanguard Robotics'], NOW);
    // 8 rows → 6 unique (start filed 3× collapses to 1 with duplicateCount 2)
    expect(references).toHaveLength(6);
    const start = references.find((r) => r.citationId === 'start1');
    expect(start?.duplicateCount).toBe(2);
    expect(start?.provenances.sort()).toEqual(['chat', 'journal']);
    expect(references[references.length - 1].citationId).toBe('undated');

    const range = aboutTierRange(references);
    expect(range.firstAt).toBe('2026-11-16');
    expect(range.lastAt).toBe('2026-12-16');
    expect(range.rangeLabel).toBe('2026-11-16 → 2026-12-16');
    expect(flags.some((f) => f.kind === 'same-content-different-dates')).toBe(false);
    expect(range.flags.some((f) => f.kind === 'mentioned-before-about-range')).toBe(true);
  });

  it('same content under different dates is a flagged contradiction, both survive', () => {
    const { references, flags } = dedupeReferences(
      [
        ref('a', 'Jamie at the show', '2019-05-04'),
        ref('b', 'Jamie at the show', '2021-05-04'),
        ref('future', 'Jamie tomorrow', '2027-01-01'),
      ],
      ['Jamie'],
      NOW,
    );
    expect(references.filter((r) => r.title === 'Jamie at the show')).toHaveLength(2);
    expect(flags.some((f) => f.kind === 'same-content-different-dates')).toBe(true);
    expect(flags.some((f) => f.kind === 'future-or-impossible-date')).toBe(true);
    expect(references.find((r) => r.citationId === 'future')?.occurredAt).toBeNull();
  });
});

describe('groupReferencesByTime', () => {
  const { references } = dedupeReferences(
    [
      ref('s1', 'Marcus summer drives', '2026-07-11', 'Thought about Marcus driving home from the studio.'), // Sat
      ref('s2', 'Marcus again', '2026-07-12', 'Marcus on Sunday.'), // Sun, same weekend
      ref('s3', 'Marcus weekday', '2026-07-15', 'Marcus midweek.'),
      ref('old', 'Marcus school', '2019-09-01', 'Met Marcus at school.'),
      ref('none', 'Marcus note', null, 'Marcus, undated.'),
    ],
    ['Marcus'],
    NOW,
  );

  it('groups by year, undated last', () => {
    const groups = groupReferencesByTime(references, 'year');
    expect(groups.map((g) => g.key)).toEqual(['2019', '2026', 'undated']);
    expect(groups[1].references).toHaveLength(3);
  });

  it('groups by month with human labels', () => {
    const groups = groupReferencesByTime(references, 'month');
    expect(groups.map((g) => g.label)).toEqual(['September 2019', 'July 2026', 'Undated']);
  });

  it('groups Sat+Sun into one weekend, weekdays into their month', () => {
    expect(weekendKey('2026-07-11')?.key).toBe('weekend:2026-07-11');
    expect(weekendKey('2026-07-12')?.key).toBe('weekend:2026-07-11');
    expect(weekendKey('2026-07-15')).toBeNull();
    const groups = groupReferencesByTime(references, 'weekend');
    const weekend = groups.find((g) => g.key === 'weekend:2026-07-11');
    expect(weekend?.references.map((r) => r.citationId).sort()).toEqual(['s1', 's2']);
    expect(groups[groups.length - 1].kind).toBe('undated');
  });

  it('groups by era; outside-era references fall to year, never forced', () => {
    const groups = groupReferencesByTime(references, 'era', [
      { name: 'Studio Summer', startAt: '2026-06-01', endAt: '2026-08-31' },
    ]);
    expect(groups.map((g) => g.key)).toEqual(['2019', 'era:Studio Summer', 'undated']);
    expect(groups[1].references).toHaveLength(3);
  });
});

describe('distinguishSameName', () => {
  const candidates = [
    {
      id: 'uncle',
      name: 'Tio Marco',
      aliases: ['Tío Marco'],
      contextTerms: ['uncle', 'family dinner'],
    },
    {
      id: 'artist',
      name: 'Marco Reyes',
      aliases: ['Nocturno', 'Sombra'],
      contextTerms: ['show', 'stage'],
      activeFrom: '2024-01-01',
    },
  ];

  it('alias wins: Nocturno/Sombra is Marco Reyes, not the uncle', () => {
    const result = distinguishSameName(
      { text: 'Nocturno played the late set', occurredAt: '2026-10-31' },
      candidates,
    );
    expect(result.ambiguous).toBe(false);
    expect(result.pick?.id).toBe('artist');
  });

  it('relation context wins: uncle at family dinner', () => {
    const result = distinguishSameName(
      { text: 'Tio Marco at the family dinner', occurredAt: '2025-12-25' },
      candidates,
    );
    expect(result.pick?.id).toBe('uncle');
  });

  it('bare first name with no context is ambiguous — flagged, never guessed', () => {
    const result = distinguishSameName({ text: 'Marco called', occurredAt: '2026-01-01' }, candidates);
    expect(result.ambiguous).toBe(true);
    expect(result.pick).toBeNull();
    expect(result.flag?.kind).toBe('ambiguous-same-name');
  });

  it('mom vs cousin: relation term distinguishes same first name', () => {
    const result = distinguishSameName(
      { text: 'Maria Santos, my mom, called about the house', occurredAt: '2026-12-01' },
      [
        { id: 'mom', name: 'Maria Santos', aliases: ['Mom'], contextTerms: ['mom', 'mother'] },
        { id: 'cousin', name: 'Maria', aliases: [], contextTerms: ['cousin'] },
      ],
    );
    expect(result.pick?.id).toBe('mom');
  });
});
