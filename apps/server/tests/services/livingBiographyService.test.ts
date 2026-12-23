import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BiographyOutput } from '../../src/services/biographyFoundationService';

// ── Chainable Supabase mock (mirrors recallQueryRouter.test.ts pattern) ───────

type TableResult = { data: any; error: any; count?: number };

function makeChain(result: TableResult) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    contains: () => chain,
    or: () => chain,
    in: () => chain,
    not: () => chain,
    is: () => chain,
    gt: () => chain,
    gte: () => chain,
    order: () => chain,
    limit: () => chain,
    single: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (v: TableResult) => void) => resolve(result),
  };
  return chain;
}

let tableResults: Record<string, TableResult> = {};

vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => makeChain(tableResults[table] ?? { data: [], error: null, count: 0 })),
  },
}));

vi.mock('../../src/services/chronologyV2/stitchedTimelineService', () => ({
  stitchedTimelineService: {
    getStitchedTimeline: vi.fn(async () => ({ items: [], unresolved_items: [] })),
  },
}));

const { getBiography, generateBiography } = vi.hoisted(() => ({
  getBiography: vi.fn(),
  generateBiography: vi.fn(),
}));

vi.mock('../../src/services/biographyFoundationService', async () => {
  const actual = await vi.importActual<any>('../../src/services/biographyFoundationService');
  return {
    ...actual,
    biographyFoundationService: { getBiography, generateBiography },
  };
});

import { stitchedTimelineService } from '../../src/services/chronologyV2/stitchedTimelineService';
import {
  getLivingBiographyCard,
  getNarrativeIdentityRecall,
  formatNarrativeIdentityRecall,
  deriveCurrentChapter,
  shouldRefreshBiography,
  getBiographyChanges,
} from '../../src/services/livingBiographyService';

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeBio(overrides: Partial<BiographyOutput> = {}): BiographyOutput {
  return {
    facts: {
      identity: { name: 'Abel Mendoza', location: 'Los Angeles', education: null, employment: null, sourceEntryIds: [] },
      relationships: [
        { name: 'Grandma Rose', type: 'family', status: 'active', characterId: 'c1', relationshipId: 'r1', sourceMemoryIds: ['m1', 'm2', 'm3'] },
        { name: 'Sam Chen', type: 'partner', status: 'active', characterId: 'c2', relationshipId: 'r2', sourceMemoryIds: ['m4', 'm5'] },
        { name: 'Old Friend', type: 'friend', status: 'ended', characterId: 'c3', relationshipId: 'r3', sourceMemoryIds: ['m6'] },
      ],
      keyEvents: [
        { title: 'Started at LifeLedger', eventType: 'career_event', date: '2026-05-01', connection: null, confidence: 0.9, sourceEntryIds: [] },
        { title: 'Moved in with Grandma Rose', eventType: 'living_event', date: '2026-04-01', connection: 'Grandma Rose', confidence: 0.9, sourceEntryIds: [] },
      ],
      livingSituation: 'Living with Grandma Rose',
      upcomingEvents: ['Ship MemoVault beta'],
      sourceEntryCount: 42,
    },
    themes: [
      { theme: 'career rebuilding', evidence: ['e1', 'e2'], frequency: 5 },
      { theme: 'family closeness', evidence: ['e3'], frequency: 3 },
    ],
    periods: [
      { label: 'Early 2026', startDate: '2026-01-01', endDate: '2026-03-31', eventCount: 4, dominantTheme: 'job searching' },
      { label: 'Spring 2026', startDate: '2026-04-01', endDate: '2026-06-01', eventCount: 6, dominantTheme: 'career rebuilding' },
    ],
    snapshot: 'Abel has been rebuilding his career...',
    snapshotWordCount: 120,
    generatedAt: '2026-06-01T00:00:00.000Z',
    sourceEntryIds: [],
    timelineEventIds: [],
    characterIds: ['c1', 'c2', 'c3'],
    relationshipIds: ['r1', 'r2', 'r3'],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  tableResults = {};
});

// ── Card projection ───────────────────────────────────────────────────────────

