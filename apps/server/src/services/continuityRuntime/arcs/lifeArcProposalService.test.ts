import { afterEach, describe, expect, it, vi } from 'vitest';

const { backfillJournalFromExtractedUnits } = vi.hoisted(() => ({
  backfillJournalFromExtractedUnits: vi.fn(),
}));

vi.mock('../../conversationCentered/journalBackfillService', () => ({
  backfillJournalFromExtractedUnits,
}));

import { stitchedTimelineService, type StitchedTimelineItem } from '../../chronologyV2/stitchedTimelineService';

import { arcService, type LifeArc } from './arcService';
import {
  buildArcProposalsFromItems,
  buildEntityArcProposalsFromItems,
  dedupeClusterDraftsAgainstEntityDrafts,
  buildMergeUpdatePatch,
  LifeArcProposalService,
  overlapsExistingArc,
  proposalArcLifecycle,
  proposalMatchesPriorDecision,
  proposalReadyForAutoCreate,
} from './lifeArcProposalService';

afterEach(() => {
  vi.restoreAllMocks();
});

function event(overrides: Partial<StitchedTimelineItem>): StitchedTimelineItem {
  const sourceId = overrides.sourceId ?? 'event-1';
  return {
    id: `event:${sourceId}`,
    kind: 'event',
    sourceId,
    sourceIds: [sourceId],
    sourceKind: 'resolved_event',
    sourceType: 'chat',
    sortTime: overrides.occurredAt ?? '2026-01-01T00:00:00.000Z',
    userSortIndex: null,
    title: 'Vanguard Robotics milestone',
    body: 'Marcus shipped a project at Vanguard Robotics.',
    occurredAt: '2026-01-01T00:00:00.000Z',
    confidence: 0.9,
    timeConfidence: 0.9,
    ...overrides,
  };
}

describe('buildArcProposalsFromItems', () => {
  it('builds an evidence-backed multi-day proposal from canonical items', () => {
    const proposals = buildArcProposalsFromItems([
      event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
      event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
    ]);

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      arc_type: 'work',
      track: 'career',
      start_date: '2026-01-01',
      end_date: '2026-03-01',
      source_record_ids: ['resolved_event:one', 'resolved_event:two'],
    });
    expect(proposals[0].evidence).toHaveLength(2);
    expect(proposals[0].fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('captures intake channel, sources, and entities on evidence', () => {
    const proposals = buildArcProposalsFromItems([
      event({
        sourceId: 'one',
        sourceType: 'chat',
        metadata: { source_message_id: 'msg-1', people: ['char-1'] },
        occurredAt: '2026-01-01T00:00:00.000Z',
      }),
      event({
        sourceId: 'two',
        sourceType: 'document_upload',
        metadata: { source_file_id: 'file-1' },
        occurredAt: '2026-03-01T00:00:00.000Z',
      }),
    ]);

    expect(proposals).toHaveLength(1);
    const first = proposals[0]?.evidence[0];
    expect(first?.intakeChannel).toBe('chat');
    expect(first?.sources.some((source) => source.kind === 'chat_message' && source.id === 'msg-1')).toBe(true);
    expect(first?.entities).toEqual([{ kind: 'character', id: 'char-1' }]);
  });

  it('is deterministic and ignores single-day or unresolved material', () => {
    const items = [
      event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
      event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
      event({ sourceId: 'unresolved', occurredAt: null, occurrenceStatus: 'unresolved' }),
    ];
    const first = buildArcProposalsFromItems(items);
    const second = buildArcProposalsFromItems([...items].reverse());
    expect(first[0].fingerprint).toBe(second[0].fingerprint);

    expect(buildArcProposalsFromItems([
      event({ sourceId: 'a', occurredAt: '2026-01-01T01:00:00.000Z' }),
      event({ sourceId: 'b', occurredAt: '2026-01-01T20:00:00.000Z' }),
    ])).toEqual([]);
  });

  it('does not merge evidence separated by more than six months', () => {
    expect(buildArcProposalsFromItems([
      event({ sourceId: 'one', occurredAt: '2024-01-01T00:00:00.000Z' }),
      event({ sourceId: 'two', occurredAt: '2025-01-01T00:00:00.000Z' }),
    ])).toEqual([]);
  });

  it('builds from older canonical lore without a recent-activity window', () => {
    const proposals = buildArcProposalsFromItems([
      event({ sourceId: 'old-one', occurredAt: '2012-02-01T00:00:00.000Z' }),
      event({ sourceId: 'old-two', occurredAt: '2012-05-01T00:00:00.000Z' }),
    ]);
    expect(proposals[0]).toMatchObject({ start_date: '2012-02-01', end_date: '2012-05-01' });
  });

  it('links sparse import-tagged lore across longer gaps', () => {
    const proposals = buildArcProposalsFromItems([
      event({
        sourceId: 'import-one',
        sourceType: 'chatgpt_export',
        metadata: { source: 'chatgpt_export' },
        title: 'Career start at Vanguard Robotics',
        body: 'Began work at Vanguard Robotics in early 2020.',
        occurredAt: '2020-02-01T00:00:00.000Z',
      }),
      event({
        sourceId: 'import-two',
        sourceType: 'chatgpt_export',
        metadata: { source: 'chatgpt_export' },
        title: 'Shipped MemoVault at Vanguard Robotics',
        body: 'Led the MemoVault launch at work before leaving Vanguard Robotics.',
        occurredAt: '2021-08-01T00:00:00.000Z',
      }),
    ]);

    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      track: 'career',
      start_date: '2020-02-01',
      end_date: '2021-08-01',
      metadata: { import_tagged: true },
    });
  });

  it('keeps a dismissed overlapping proposal resolved when new evidence expands it', () => {
    const draft = buildArcProposalsFromItems([
      event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
      event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
      event({ sourceId: 'three', occurredAt: '2026-04-01T00:00:00.000Z' }),
    ])[0];
    expect(proposalMatchesPriorDecision(draft, {
      track: 'career',
      start_date: '2026-01-01',
      end_date: '2026-03-01',
      source_record_ids: ['resolved_event:one', 'resolved_event:two'],
      status: 'dismissed',
    })).toBe(true);
    expect(proposalMatchesPriorDecision(draft, {
      track: 'health',
      start_date: '2026-01-01',
      end_date: '2026-03-01',
      source_record_ids: ['resolved_event:one'],
      status: 'dismissed',
    })).toBe(false);
  });
});

