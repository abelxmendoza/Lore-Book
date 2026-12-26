import { describe, expect, it, vi } from 'vitest';

import {
  runBackfillImportOccurredAt,
  type BackfillDeps,
  type BackfillRow,
} from './backfillImportOccurredAt';

const CALLER = '11111111-1111-1111-1111-111111111111';

function row(overrides: Partial<BackfillRow> = {}): BackfillRow {
  return {
    id: 'msg-1',
    user_id: CALLER,
    session_id: 'session-1',
    content: 'Synthetic story.\n\n(This happened on 2020-03-04.)',
    metadata: null,
    ...overrides,
  };
}

function makeDeps(rows: BackfillRow[], overrides: Partial<BackfillDeps> = {}): BackfillDeps {
  return {
    fetchRows: vi.fn(async () => rows),
    updateMetadata: vi.fn(async () => null),
    enqueueForce: vi.fn(async () => 'QUEUED'),
    ...overrides,
  };
}

describe('runBackfillImportOccurredAt', () => {
  it('dry-runs by default: reports candidates, writes nothing', async () => {
    const deps = makeDeps([row()]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER }, deps);
    expect(result).toMatchObject({ dryRun: true, scanned: 1, updated: 0, enqueued: 0 });
    expect(result.candidates).toEqual([
      { id: 'msg-1', occurredAt: '2020-03-04T00:00:00.000Z' },
    ]);
    expect(deps.fetchRows).toHaveBeenCalledWith(CALLER);
    expect(deps.updateMetadata).not.toHaveBeenCalled();
    expect(deps.enqueueForce).not.toHaveBeenCalled();
  });

  it('apply sets metadata.occurredAt (preserving other keys) and force-enqueues', async () => {
    const deps = makeDeps([row({ metadata: { source: 'synthetic-import' } })]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result).toMatchObject({ dryRun: false, updated: 1, enqueued: 1, failures: [] });
    expect(deps.updateMetadata).toHaveBeenCalledWith('msg-1', {
      source: 'synthetic-import',
      occurredAt: '2020-03-04T00:00:00.000Z',
    });
    expect(deps.enqueueForce).toHaveBeenCalledTimes(1);
  });

  it('skips rows already carrying occurredAt and rows without the suffix', async () => {
    const deps = makeDeps([
      row({ id: 'done', metadata: { occurredAt: '2020-03-04T00:00:00.000Z' } }),
      row({ id: 'plain', content: 'No suffix here.' }),
      row({ id: 'mid', content: '(This happened on 2020-03-04.) trailing text' }),
    ]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result.candidates).toEqual([]);
    expect(deps.updateMetadata).not.toHaveBeenCalled();
  });

  it('records update failures and does not enqueue those rows', async () => {
    const deps = makeDeps([row()], {
      updateMetadata: vi.fn(async () => 'synthetic update error'),
    });
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result).toMatchObject({ updated: 0, enqueued: 0 });
    expect(result.failures).toEqual([{ id: 'msg-1', error: 'synthetic update error' }]);
    expect(deps.enqueueForce).not.toHaveBeenCalled();
  });
});