describe('getLivingBiographyCard', () => {
  it('returns hasEnoughData: false with nulls when no biography exists yet', async () => {
    getBiography.mockResolvedValue(null);

    const card = await getLivingBiographyCard('user-1');

    expect(card.hasEnoughData).toBe(false);
    expect(card.name).toBeNull();
    expect(card.currentChapter).toBeNull();
    expect(card.topThemes).toEqual([]);
    expect(card.keyPeople).toEqual([]);
  });

  it('falls back to live journal/character evidence when no snapshot exists yet', async () => {
    getBiography.mockResolvedValue(null);
    generateBiography.mockResolvedValue(null);
    tableResults.journal_entries = {
      data: [
        { id: 'j1', summary: 'Started a new job at Vanguard Robotics', content: 'Started a new job…', date: '2026-06-02T00:00:00.000Z', created_at: '2026-06-02T00:00:00.000Z' },
        { id: 'j2', summary: null, content: 'Grabbed coffee with Jamie and talked about the move', date: '2026-06-01T00:00:00.000Z', created_at: '2026-06-01T00:00:00.000Z' },
      ],
      error: null,
      count: 2,
    };
    tableResults.characters = {
      data: [
        { id: 'self-1', name: 'Marcus Reed', metadata: { is_self: true }, status: 'active' },
        { id: 'c1', name: 'Jamie Park', archetype: 'friend', role: 'friend', metadata: {}, status: 'active', importance_score: 50, updated_at: '2026-06-01T00:00:00.000Z' },
      ],
      error: null,
    };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('fresh-user-1');

    expect(card.hasEnoughData).toBe(true);
    expect(card.name).toBe('Marcus Reed');
    expect(card.currentChapter).toBeNull();
    expect(card.topThemes).toEqual([]);
    expect(card.recentDevelopments).toEqual([
      'Started a new job at Vanguard Robotics',
      'Grabbed coffee with Jamie and talked about the move',
    ]);
    expect(card.keyPeople.map(p => p.name)).toEqual(['Jamie Park']);
    expect(card.sourceEntryCount).toBe(2);
    // Guarded bootstrap kicked exactly once for this user.
    expect(generateBiography).toHaveBeenCalledTimes(1);
    expect(generateBiography).toHaveBeenCalledWith('fresh-user-1');
    await getLivingBiographyCard('fresh-user-1');
    expect(generateBiography).toHaveBeenCalledTimes(1);
  });

  it('derives a story from timeline memories and a casual-depth person when the journal is empty', async () => {
    // Fresh-account shape that rendered "Not enough lore yet" live: facts
    // landed as timeline memories (no journal rows) and the one person is
    // casual-depth with low importance, which deriveKeyPeople filters out.
    getBiography.mockResolvedValue(null);
    generateBiography.mockResolvedValue(null);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.characters = {
      data: [
        { id: 'self-1', name: 'Marcus Reed', metadata: { is_self: true }, status: 'active' },
        {
          id: 'c1', name: 'Jamie Park', archetype: 'friend', role: 'friend', metadata: {},
          status: 'active', importance_score: 0, relationship_depth: 'casual',
          updated_at: '2026-06-01T00:00:00.000Z',
        },
      ],
      error: null,
    };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };
    vi.mocked(stitchedTimelineService.getStitchedTimeline).mockResolvedValueOnce({
      items: [
        { id: 't1', title: 'Started at Vanguard Robotics', body: '', sortTime: '2026-06-01T00:00:00.000Z' },
      ],
      unresolved_items: [
        { id: 't2', title: 'Coffee with Jamie Park', body: '', sortTime: '2026-06-02T00:00:00.000Z' },
        // Same memory arriving twice counts once.
        { id: 't3', title: 'Coffee with Jamie Park', body: '', sortTime: '2026-06-02T00:00:00.000Z' },
      ],
    } as never);

    const card = await getLivingBiographyCard('fresh-user-timeline');

    expect(card.hasEnoughData).toBe(true);
    expect(card.recentDevelopments).toEqual([
      'Started at Vanguard Robotics',
      'Coffee with Jamie Park',
    ]);
    expect(card.keyPeople.map(p => p.name)).toEqual(['Jamie Park']);
    expect(card.evidence).toEqual({ journalEntries: 0, timelineMemories: 2, people: 1 });
  });

  it('keeps the story when the timeline read fails but journal evidence exists', async () => {
    getBiography.mockResolvedValue(null);
    generateBiography.mockResolvedValue(null);
    tableResults.journal_entries = {
      data: [
        { id: 'j1', summary: 'Joined the MemoVault beta', content: 'Joined…', date: '2026-06-02T00:00:00.000Z', created_at: '2026-06-02T00:00:00.000Z' },
      ],
      error: null,
      count: 1,
    };
    tableResults.characters = { data: [], error: null };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };
    vi.mocked(stitchedTimelineService.getStitchedTimeline)
      .mockRejectedValueOnce(new Error('stitched unavailable'));

    const card = await getLivingBiographyCard('fresh-user-stitched-down');

    expect(card.hasEnoughData).toBe(true);
    expect(card.recentDevelopments).toEqual(['Joined the MemoVault beta']);
    expect(card.evidenceUnavailable).toBeUndefined();
  });

  it('marks an empty card evidenceUnavailable when sources fail, not as no lore', async () => {
    getBiography.mockResolvedValue(null);
    tableResults.journal_entries = { data: null, error: { message: 'journal read failed' }, count: null };
    tableResults.characters = { data: null, error: { message: 'characters read failed' } };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };
    vi.mocked(stitchedTimelineService.getStitchedTimeline)
      .mockRejectedValueOnce(new Error('stitched unavailable'));

    const card = await getLivingBiographyCard('fresh-user-sources-down');

    expect(card.hasEnoughData).toBe(false);
    expect(card.evidenceUnavailable).toBe(true);
    expect(card.evidence).toEqual({ journalEntries: 0, timelineMemories: 0, people: 0 });
    expect(generateBiography).not.toHaveBeenCalled();
  });

  it('still reports not-enough-data when there is no snapshot and no live evidence', async () => {
    getBiography.mockResolvedValue(null);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.characters = {
      data: [{ id: 'self-1', name: 'Marcus Reed', metadata: { is_self: true }, status: 'active' }],
      error: null,
    };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('fresh-user-empty');

    expect(card.hasEnoughData).toBe(false);
    expect(card.recentDevelopments).toEqual([]);
    expect(card.keyPeople).toEqual([]);
    expect(generateBiography).not.toHaveBeenCalled();
  });

  it('projects the card from the existing biography snapshot — never invents data', async () => {
    const bio = makeBio();
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('user-1');

    expect(card.hasEnoughData).toBe(true);
    expect(card.name).toBe('Abel Mendoza');
    expect(card.topThemes).toEqual(['career rebuilding', 'family closeness']);
    expect(card.currentFocus).toEqual(['Ship MemoVault beta']);
    expect(card.lastUpdated).toBe(bio.generatedAt);
  });

  it('prefers live active quests over stale snapshot upcoming events', async () => {
    const bio = makeBio({
      facts: {
        ...makeBio().facts,
        upcomingEvents: ['Job interview with Northwind Labs (position TBD)'],
      },
    });
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = {
      data: [{ title: 'Finish career lore review' }, { title: 'Ship MemoVault beta' }],
      error: null,
    };

    const card = await getLivingBiographyCard('user-1');

    expect(card.currentFocus).toEqual(['Finish career lore review', 'Ship MemoVault beta']);
  });

  it('filters known-stale focus strings even when they remain in the snapshot', async () => {
    const bio = makeBio({
      facts: {
        ...makeBio().facts,
        upcomingEvents: ['Job interview with Epirus (position TBD)', 'Family weekend plans'],
      },
    });
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('user-1');

    expect(card.currentFocus).toEqual(['Family weekend plans']);
    expect(card.currentFocus.join(' ')).not.toMatch(/epirus/i);
  });

  it('excludes ended relationships and ranks key people by evidence strength', async () => {
    const bio = makeBio();
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('user-1');

    const names = card.keyPeople.map(p => p.name);
    expect(names).toEqual(['Grandma Rose', 'Sam Chen']);
    expect(names).not.toContain('Old Friend');
  });

  it('dedupes key people and filters wrong-domain interests from the home card', async () => {
    const bio = makeBio({
      facts: {
        ...makeBio().facts,
        relationships: [
          { name: 'Cyberpunk', type: 'interest', status: 'active', characterId: 'bad-1', relationshipId: 'r-bad', sourceMemoryIds: ['m0', 'm1', 'm2', 'm3'] },
          { name: 'Shana', type: 'friend', status: 'active', characterId: 'c1', relationshipId: 'r1', sourceMemoryIds: ['m1'] },
          { name: 'Shana', type: 'friend', status: 'active', characterId: 'c2', relationshipId: 'r2', sourceMemoryIds: ['m1', 'm2'] },
          { name: 'Renna', type: 'friend', status: 'active', characterId: 'c3', relationshipId: 'r3', sourceMemoryIds: ['m3'] },
        ],
      },
    });
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('user-1');

    expect(card.keyPeople.map(p => p.name)).toEqual(['Shana', 'Renna']);
    expect(card.keyPeople).toHaveLength(2);
  });

  it('orders recent developments newest-first from key events', async () => {
    const bio = makeBio();
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const card = await getLivingBiographyCard('user-1');

    expect(card.recentDevelopments[0]).toContain('Started at LifeLedger');
    expect(card.recentDevelopments[1]).toContain('Moved in with Grandma Rose (with Grandma Rose)');
  });
});

