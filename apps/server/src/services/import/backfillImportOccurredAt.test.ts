import { describe, expect, it, vi } from 'vitest';

import {
  classifyFailureReason,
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
    updateJournalDate: vi.fn(async () => null),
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
      { id: 'msg-1', occurredAt: '2020-03-04T00:00:00.000Z', kind: 'chat' },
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
      { id: 'email-2009', occurredAt: '2009-01-01T00:00:00.000Z', kind: 'chat' },
      { id: 'email-2015', occurredAt: '2015-01-01T00:00:00.000Z', kind: 'chat' },
      { id: 'chatgpt-2022', occurredAt: '2022-01-01T00:00:00.000Z', kind: 'chat' },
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

  // Regression (live, Dec 26): the chat message carried a correct
  // occurredAt from the importer, so a chat-only checker reported "no
  // mis-dated imports" while the derived journal entry (source='chat',
  // no import provenance, truth CANONICAL) sat at import day — and
  // search_memories reads journal_entries. Exact synthetic shape:
  it('finds mis-dated journal entries even when the chat row is already dated', async () => {
    const journalRow = (id: string, content: string): BackfillRow =>
      row({
        id,
        kind: 'journal',
        session_id: null,
        content,
        source: 'chat',
        date: '2026-12-26T04:53:51.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: { truth_state: 'CANONICAL' },
      });
    const deps = makeDeps([
      // Chat side already correct — must not mask the journal side.
      row({
        id: 'chat-2009',
        content:
          'In 2009, my email history shows purchases involving a game store (1 message, e.g. "receipt").\n\n(This happened on 2009-03-04.)',
        metadata: { source: 'import:import_email', occurredAt: '2009-03-04T00:00:00.000Z' },
        created_at: '2026-12-26T04:53:51.000Z',
      }),
      journalRow(
        'journal-2009',
        'In 2009, my email history shows purchases involving a game store (1 message, e.g. "receipt").',
      ),
      journalRow(
        'journal-2015',
        'In 2015, my email history shows work involving Vanguard Robotics (3 messages, e.g. "offer").',
      ),
    ]);

    const preview = await runBackfillImportOccurredAt({ userId: CALLER }, deps);
    expect(preview.candidates).toEqual([
      { id: 'journal-2009', occurredAt: '2009-01-01T00:00:00.000Z', kind: 'journal' },
      { id: 'journal-2015', occurredAt: '2015-01-01T00:00:00.000Z', kind: 'journal' },
    ]);
    expect(deps.updateJournalDate).not.toHaveBeenCalled();

    const applied = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(applied).toMatchObject({ updated: 2, enqueued: 0, failures: [] });
    expect(deps.updateJournalDate).toHaveBeenCalledWith('journal-2009', {
      date: '2009-01-01T00:00:00.000Z',
      timestamp: '2009-01-01T00:00:00.000Z',
      end_time: '2009-12-31T00:00:00.000Z',
      time_precision: 'year',
      time_confidence: 0.95,
      metadata: {
        truth_state: 'CANONICAL',
        occurredAt: '2009-01-01T00:00:00.000Z',
        temporal_source: 'user_stated',
        time_precision: 'year',
        time_confidence: 0.95,
        occurrenceStatus: 'confirmed',
        unresolvedReason: null,
      },
    });
    expect(deps.updateMetadata).not.toHaveBeenCalled();
    expect(deps.enqueueForce).not.toHaveBeenCalled();
  });

  it('overwrites a wrong-year chat occurredAt stamped at import day', async () => {
    const deps = makeDeps([
      row({
        id: 'chat-wrong-year',
        content: 'In 2009, my email history shows purchases involving a game store.',
        metadata: { source: 'chat', occurredAt: '2026-12-26T04:53:51.000Z' },
        created_at: '2026-12-26T04:53:51.000Z',
      }),
    ]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result.candidates).toEqual([
      { id: 'chat-wrong-year', occurredAt: '2009-01-01T00:00:00.000Z', kind: 'chat' },
    ]);
    expect(deps.updateMetadata).toHaveBeenCalledWith('chat-wrong-year', {
      source: 'chat',
      occurredAt: '2009-01-01T00:00:00.000Z',
    });
  });

  it('journal false positives: ordinary year chat and already-dated entries stay', async () => {
    const deps = makeDeps([
      row({
        id: 'journal-chat',
        kind: 'journal',
        session_id: null,
        content: 'In 2019, I moved to Austin.',
        source: 'chat',
        date: '2026-12-26T04:53:51.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: { truth_state: 'CANONICAL' },
      }),
      row({
        id: 'journal-dated',
        kind: 'journal',
        session_id: null,
        content: 'In 2009, my email history shows purchases involving a game store.',
        source: 'chat',
        date: '2009-03-04T00:00:00.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: { truth_state: 'CANONICAL' },
      }),
      row({
        id: 'journal-mid-text',
        kind: 'journal',
        session_id: null,
        content: 'Marcus recalled: In 2009, my email history shows purchases.',
        source: 'chat',
        date: '2026-12-26T04:53:51.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: null,
      }),
    ]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result.candidates).toEqual([]);
    expect(deps.updateJournalDate).not.toHaveBeenCalled();
  });

  it('records update failures and does not enqueue those rows', async () => {
    const deps = makeDeps([row()], {
      updateMetadata: vi.fn(async () => 'synthetic update error'),
    });
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result).toMatchObject({ updated: 0, enqueued: 0 });
    expect(result.failures).toEqual([
      {
        id: 'msg-1',
        table: 'chat_messages',
        reason: 'update_failed',
        error: 'synthetic update error',
      },
    ]);
    expect(result.failureSummary).toEqual([
      { table: 'chat_messages', reason: 'update_failed', count: 1 },
    ]);
    expect(deps.enqueueForce).not.toHaveBeenCalled();
  });

  // Regression (live, Dec 26): 388 candidates, 164 re-dated, then 225
  // stuck deterministically across re-clicks. The stuck shape is a
  // journal row whose content still carries the explicit
  // "(This happened on YYYY-MM-DD.)" suffix: the patch wrote the app
  // vocabulary 'date' into the time_precision COLUMN, whose check
  // constraint only allows exact|day|month|year|approximate, so every
  // such update violated journal_entries_time_precision_check.
  // Year-precision rows (no suffix) repaired fine. The column must get
  // 'day'; metadata keeps the app vocabulary 'date'.
  it('suffix-dated journal rows patch column precision day, metadata date', async () => {
    const deps = makeDeps([
      row({
        id: 'journal-suffix',
        kind: 'journal',
        session_id: null,
        content:
          'Marcus joined Vanguard Robotics.\n\n(This happened on 2020-03-04.)',
        source: 'chat',
        date: '2026-12-26T04:53:51.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: { truth_state: 'CANONICAL' },
      }),
    ]);
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result).toMatchObject({ updated: 1, failures: [], failureSummary: [] });
    expect(deps.updateJournalDate).toHaveBeenCalledWith('journal-suffix', {
      date: '2020-03-04T00:00:00.000Z',
      timestamp: '2020-03-04T00:00:00.000Z',
      end_time: null,
      time_precision: 'day',
      time_confidence: 0.95,
      metadata: {
        truth_state: 'CANONICAL',
        occurredAt: '2020-03-04T00:00:00.000Z',
        temporal_source: 'user_stated',
        time_precision: 'date',
        time_confidence: 0.95,
        occurrenceStatus: 'confirmed',
        unresolvedReason: null,
      },
    });
  });

  it('failureSummary groups by table + sanitized reason, no content', async () => {
    const checkError =
      'new row for relation "journal_entries" violates check constraint "journal_entries_time_precision_check"';
    const journal = (id: string) =>
      row({
        id,
        kind: 'journal',
        session_id: null,
        content: 'Synthetic story.\n\n(This happened on 2020-03-04.)',
        source: 'chat',
        date: '2026-12-26T04:53:51.000Z',
        created_at: '2026-12-26T04:53:51.000Z',
        metadata: null,
      });
    const deps = makeDeps([journal('j-1'), journal('j-2'), row({ id: 'c-1' })], {
      updateJournalDate: vi.fn(async () => checkError),
      updateMetadata: vi.fn(async () => 'update matched no rows'),
    });
    const result = await runBackfillImportOccurredAt({ userId: CALLER, apply: true }, deps);
    expect(result.updated).toBe(0);
    expect(result.failureSummary).toEqual([
      {
        table: 'journal_entries',
        reason: 'check_violation:journal_entries_time_precision_check',
        count: 2,
      },
      { table: 'chat_messages', reason: 'no_rows_updated', count: 1 },
    ]);
    expect(classifyFailureReason(checkError)).toBe(
      'check_violation:journal_entries_time_precision_check',
    );
    expect(classifyFailureReason('new row violates row-level security policy')).toBe(
      'row_level_security',
    );
  });

  // Regression (live, Dec 26): ~232 candidates applied sequentially in
  // one request exceeded the web client's 30s timeout — the UI timed
  // out twice while the server partially applied each time (232 → 142
  // → fewer). Apply must cap per request and report `remaining` so
  // the panel can auto-continue in batches.
  it('apply with a limit attempts one batch and reports remaining', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => row({ id: `msg-${i}` }));
    const deps = makeDeps(rows);
    const result = await runBackfillImportOccurredAt(
      { userId: CALLER, apply: true, limit: 50 },
      deps,
    );
    expect(result.candidates).toHaveLength(120);
    expect(result).toMatchObject({ updated: 50, enqueued: 50, remaining: 70, failures: [] });
    expect(deps.updateMetadata).toHaveBeenCalledTimes(50);

    const preview = await runBackfillImportOccurredAt({ userId: CALLER }, deps);
    expect(preview).toMatchObject({ dryRun: true, updated: 0, remaining: 120 });
  });

  it('updates run in parallel with bounded concurrency, failures keep order', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row({ id: `msg-${i}` }));
    let inFlight = 0;
    let maxInFlight = 0;
    const deps = makeDeps(rows, {
      updateMetadata: vi.fn(async (id: string) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return id === 'msg-3' || id === 'msg-30' ? 'synthetic update error' : null;
      }),
    });
    const result = await runBackfillImportOccurredAt(
      { userId: CALLER, apply: true, limit: 50, concurrency: 8 },
      deps,
    );
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(8);
    expect(result).toMatchObject({ updated: 38, enqueued: 38, remaining: 0 });
    expect(result.failures.map((f) => f.id)).toEqual(['msg-3', 'msg-30']);
    expect(result.failureSummary).toEqual([
      { table: 'chat_messages', reason: 'update_failed', count: 2 },
    ]);
  });
});
