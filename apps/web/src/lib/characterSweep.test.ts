import { describe, expect, it, vi } from 'vitest';

// Pure-helper tests only — keep the API client (supabase, config) out of it.
vi.mock('./api', () => ({ fetchJson: vi.fn() }));

import {
  actionSummary,
  canUndo,
  decisionForKey,
  groupSweepProposals,
  summarizeSweep,
  isEditedValueValid,
  kindIconText,
  hasRepairableHistory,
  kindLabel,
  mergeSweepHistory,
  nextIndexAfterDecision,
  removeSweepHistoryEntry,
  sweepHistoryLabel,
  queueProgressLabel,
  sweepHeaderLabel,
  swipeDecision,
  type LastSweepDecision,
  type SweepHistoryEntry,
  type SweepProposal,
} from './characterSweep';

const proposal = (overrides: Partial<SweepProposal> = {}): SweepProposal => ({
  id: 'p1',
  kind: 'retype',
  entityId: 'e1',
  entityName: 'AnySignal',
  question: 'Is AnySignal your employer, not a person?',
  reason: 'It is typed as a person.',
  action: { type: 'retype', fromType: 'person', toType: 'organization' },
  ...overrides,
});

describe('queueProgressLabel', () => {
  it('is 1-based: the third card of twelve reads "3 of 12"', () => {
    expect(queueProgressLabel(2, 12)).toBe('3 of 12');
    expect(queueProgressLabel(0, 12)).toBe('1 of 12');
    expect(queueProgressLabel(11, 12)).toBe('12 of 12');
  });

  it('clamps past-the-end and empty queues', () => {
    expect(queueProgressLabel(12, 12)).toBe('12 of 12');
    expect(queueProgressLabel(0, 0)).toBe('0 of 0');
  });
});

describe('sweepHeaderLabel', () => {
  it('pluralizes the remaining count', () => {
    expect(sweepHeaderLabel(1)).toBe('Wisp found 1 thing to confirm');
    expect(sweepHeaderLabel(12)).toBe('Wisp found 12 things to confirm');
    expect(sweepHeaderLabel(0)).toBe('Wisp has nothing to confirm');
  });
});

describe('kindLabel / kindIconText', () => {
  it('labels the known sweep kinds', () => {
    expect(kindLabel('retype')).toBe('Wrong type');
    expect(kindLabel('merge')).toBe('Possible duplicate');
    expect(kindLabel('archive')).toBe('Junk card');
    expect(kindLabel('relationship_signal')).toBe('Relationship');
    expect(kindLabel('merge_duplicate')).toBe('Possible duplicate');
    expect(kindLabel('archive_junk')).toBe('Junk card');
    expect(kindLabel('alias')).toBe('Alias check');
    expect(kindLabel('subtitle')).toBe('Subtitle');
  });

  it('humanizes unknown kinds instead of hiding them', () => {
    expect(kindLabel('era-link')).toBe('Era link');
    expect(kindLabel('')).toBe('Confirm');
    expect(kindIconText('retype')).toBe('⇄');
    expect(kindIconText('something-new')).toBe('👻');
  });
});

describe('nextIndexAfterDecision', () => {
  it('advances one card at a time and stops at the end sentinel', () => {
    expect(nextIndexAfterDecision(0, 12)).toBe(1);
    expect(nextIndexAfterDecision(10, 12)).toBe(11);
    expect(nextIndexAfterDecision(11, 12)).toBe(12);
    expect(nextIndexAfterDecision(0, 0)).toBe(0);
  });
});

describe('canUndo', () => {
  const last: LastSweepDecision = { proposal: proposal(), decision: 'approve', index: 0 };

  it('is available only with a last decision and nothing in flight', () => {
    expect(canUndo(last)).toBe(true);
    expect(canUndo(last, true)).toBe(false);
    expect(canUndo(null)).toBe(false);
  });
});

describe('swipeDecision', () => {
  it('right approves, left rejects, short drags decide nothing', () => {
    expect(swipeDecision(120)).toBe('approve');
    expect(swipeDecision(-120)).toBe('reject');
    expect(swipeDecision(80)).toBe('approve');
    expect(swipeDecision(-80)).toBe('reject');
    expect(swipeDecision(79)).toBeNull();
    expect(swipeDecision(0)).toBeNull();
  });

  it('honors a custom threshold', () => {
    expect(swipeDecision(40, 30)).toBe('approve');
    expect(swipeDecision(40, 50)).toBeNull();
  });
});