describe('Narrative Recall v2 identity projection', () => {
  it('compresses identity into ranked, readable sections without persistence metadata', () => {
    const bio = makeBio({
      facts: {
        ...makeBio().facts,
        identity: {
          name: 'Marcus Reed',
          location: 'Portland',
          education: 'Computer Science graduate',
          employment: 'robotics engineer',
          sourceEntryIds: [],
        },
      },
    });
    const card = {
      name: 'Marcus Reed',
      currentChapter: { label: 'Career Rebuilding and Building Chapter', evidence: ['Prepare for interviews'] },
      topThemes: ['robotics', 'building MemoVault', 'creative work'],
      keyPeople: [
        { name: 'Jamie Park', relationship: 'friend', status: 'active' },
        { name: 'Morgan Reed', relationship: 'family', status: 'active' },
        { name: 'Taylor Quinn', relationship: 'professional mentor', status: 'active' },
      ],
      currentFocus: ['Prepare for robotics interviews', 'Ship MemoVault beta'],
      recentDevelopments: ['Completed a technical prototype'],
      lastUpdated: bio.generatedAt,
      hasEnoughData: true,
    };

    const content = formatNarrativeIdentityRecall(card, bio);

    expect(content).toContain('## Core identity');
    expect(content).toContain('## Current chapter');
    expect(content).toContain('Friends: Jamie Park');
    expect(content).toContain('Family: Morgan Reed');
    expect(content).toContain('Professional: Taylor Quinn');
    expect(content).not.toMatch(/pending|dismissed|superseded|source_memory_ids/i);
    expect(content.split(/\s+/).length).toBeLessThan(140);
  });

  it('returns content and explainability from one biography read model', async () => {
    const bio = makeBio({
      facts: {
        ...makeBio().facts,
        identity: { ...makeBio().facts.identity, name: 'Marcus Reed' },
      },
    });
    getBiography.mockResolvedValue(bio);
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };
    tableResults.quests = { data: [], error: null };

    const recall = await getNarrativeIdentityRecall('user-1');

    expect(getBiography).toHaveBeenCalledTimes(1);
    expect(recall.content).toContain('Marcus Reed');
    expect(recall.card.hasEnoughData).toBe(true);
    expect(recall.provenance).toEqual({
      sourceEntryCount: 42,
      timelineEventCount: 2,
      relationshipCount: 3,
      generatedAt: bio.generatedAt,
    });
  });
});

