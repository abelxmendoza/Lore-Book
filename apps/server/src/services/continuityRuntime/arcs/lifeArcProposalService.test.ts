import { afterEach, describe, expect, it, vi } from 'vitest';

import { stitchedTimelineService, type StitchedTimelineItem } from '../../chronologyV2/stitchedTimelineService';

import { arcService } from './arcService';
import {
  buildArcProposalsFromItems,
  buildMergeUpdatePatch,
  LifeArcProposalService,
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
});