describe('decisionForKey', () => {
  it('maps arrow keys and ignores everything else', () => {
    expect(decisionForKey('ArrowRight')).toBe('approve');
    expect(decisionForKey('ArrowLeft')).toBe('reject');
    expect(decisionForKey('Enter')).toBeNull();
    expect(decisionForKey('a')).toBeNull();
  });
});

describe('isEditedValueValid', () => {
  it('requires a non-empty value different from the proposal', () => {
    const editable = proposal({ editable: { field: 'type', value: 'person' } });
    expect(isEditedValueValid(editable, 'organization')).toBe(true);
    expect(isEditedValueValid(editable, 'person')).toBe(false);
    expect(isEditedValueValid(editable, '  ')).toBe(false);
    expect(isEditedValueValid(proposal(), 'organization')).toBe(false);
  });

  it('restricts select edits to the offered options', () => {
    const editable = proposal({
      editable: { field: 'relationshipSignal', value: 'known', options: ['known', 'blocked', 'casual'] },
    });
    expect(isEditedValueValid(editable, 'blocked')).toBe(true);
    expect(isEditedValueValid(editable, 'married')).toBe(false);
  });
});

describe('actionSummary', () => {
  it('says in plain words what approving does', () => {
    expect(actionSummary(proposal())).toBe('Retype AnySignal from person to organization.');
    expect(
      actionSummary(
        proposal({ kind: 'archive_junk', entityName: 'In December', action: { type: 'archive_junk', archiveEntityId: 'e2' } }),
      ),
    ).toContain('never deleted');
    expect(
      actionSummary(
        proposal({ kind: 'relationship_signal', entityName: 'Ink', action: { type: 'relationship_signal', signal: 'blocked' } }),
      ),
    ).toBe('Mark Ink as blocked.');
  });
});

describe('bulk grouping', () => {
  it('counts structural vs your-call by kind', () => {
    const proposals = [
      proposal({ id: '1', kind: 'retype', confidence: 'high' }),
      proposal({ id: '2', kind: 'retype', confidence: 'review' }),
      proposal({ id: '3', kind: 'subtitle', confidence: 'review' }),
    ];
    expect(summarizeSweep(proposals)).toEqual({
      total: 3, obvious: 1, review: 2,
      groups: [
        { kind: 'retype', total: 2, obvious: 1, review: 1 },
        { kind: 'subtitle', total: 1, obvious: 0, review: 1 },
      ],
    });
    expect(groupSweepProposals(proposals)[0].review.map((p) => p.id)).toEqual(['2']);
  });
});

describe('decision history — undo beyond the last decision', () => {
  const entry = (overrides: Partial<SweepHistoryEntry> = {}): SweepHistoryEntry => ({
    proposalId: 'sweep:retype:e1:organization',
    entityId: 'e1',
    entityName: 'Northwind Signal',
    table: 'characters',
    kind: 'retype',
    decision: 'approve',
    decidedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  });

  it('merges newest first and dedupes by proposal, server copy winning', () => {
    const merged = mergeSweepHistory(
      [entry()],
      [
        entry({ entityName: 'Northwind Signal (server)' }),
        entry({
          proposalId: 'sweep:archive_junk:e2:archive',
          entityId: 'e2',
          entityName: "Grandma's Family",
          kind: 'archive_junk',
          decidedAt: '2026-12-28T12:00:00.000Z',
        }),
      ],
    );
    expect(merged.map((e) => e.proposalId)).toEqual([
      'sweep:archive_junk:e2:archive',
      'sweep:retype:e1:organization',
    ]);
    expect(merged[1].entityName).toBe('Northwind Signal (server)');
  });

  it('removes exactly the undone entry', () => {
    const history = [entry(), entry({ proposalId: 'other' })];
    expect(removeSweepHistoryEntry(history, 'other')).toEqual([entry()]);
  });

  it('labels rows and detects repairable approvals', () => {
    expect(sweepHistoryLabel(entry())).toBe('Approved · Wrong type · Northwind Signal');
    expect(hasRepairableHistory([entry()])).toBe(true);
    expect(hasRepairableHistory([entry({ decision: 'reject' })])).toBe(false);
    expect(hasRepairableHistory([entry({ kind: 'subtitle' })])).toBe(false);
  });
});