describe('Narrative recall without a snapshot', () => {
  it('summarizes live evidence instead of claiming there is none', async () => {
    getBiography.mockResolvedValue(null);
    generateBiography.mockResolvedValue(null);
    tableResults.journal_entries = {
      data: [{ id: 'j1', summary: 'Started a new job at Vanguard Robotics', content: '…', date: '2026-06-02T00:00:00.000Z', created_at: '2026-06-02T00:00:00.000Z' }],
      error: null,
      count: 1,
    };
    tableResults.characters = {
      data: [
        { id: 'self-1', name: 'Marcus Reed', metadata: { is_self: true }, status: 'active' },
        { id: 'c1', name: 'Jamie Park', archetype: 'friend', role: 'friend', metadata: {}, status: 'active', importance_score: 50 },
      ],
      error: null,
    };
    tableResults.character_relationships = { data: [], error: null };
    tableResults.quests = { data: [], error: null };

    const recall = await getNarrativeIdentityRecall('fresh-user-recall');

    expect(recall.card.hasEnoughData).toBe(true);
    expect(recall.content).toContain('Marcus Reed');
    expect(recall.content).toContain('Started a new job at Vanguard Robotics');
    expect(recall.content).toContain('Jamie Park');
    expect(recall.provenance.sourceEntryCount).toBe(1);
    expect(recall.provenance.relationshipCount).toBe(1);
  });
});