describe('proposalReadyForAutoCreate', () => {
  it('matches web readiness thresholds', () => {
    const draft = buildArcProposalsFromItems([
      event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
      event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
    ])[0];
    expect(proposalReadyForAutoCreate(draft)).toBe(true);
  });
});

describe('buildMergeUpdatePatch', () => {
  it('promotes a multi-day occasion so the merged record can render as a bar', () => {
    const patch = buildMergeUpdatePatch(
      {
        arc_type: 'occasion',
        track: null,
        start_date: '2025-01-01',
        end_date: '2025-01-01',
        confidence: 0.4,
        metadata: {
          occasion_key: '2025-01-01:vanguard',
          occasion_day: '2025-01-01',
          source_record_ids: ['resolved_event:one'],
        },
      },
      {
        arc_type: 'work',
        track: 'career',
        start_date: '2025-01-01',
        end_date: '2025-06-01',
        confidence: 0.9,
        source_record_ids: ['resolved_event:one', 'resolved_event:two'],
        fingerprint: 'fp-career',
      },
    );

    expect(patch).toMatchObject({
      arc_type: 'work',
      track: 'career',
      start_date: '2025-01-01',
      end_date: '2025-06-01',
      confidence: 0.9,
    });
    expect(patch.metadata).toMatchObject({
      promoted_from_occasion: true,
      source_record_ids: ['resolved_event:one', 'resolved_event:two'],
      merged_proposal_fingerprints: ['fp-career'],
    });
    expect(patch.metadata).not.toHaveProperty('occasion_key');
    expect(patch.metadata).not.toHaveProperty('occasion_day');
  });

  it('leaves non-occasion targets typed as-is', () => {
    const patch = buildMergeUpdatePatch(
      {
        arc_type: 'work',
        track: 'career',
        start_date: '2025-01-01',
        end_date: '2025-03-01',
        confidence: 0.7,
        metadata: { source_record_ids: ['resolved_event:one'] },
      },
      {
        arc_type: 'work',
        track: 'career',
        start_date: '2025-02-01',
        end_date: '2025-06-01',
        confidence: 0.85,
        source_record_ids: ['resolved_event:two'],
        fingerprint: 'fp-2',
      },
    );
    expect(patch.arc_type).toBeUndefined();
    expect(patch.end_date).toBe('2025-06-01');
  });
});

