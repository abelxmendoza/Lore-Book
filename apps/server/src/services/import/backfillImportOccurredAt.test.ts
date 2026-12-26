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

  it('finds year-prefixed email/ChatGPT import stories with no suffix', async () => {
    const deps = makeDeps([
      row({
        id: 'email-2009',
        content: 'In 2009, my email history shows purchases involving a game store.',
        metadata: { source: 'import:import_email' },
        created_at: '2026-12-26T04:53:51.000Z',
      }),
      row({
        id: 'email-2015',
        content: 'In 2015, my email history shows work involving Vanguard Robotics.',
        created_at: '2026-12-26T04:53:51.000Z',
      }),
      row({
        id: 'chatgpt-2022',
        content: 'In 2022, my ChatGPT conversations show health and training.',
        created_at: '2026-12-25T00:00:00.000Z',
      }),
    ]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER }, deps);
    expect(result.candidates).toEqual([
      { id: 'email-2009', occurredAt: '2009-01-01T00:00:00.000Z' },
      { id: 'email-2015', occurredAt: '2015-01-01T00:00:00.000Z' },
      { id: 'chatgpt-2022', occurredAt: '2022-01-01T00:00:00.000Z' },
    ]);
  });

  it('does not re-date ordinary chat that starts with a year', async () => {
    const deps = makeDeps([
      row({ id: 'chat', content: 'In 2019, I moved to Austin.', metadata: null }),
      row({
        id: 'chat-src',
        content: 'In 2019, I moved to Austin.',
        metadata: { source: 'standalone' },
      }),
      row({
        id: 'already',
        content: 'In 2009, my email history shows purchases.',
        metadata: { occurredAt: '2009-06-01T00:00:00.000Z' },
      }),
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