// ── Life chapter detection ────────────────────────────────────────────────────

describe('deriveCurrentChapter', () => {
  it('prefers the most recent life period dominant theme, transformed — not invented', () => {
    const bio = makeBio();

    const chapter = deriveCurrentChapter(bio);

    expect(chapter?.label).toBe('Career Rebuilding Era');
    expect(chapter?.evidence[0]).toContain('Spring 2026');
  });

  it('does not double-suffix a theme that already reads like a chapter label', () => {
    const bio = makeBio({
      periods: [
        { label: 'Now', startDate: '2026-05-01', endDate: '2026-06-01', eventCount: 2, dominantTheme: 'Active Family Period' },
      ],
    });

    const chapter = deriveCurrentChapter(bio);

    expect(chapter?.label).toBe('Active Family Period');
    expect(chapter?.label).not.toContain('Era Era');
  });

  it('falls back to the strongest recurring theme when no period has a dominant theme', () => {
    const bio = makeBio({
      periods: [
        { label: 'Now', startDate: '2026-05-01', endDate: '2026-06-01', eventCount: 2, dominantTheme: null as any },
      ],
    });

    const chapter = deriveCurrentChapter(bio);

    expect(chapter?.label).toBe('Career Rebuilding Era');
    expect(chapter?.evidence).toEqual(['e1', 'e2']);
  });

  it('returns null when there is no period or theme evidence to draw from', () => {
    const bio = makeBio({ periods: [], themes: [] });

    expect(deriveCurrentChapter(bio)).toBeNull();
  });

  it('lets multiple live focus signals outrank a stale historical chapter', () => {
    const bio = makeBio({
      periods: [
        { label: 'Last year', startDate: '2025-01-01', endDate: '2025-12-31', eventCount: 8, dominantTheme: 'family' },
      ],
    });

    const chapter = deriveCurrentChapter(bio, [
      'Prepare for a robotics interview',
      'Ship the MemoVault beta',
      'Finish recording a new song',
    ]);

    expect(chapter?.label).toBe('Career Rebuilding, Building, and Creative Work Chapter');
    expect(chapter?.evidence).toHaveLength(3);
  });
});

// ── Auto-refresh thresholds ───────────────────────────────────────────────────

describe('shouldRefreshBiography', () => {
  it('does not refresh within the minimum cooldown window, regardless of new evidence', async () => {
    const recent = new Date(Date.now() - 1 * 3_600_000).toISOString();
    tableResults.journal_entries = { data: [], error: null, count: 99 };
    tableResults.resolved_events = { data: [], error: null, count: 99 };

    expect(await shouldRefreshBiography('user-1', recent)).toBe(false);
  });

  it('refreshes once the cooldown has passed and enough new journal entries exist', async () => {
    const stale = new Date(Date.now() - 48 * 3_600_000).toISOString();
    tableResults.journal_entries = { data: [], error: null, count: 5 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };

    expect(await shouldRefreshBiography('user-1', stale)).toBe(true);
  });

  it('refreshes once the cooldown has passed and enough new timeline events exist', async () => {
    const stale = new Date(Date.now() - 48 * 3_600_000).toISOString();
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 3 };

    expect(await shouldRefreshBiography('user-1', stale)).toBe(true);
  });

  it('does not refresh past cooldown when neither threshold is met', async () => {
    const stale = new Date(Date.now() - 48 * 3_600_000).toISOString();
    tableResults.journal_entries = { data: [], error: null, count: 1 };
    tableResults.resolved_events = { data: [], error: null, count: 0 };

    expect(await shouldRefreshBiography('user-1', stale)).toBe(false);
  });

  it('refreshes with a single new timeline event once cooldown has passed', async () => {
    const stale = new Date(Date.now() - 48 * 3_600_000).toISOString();
    tableResults.journal_entries = { data: [], error: null, count: 0 };
    tableResults.resolved_events = { data: [], error: null, count: 1 };

    expect(await shouldRefreshBiography('user-1', stale)).toBe(true);
  });
});