describe('proposalArcLifecycle', () => {
  const now = new Date('2026-12-22T12:00:00Z');

  it('materializes present-reaching clusters as active, open-ended arcs', () => {
    expect(proposalArcLifecycle({ end_date: '2026-12-10' }, now)).toEqual({
      is_active: true,
      end_date: null,
    });
    expect(proposalArcLifecycle({ end_date: '2026-11-16' }, now)).toEqual({
      is_active: true,
      end_date: null,
    });
  });

  it('keeps historical clusters closed and inactive', () => {
    expect(proposalArcLifecycle({ end_date: '2025-06-01' }, now)).toEqual({
      is_active: false,
      end_date: '2025-06-01',
    });
  });

  it('merge patch reopens a present-reaching proposal as ongoing', () => {
    const patch = buildMergeUpdatePatch(
      {
        arc_type: 'work',
        track: 'career',
        start_date: '2026-11-16',
        end_date: '2026-11-20',
        confidence: 0.7,
        metadata: { source_record_ids: ['resolved_event:one'] },
      },
      {
        arc_type: 'work',
        track: 'career',
        start_date: '2026-11-16',
        end_date: '2026-12-10',
        confidence: 0.85,
        source_record_ids: ['resolved_event:two'],
        fingerprint: 'fp-current',
      },
      now,
    );
    expect(patch.is_active).toBe(true);
    expect(patch.end_date).toBeNull();
  });
});

describe('LifeArcProposalService audit', () => {
  it('loads canonical timeline evidence and existing arcs through their services', async () => {
    vi.spyOn(stitchedTimelineService, 'getStitchedTimeline').mockResolvedValue({
      items: [
        event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
        event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
      ],
      unresolved_items: [],
      data_errors: [{ source: 'timeline_events', message: 'PGRST205: missing from schema cache' }],
    } as never);
    vi.spyOn(arcService, 'listForUser').mockResolvedValue([]);

    const result = await new LifeArcProposalService().audit('synthetic-user');

    expect(result.audit).toMatchObject({
      canonicalItems: 2,
      datedItems: 2,
      existingArcs: 0,
      drawableArcs: 0,
      proposedArcs: 1,
      dataErrors: [],
    });
    expect(result.drafts).toHaveLength(1);
  });
});

