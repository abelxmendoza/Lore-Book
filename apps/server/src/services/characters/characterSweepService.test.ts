import { describe, expect, it, vi } from 'vitest';

vi.mock('../supabaseClient', () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock('../../logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import {
  collectSweepDecisionHistory,
  planSweepReflectionRepairs,
  type SweepHistoryRowLike,
} from './characterSweepService';

const row = (
  overrides: Partial<SweepHistoryRowLike> & { status?: string | null },
): SweepHistoryRowLike & { status?: string | null } => ({
  id: 'e1',
  name: 'Jamie Rivera',
  table: 'characters',
  metadata: {},
  status: 'active',
  ...overrides,
});

const decision = (overrides: Record<string, unknown> = {}) => ({
  decision: 'approve',
  decided_at: '2026-12-28T10:00:00.000Z',
  kind: 'archive_junk',
  entity_id: 'e1',
  snapshot: { primary: { table: 'characters', entityId: 'e1', metadata: {} } },
  ...overrides,
});

describe('collectSweepDecisionHistory — undo beyond the last decision', () => {
  it('returns every recorded decision newest first across tables', () => {
    const history = collectSweepDecisionHistory([
      row({
        id: 'org1',
        name: "Grandma's Family",
        table: 'organizations',
        metadata: {
          archived: true,
          sweep_decisions: {
            'sweep:archive_junk:org1:archive': decision({
              entity_id: 'org1',
              decided_at: '2026-12-28T09:00:00.000Z',
            }),
          },
        },
      }),
      row({
        id: 'char1',
        name: 'Northwind Signal',
        metadata: {
          sweep_decisions: {
            'sweep:retype:char1:organization': decision({
              kind: 'retype',
              entity_id: 'char1',
              decided_at: '2026-12-28T11:00:00.000Z',
              batch_id: 'sweep-batch:1',
            }),
            'sweep:subtitle:char1:subtitle': decision({
              kind: 'subtitle',
              decision: 'reject',
              entity_id: 'char1',
              decided_at: '2026-12-28T08:00:00.000Z',
            }),
          },
        },
      }),
    ]);
    expect(history.map((entry) => entry.proposalId)).toEqual([
      'sweep:retype:char1:organization',
      'sweep:archive_junk:org1:archive',
      'sweep:subtitle:char1:subtitle',
    ]);
    expect(history[0]).toMatchObject({
      entityName: 'Northwind Signal',
      kind: 'retype',
      decision: 'approve',
      batchId: 'sweep-batch:1',
    });
  });

  it('ignores malformed decision records', () => {
    expect(
      collectSweepDecisionHistory([
        row({ metadata: { sweep_decisions: { bad: null, worse: 'x' } } }),
        row({ id: 'e2', metadata: {} }),
      ]),
    ).toEqual([]);
  });
});

describe('planSweepReflectionRepairs', () => {
  it('plans nothing when an archived group already carries the flags lists filter on', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'org1',
        name: "Grandma's Family",
        table: 'organizations',
        status: null,
        metadata: {
          archived: true,
          lifecycle_status: 'archived',
          sweep_decisions: {
            'sweep:archive_junk:org1:archive': decision({ entity_id: 'org1' }),
          },
        },
      }),
    ]);
    expect(plan).toEqual([]);
  });

  it('repairs a legacy retype that only stamped metadata.entity_type', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'char1',
        name: 'Northwind Signal',
        status: 'active',
        metadata: {
          entity_type: 'organization',
          sweep_decisions: {
            'sweep:retype:char1:organization': decision({
              kind: 'retype',
              entity_id: 'char1',
            }),
          },
        },
      }),
    ]);
    expect(plan).toEqual([
      expect.objectContaining({ action: 'retype', entityId: 'char1' }),
    ]);
  });

  it('plans nothing for a reflected retype with a visible organization', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'char1',
        name: 'Northwind Signal',
        status: 'reclassified',
        metadata: {
          entity_type: 'organization',
          reclassified_target_id: 'org1',
          sweep_decisions: {
            'sweep:retype:char1:organization': decision({
              kind: 'retype',
              entity_id: 'char1',
            }),
          },
        },
      }),
      row({ id: 'org1', name: 'Northwind Signal', table: 'organizations', status: null }),
    ]);
    expect(plan).toEqual([]);
  });

  it('repairs a location archive missing the Places hide flags', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'loc1',
        name: "Grandma's Costco",
        table: 'locations',
        status: 'archived',
        metadata: {
          archived: true,
          lifecycle_status: 'archived',
          sweep_decisions: {
            'sweep:archive_junk:loc1:archive': decision({ entity_id: 'loc1' }),
          },
        },
      }),
    ]);
    expect(plan).toEqual([
      expect.objectContaining({ action: 'archive', entityId: 'loc1' }),
    ]);
  });

  it('replays chronologically: a later archive wins over a retype un-archive', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'char1',
        name: 'Northwind Signal',
        status: 'active',
        metadata: {
          entity_type: 'organization',
          sweep_decisions: {
            'sweep:retype:char1:organization': decision({
              kind: 'retype',
              entity_id: 'char1',
              decided_at: '2026-12-28T09:00:00.000Z',
            }),
          },
        },
      }),
      row({
        id: 'org1',
        name: 'Northwind Signal',
        table: 'organizations',
        status: null,
        metadata: {
          archived: true,
          lifecycle_status: 'archived',
          sweep_decisions: {
            'sweep:archive_junk:org1:archive': decision({
              entity_id: 'org1',
              decided_at: '2026-12-28T12:00:00.000Z',
            }),
          },
        },
      }),
    ]);
    expect(plan.map((repair) => repair.action)).toEqual(['retype', 'archive']);
  });

  it('never repairs rejected decisions', () => {
    const plan = planSweepReflectionRepairs([
      row({
        id: 'org1',
        name: "Grandma's Family",
        table: 'organizations',
        status: null,
        metadata: {
          sweep_decisions: {
            'sweep:archive_junk:org1:archive': decision({
              entity_id: 'org1',
              decision: 'reject',
            }),
          },
        },
      }),
    ]);
    expect(plan).toEqual([]);
  });
});
