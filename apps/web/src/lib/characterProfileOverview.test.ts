import { describe, expect, it } from 'vitest';

import {
  buildCharacterProfileOverview,
  identityWarningsFor,
} from './characterProfileOverview';

describe('characterProfileOverview', () => {
  it('surfaces handles with recorded provenance and admits missing provenance', () => {
    const overview = buildCharacterProfileOverview({
      name: 'Jamie Example',
      social_media: { instagram: 'jamie.codes', github: 'jamie-example' },
      metadata: {
        social_media_provenance: {
          instagram: {
            source: 'user_confirmed',
            via: 'mcp:claude',
            attached_at: '2026-12-26T00:00:00Z',
          },
        },
      },
    });

    expect(overview.handles.map((h) => h.platform)).toEqual(['instagram', 'github']);
    expect(overview.handles[0].provenance).toContain('You confirmed this account');
    expect(overview.handles[0].provenance).toContain('mcp:claude');
    expect(overview.handles[1].provenance).toContain('Source not recorded');
    expect(overview.integrations).toEqual([
      {
        source: 'mcp:claude',
        detail: 'Instagram account @jamie.codes attached through this integration',
      },
    ]);
  });

  it('reads social accounts from metadata when top-level is absent', () => {
    const overview = buildCharacterProfileOverview({
      name: 'Jamie Example',
      metadata: { social_media: { tiktok: 'jamie' } },
    });
    expect(overview.handles[0].url).toBe('https://www.tiktok.com/@jamie');
  });

  it('reports relationships and events together with provenance, newest first', () => {
    const overview = buildCharacterProfileOverview({
      name: 'Jamie Example',
      relationships: [
        { character_name: 'Robin Example', relationship_type: 'friend', status: 'active' },
      ],
      shared_memories: [
        { date: '2024-05-01', summary: 'Older memory', occurrenceStatus: 'unresolved' },
        {
          date: '2026-01-02',
          summary: 'Gallery night',
          occurrenceStatus: 'confirmed',
          canonicalEventId: 'evt-1',
        },
      ],
    });

    expect(overview.relationships[0]).toMatchObject({
      label: 'friend',
      value: 'Robin Example',
    });
    expect(overview.relationships[0].provenance).toContain('active');
    expect(overview.eventsTogether.map((e) => e.summary)).toEqual([
      'Gallery night',
      'Older memory',
    ]);
    expect(overview.eventsTogether[0].provenance).toContain('Canonical event');
    expect(overview.eventsTogether[1].provenance).toContain('not confirmed');
  });

  it('claims an era only when a dated shared memory falls inside it', () => {
    const overview = buildCharacterProfileOverview(
      {
        name: 'Jamie Example',
        shared_memories: [{ date: '2025-06-15', summary: 'Studio session' }],
      },
      {
        eras: [
          { title: 'Early years', time_start: '2020-01-01', time_end: '2022-12-31' },
          { title: 'Studio era', time_start: '2025-01-01', time_end: null, is_current: true },
        ],
      },
    );

    expect(overview.eras).toHaveLength(1);
    expect(overview.eras[0].title).toBe('Studio era');
    expect(overview.eras[0].sharedMemoryCount).toBe(1);
    expect(overview.yearsTogether).toEqual([{ year: 2025, sharedMemoryCount: 1 }]);
  });

  it('falls back to plain years when canonical eras are unavailable', () => {
    const overview = buildCharacterProfileOverview({
      name: 'Jamie Example',
      shared_memories: [{ date: '2023-03-01' }, { date: '2023-09-01' }],
    });
    expect(overview.eras).toEqual([]);
    expect(overview.yearsTogether).toEqual([{ year: 2023, sharedMemoryCount: 2 }]);
  });
});

describe('identityWarningsFor (confirm-only)', () => {
  it('flags a duplicate self card', () => {
    const warnings = identityWarningsFor({ name: 'You (Alex)' });
    expect(warnings.map((w) => w.kind)).toEqual(['self_name']);
    expect(warnings[0].action).toContain('Nothing merges or moves automatically');
  });

  it('flags a kinship-title-only card as a possible duplicate of a named relative', () => {
    expect(identityWarningsFor({ name: 'Mom' }).map((w) => w.kind)).toEqual([
      'kinship_title_only',
    ]);
  });

  it('flags a trip/event filed as a person', () => {
    expect(identityWarningsFor({ name: 'Kyoto Trip' }).map((w) => w.kind)).toEqual([
      'possible_event_or_trip',
    ]);
  });

  it('flags a brand product filed as a person, but not a surname that matches', () => {
    expect(identityWarningsFor({ name: 'Amazon Ring' }).map((w) => w.kind)).toEqual([
      'possible_place_or_org',
    ]);
    expect(identityWarningsFor({ name: 'Jamie Ring' })).toEqual([]);
  });

  it('flags a full-name alias sharing nothing with the card name as possible pollution', () => {
    const warnings = identityWarningsFor({
      name: 'Ben',
      alias: ['Ben Example', 'Marcus Other'],
    });
    // "Ben Example" plausibly expands the card name; "Marcus Other" does not.
    expect(warnings.map((w) => w.kind)).toEqual(['full_name_alias']);
    expect(warnings[0].message).toContain('Marcus Other');
  });

  it('flags an alias that is exactly another card name, without merging', () => {
    const warnings = identityWarningsFor(
      { name: 'Ben', alias: ['Marcus Other'] },
      ['Marcus Other'],
    );
    expect(warnings.map((w) => w.kind)).toEqual(['alias_matches_other_card']);
  });

  it('warns that a shared given name is not identity (relative conflation guard)', () => {
    const warnings = identityWarningsFor({ name: 'Maya Parent' }, ['Maya Cousin']);
    expect(warnings.map((w) => w.kind)).toEqual(['shared_given_name']);
    expect(warnings[0].message).toContain('does not make them the same person');
  });

  it('stays quiet for an ordinary named person', () => {
    expect(
      identityWarningsFor({ name: 'Jamie Example', alias: ['Jamie'] }, ['Robin Example']),
    ).toEqual([]);
  });
});