describe('LifeArcProposalService build — autoCreateReady', () => {
  it('still auto-creates ready arcs when there are zero fresh drafts this pass', async () => {
    // Regression: build() previously had two "nothing new to persist" early
    // returns — drafts.length === 0 (this one) and rows.length === 0 (all
    // drafts already decided) — and only the second one honored
    // opts.autoCreateReady. A caller like scheduleLifeArcProposalRefresh
    // relies on autoCreateReady materializing already-pending ready
    // proposals regardless of which no-new-drafts path was taken.
    vi.spyOn(stitchedTimelineService, 'getStitchedTimeline').mockResolvedValue({
      items: [],
      unresolved_items: [],
      data_errors: [],
    } as never);
    vi.spyOn(arcService, 'listForUser').mockResolvedValue([]);

    const service = new LifeArcProposalService();
    vi.spyOn(service, 'list').mockResolvedValue([]);
    const createReadyArcsSpy = vi
      .spyOn(service, 'createReadyArcs')
      .mockResolvedValue({ created: [], skipped: 0 });

    const result = await service.build('synthetic-user', true, { autoCreateReady: true });

    expect(result.audit.canonicalItems).toBe(0);
    expect(createReadyArcsSpy).toHaveBeenCalledWith('synthetic-user');
    expect(result.autoCreated).toEqual([]);
  });

  it('does not auto-create when autoCreateReady is not requested', async () => {
    vi.spyOn(stitchedTimelineService, 'getStitchedTimeline').mockResolvedValue({
      items: [],
      unresolved_items: [],
      data_errors: [],
    } as never);
    vi.spyOn(arcService, 'listForUser').mockResolvedValue([]);

    const service = new LifeArcProposalService();
    vi.spyOn(service, 'list').mockResolvedValue([]);
    const createReadyArcsSpy = vi.spyOn(service, 'createReadyArcs');

    const result = await service.build('synthetic-user', true, {});

    expect(createReadyArcsSpy).not.toHaveBeenCalled();
    expect(result.autoCreated).toBeUndefined();
  });

  it('backfills the journal before proposals on persist builds, never on dry runs', async () => {
    const order: string[] = [];
    backfillJournalFromExtractedUnits.mockImplementation(async () => {
      order.push('backfill');
      return {
        scanned: 1,
        alreadyJournaled: 0,
        eligible: 1,
        journaled: 1,
        skipped: 0,
        journalEntryIds: ['entry-1'],
      };
    });
    vi.spyOn(stitchedTimelineService, 'getStitchedTimeline').mockImplementation(async () => {
      order.push('audit');
      return { items: [], unresolved_items: [], data_errors: [] } as never;
    });
    vi.spyOn(arcService, 'listForUser').mockResolvedValue([]);
    const service = new LifeArcProposalService();
    vi.spyOn(service, 'list').mockResolvedValue([]);

    const dryRun = await service.build('synthetic-user', false, { backfillJournal: true });
    expect(backfillJournalFromExtractedUnits).not.toHaveBeenCalled();
    expect(dryRun.journalBackfill).toBeUndefined();

    order.length = 0;
    const result = await service.build('synthetic-user', true, { backfillJournal: true });
    expect(backfillJournalFromExtractedUnits).toHaveBeenCalledWith('synthetic-user');
    expect(order).toEqual(['backfill', 'audit']);
    expect(result.journalBackfill).toMatchObject({ journaled: 1 });
  });
});