// ── Change tracking ───────────────────────────────────────────────────────────

describe('getBiographyChanges', () => {
  it('returns no changes when there is no biography yet', async () => {
    getBiography.mockResolvedValue(null);

    expect(await getBiographyChanges('user-1', '2026-01-01T00:00:00.000Z')).toEqual([]);
  });

  it('flags a new chapter, new milestones, and new people that postdate the cutoff', async () => {
    const bio = makeBio();
    getBiography.mockResolvedValue(bio);
    const since = '2026-03-01T00:00:00.000Z';
    tableResults.characters = { data: [{ name: 'Sam Chen', created_at: '2026-04-15T00:00:00.000Z' }], error: null };
    tableResults.journal_entries = { data: [], error: null };

    const changes = await getBiographyChanges('user-1', since);

    expect(changes).toContainEqual({ kind: 'new_chapter', label: 'New life chapter: Career Rebuilding Era' });
    expect(changes).toContainEqual({ kind: 'new_milestone', label: 'New milestone: Started at LifeLedger' });
    expect(changes).toContainEqual({ kind: 'new_milestone', label: 'New milestone: Moved in with Grandma Rose' });
    expect(changes).toContainEqual({ kind: 'new_person', label: 'New important person: Sam Chen' });
  });

  it('does not flag chapters or milestones that predate the cutoff', async () => {
    const bio = makeBio();
    getBiography.mockResolvedValue(bio);
    const since = '2026-12-01T00:00:00.000Z'; // after everything in the fixture
    tableResults.characters = { data: [], error: null };
    tableResults.journal_entries = { data: [], error: null };

    const changes = await getBiographyChanges('user-1', since);

    expect(changes.some(c => c.kind === 'new_chapter')).toBe(false);
    expect(changes.some(c => c.kind === 'new_milestone')).toBe(false);
  });

  it('flags an emerging theme only when all of its evidence postdates the cutoff', async () => {
    const bio = makeBio({
      themes: [{ theme: 'new beginnings', evidence: ['e10'], frequency: 1 }],
      periods: [],
      facts: { ...makeBio().facts, keyEvents: [] },
    });
    getBiography.mockResolvedValue(bio);
    const since = '2026-05-01T00:00:00.000Z';
    tableResults.characters = { data: [], error: null };
    tableResults.journal_entries = { data: [{ id: 'e10', date: '2026-05-15T00:00:00.000Z' }], error: null };

    const changes = await getBiographyChanges('user-1', since);

    expect(changes).toContainEqual({ kind: 'emerging_theme', label: 'New theme detected: new beginnings' });
  });

  it('does not flag a theme as emerging when any of its evidence predates the cutoff', async () => {
    const bio = makeBio({
      themes: [{ theme: 'long-running theme', evidence: ['e20'], frequency: 1 }],
      periods: [],
      facts: { ...makeBio().facts, keyEvents: [] },
    });
    getBiography.mockResolvedValue(bio);
    const since = '2026-05-01T00:00:00.000Z';
    tableResults.characters = { data: [], error: null };
    tableResults.journal_entries = { data: [{ id: 'e20', date: '2026-01-01T00:00:00.000Z' }], error: null };

    const changes = await getBiographyChanges('user-1', since);

    expect(changes.some(c => c.kind === 'emerging_theme')).toBe(false);
  });
});