describe('buildEntityArcProposalsFromItems', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const orgSeed = { kind: 'organization' as const, id: 'org-vanguard', name: 'Vanguard Robotics', type: undefined, subtype: 'company', status: 'active' };

  it('names an era from a single present-reaching dated moment', () => {
    const drafts = buildEntityArcProposalsFromItems([
      event({
        sourceId: 'start',
        title: 'Started at Vanguard Robotics',
        body: 'Marcus started a new job at Vanguard Robotics in Torrance.',
        occurredAt: '2026-11-16T08:00:00.000Z',
      }),
    ], [orgSeed], now);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      title: 'Vanguard Robotics era',
      track: 'career',
      arc_type: 'work',
      start_date: '2026-11-16',
      metadata: { detector: 'entity_anchored', entity_kind: 'organization', present_reaching: true },
    });
    expect(proposalArcLifecycle(drafts[0], now)).toEqual({ is_active: true, end_date: null });
  });

  it.each(['Acme, Inc.', 'Acme (US)'])(
    'matches punctuation-bearing organization name %s in timeline text',
    (name) => {
      const drafts = buildEntityArcProposalsFromItems([
        event({
          sourceId: 'start',
          title: `Started at ${name}`,
          body: `Marcus started a new job at ${name} this month.`,
          occurredAt: '2026-12-01T08:00:00.000Z',
        }),
      ], [{ ...orgSeed, id: 'org-acme', name }], now);
      expect(drafts).toHaveLength(1);
      expect(drafts[0].title).toBe(`${name} era`);
      expect(drafts[0].evidence).toHaveLength(1);
    },
  );

  it('does not match an entity name embedded in a longer word', () => {
    const drafts = buildEntityArcProposalsFromItems([
      event({
        sourceId: 'embedded',
        title: 'Vanguard Roboticsx launch',
        body: 'Marcus read about Vanguard Roboticsx.',
        occurredAt: '2026-12-01T08:00:00.000Z',
      }),
    ], [orgSeed], now);
    expect(drafts).toEqual([]);
  });

  it('matches by entity ref id even without a name mention', () => {
    const drafts = buildEntityArcProposalsFromItems([
      event({ sourceId: 'a', title: 'First week', body: 'Onboarding.', metadata: { organizations: ['org-vanguard'] }, occurredAt: '2026-01-05T00:00:00.000Z' }),
      event({ sourceId: 'b', title: 'Shipped', body: 'Launch day.', metadata: { organizations: ['org-vanguard'] }, occurredAt: '2026-04-05T00:00:00.000Z' }),
    ], [orgSeed], now);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].evidence).toHaveLength(2);
  });

  it('ignores a single old moment and abandoned seeds', () => {
    const items = [event({ sourceId: 'old', occurredAt: '2020-01-01T00:00:00.000Z' })];
    expect(buildEntityArcProposalsFromItems(items, [orgSeed], now)).toEqual([]);
    expect(buildEntityArcProposalsFromItems(items, [{ ...orgSeed, status: 'abandoned' }], now)).toEqual([]);
  });

  it('future goal becomes a labelled proposal, never auto-created or opened', () => {
    const drafts = buildEntityArcProposalsFromItems([
      event({
        sourceId: 'goal-note',
        title: 'Funded masters plan',
        body: 'Jamie wants a fully funded robotics masters, target Fall 2028.',
        occurredAt: '2026-12-01T00:00:00.000Z',
      }),
    ], [{
      kind: 'goal', id: 'goal-ms', name: 'Fully funded robotics masters',
      status: 'active', targetDate: '2028-09-01',
    }], now);
    // Name does not literally appear, so evidence may be empty; the future
    // target alone still seeds the labelled suggestion.
    expect(drafts).toHaveLength(1);
    expect(drafts[0].metadata).toMatchObject({ future_goal: true, not_drawable_until: '2028-09-01' });
    expect(drafts[0].end_date).toBe('2028-09-01');
    expect(proposalReadyForAutoCreate({ ...drafts[0], confidence: 0.95 })).toBe(false);
    expect(proposalArcLifecycle(drafts[0], now)).toEqual({ is_active: false, end_date: '2028-09-01' });
  });

  it('entity era dedupes the anonymous cluster covering the same evidence', () => {
    const items = [
      event({ sourceId: 'one', occurredAt: '2026-01-01T00:00:00.000Z' }),
      event({ sourceId: 'two', occurredAt: '2026-03-01T00:00:00.000Z' }),
    ];
    const entity = buildEntityArcProposalsFromItems(items, [orgSeed], now);
    const clusters = buildArcProposalsFromItems(items);
    expect(entity).toHaveLength(1);
    expect(clusters).toHaveLength(1);
    expect(dedupeClusterDraftsAgainstEntityDrafts(clusters, entity)).toEqual([]);
  });
});

describe('overlapsExistingArc', () => {
  const now = new Date('2026-07-01T00:00:00.000Z').getTime();
  const proposal = { track: 'career' as const, start_date: '2026-06-01', end_date: '2026-06-20' };
  const existingArc = (overrides: Partial<LifeArc>): LifeArc => ({
    id: 'arc-1',
    user_id: 'user-1',
    title: 'Vanguard Robotics era',
    arc_type: 'work',
    track: 'career',
    dominant_emotion: null,
    emotional_arc: null,
    parent_id: null,
    start_date: '2026-01-01',
    end_date: null,
    is_active: true,
    summary: null,
    confidence: 0.9,
    source: 'inferred',
    tags: [],
    metadata: {},
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  it('treats an open-ended arc as running start → today', () => {
    // Regression: end_date null used to collapse to the start date, so a
    // proposal months into a still-running arc passed the overlap guard.
    expect(overlapsExistingArc(proposal, [existingArc({})], now)).toBe(true);
  });

  it('treats an active arc as running to today even with a stale end_date', () => {
    expect(
      overlapsExistingArc(proposal, [existingArc({ end_date: '2026-02-01', is_active: true })], now),
    ).toBe(true);
  });

  it('does not flag proposals after a closed arc ended', () => {
    expect(
      overlapsExistingArc(proposal, [existingArc({ end_date: '2026-02-01', is_active: false })], now),
    ).toBe(false);
  });

  it('ignores open-ended arcs on other tracks', () => {
    expect(overlapsExistingArc(proposal, [existingArc({ track: 'inner' })], now)).toBe(false);
  });
});
