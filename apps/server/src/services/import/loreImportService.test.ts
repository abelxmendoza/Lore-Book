import { describe, it, expect, vi } from 'vitest';

import {
  importLoreEntries,
  LoreImportGateError,
  LoreImportValidationError,
  MAX_IMPORT_ENTRIES,
  MAX_IMPORT_ENTRY_CHARS,
  type LoreImportDeps,
} from './loreImportService';

const USER_ID = '11111111-1111-1111-1111-111111111111';

function makeDeps(overrides: Partial<LoreImportDeps> = {}): LoreImportDeps {
  let counter = 0;
  return {
    loadWriteEnabled: vi.fn(async () => true),
    findExistingMessageId: vi.fn(async () => null),
    ingestText: vi.fn(async () => `msg-synthetic-${++counter}`),
    ...overrides,
  };
}

describe('importLoreEntries — batch validation caps', () => {
  it('rejects a non-array or empty batch', async () => {
    await expect(importLoreEntries(USER_ID, [], makeDeps())).rejects.toBeInstanceOf(
      LoreImportValidationError,
    );
    await expect(importLoreEntries(USER_ID, 'nope', makeDeps())).rejects.toBeInstanceOf(
      LoreImportValidationError,
    );
  });

  it(`rejects more than ${MAX_IMPORT_ENTRIES} entries`, async () => {
    const entries = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, (_, i) => ({
      text: `Marcus memory number ${i} from his notes.`,
    }));
    await expect(importLoreEntries(USER_ID, entries, makeDeps())).rejects.toThrow(
      `capped at ${MAX_IMPORT_ENTRIES}`,
    );
  });

  it('rejects entries without string text', async () => {
    await expect(
      importLoreEntries(USER_ID, [{ text: 42 }], makeDeps()),
    ).rejects.toBeInstanceOf(LoreImportValidationError);
  });
});

describe('importLoreEntries — write gate', () => {
  it('throws write_living_memory_disabled and stores nothing when writes are off', async () => {
    const deps = makeDeps({ loadWriteEnabled: vi.fn(async () => false) });
    await expect(
      importLoreEntries(USER_ID, [{ text: 'Marcus moved to a new apartment.' }], deps),
    ).rejects.toBeInstanceOf(LoreImportGateError);
    expect(deps.ingestText).not.toHaveBeenCalled();
  });
});

describe('importLoreEntries — per-entry results', () => {
  it('creates entries with import provenance and occurred-at suffix', async () => {
    const deps = makeDeps();
    const result = await importLoreEntries(
      USER_ID,
      [
        { text: 'Marcus started at Vanguard Robotics.', source: 'chatgpt_export' },
        { text: 'Jamie and Marcus adopted a cat named Memo.', occurredAt: '2025-06-01' },
      ],
      deps,
    );
    expect(result.counts).toEqual({ created: 2, merged: 0, failed: 0, total: 2, review: 0 });
    expect(result.results[0]).toMatchObject({ index: 0, status: 'created' });
    expect(deps.ingestText).toHaveBeenNthCalledWith(
      1,
      USER_ID,
      'Marcus started at Vanguard Robotics.',
      { source: 'import:chatgpt_export' },
    );
    expect(deps.ingestText).toHaveBeenNthCalledWith(
      2,
      USER_ID,
      'Jamie and Marcus adopted a cat named Memo.\n\n(This happened on 2025-06-01.)',
      { source: 'import', occurredAt: '2025-06-01T00:00:00.000Z' },
    );
  });

  it('infers Jan 1 occurredAt for year-prefixed import stories missing one', async () => {
    const deps = makeDeps();
    await importLoreEntries(
      USER_ID,
      [
        {
          text: 'In 2009, my email history shows purchases involving a game store.',
          source: 'import:email',
        },
      ],
      deps,
    );
    expect(deps.ingestText).toHaveBeenCalledWith(
      USER_ID,
      'In 2009, my email history shows purchases involving a game store.\n\n(This happened on 2009-01-01.)',
      { source: 'import:import_email', occurredAt: '2009-01-01T00:00:00.000Z' },
    );
  });

  it('accepts third-person exported memories (no narrative guard on import)', async () => {
    const deps = makeDeps();
    const result = await importLoreEntries(
      USER_ID,
      [{ text: 'User prefers tea over coffee and works night shifts.' }],
      deps,
    );
    expect(result.counts.created).toBe(1);
  });

  it('reports exact duplicates already stored as merged, without re-storing', async () => {
    const deps = makeDeps({
      findExistingMessageId: vi.fn(async () => 'msg-existing-1'),
    });
    const result = await importLoreEntries(
      USER_ID,
      [{ text: 'Marcus started at Vanguard Robotics.' }],
      deps,
    );
    expect(result.results[0]).toMatchObject({
      index: 0,
      status: 'merged',
      reason: 'duplicate',
      messageId: 'msg-existing-1',
    });
    expect(deps.ingestText).not.toHaveBeenCalled();
  });

  it('merges repeats inside the same batch', async () => {
    const deps = makeDeps();
    const entry = { text: 'Marcus ran his first marathon in the spring.' };
    const result = await importLoreEntries(USER_ID, [entry, entry], deps);
    expect(result.counts).toEqual({ created: 1, merged: 1, failed: 0, total: 2, review: 0 });
    expect(deps.ingestText).toHaveBeenCalledTimes(1);
  });

  it('partial failure does not fail the batch', async () => {
    const deps = makeDeps({
      ingestText: vi
        .fn()
        .mockResolvedValueOnce('msg-ok-1')
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('synthetic persist failure'))
        .mockResolvedValueOnce('msg-ok-2'),
    });
    const result = await importLoreEntries(
      USER_ID,
      [
        { text: 'Marcus bought a bicycle for his commute.' },
        { text: 'Marcus visited Jamie in the mountains.' },
        { text: 'Marcus learned to bake sourdough bread.' },
        { text: '   ' },
        { text: 'x'.repeat(MAX_IMPORT_ENTRY_CHARS + 1) },
        { text: 'Marcus joined a weekend robotics club.' },
      ],
      deps,
    );
    expect(result.counts).toEqual({ created: 2, merged: 0, failed: 4, total: 6, review: 0 });
    expect(result.results.map((r) => [r.status, r.reason])).toEqual([
      ['created', undefined],
      ['failed', 'persist_failed'],
      ['failed', 'persist_failed'],
      ['failed', 'empty'],
      ['failed', 'too_long'],
      ['created', undefined],
    ]);
  });
});

describe('normalizeOccurredAt', () => {
  it('drops invalid and future dates, normalizes valid ones', async () => {
    const { normalizeOccurredAt } = await import('./loreImportService');
    expect(normalizeOccurredAt('not-a-date')).toBeUndefined();
    expect(normalizeOccurredAt('2999-01-01')).toBeUndefined();
    expect(normalizeOccurredAt('2022-03-04')).toBe('2022-03-04T00:00:00.000Z');
    // Impossible dates reject instead of rolling over (2021-02-31 -> Mar 3).
    expect(normalizeOccurredAt('2021-02-31')).toBeUndefined();
    expect(normalizeOccurredAt('2020-02-29')).toBe('2020-02-29T00:00:00.000Z');
  });
});

describe('importLoreEntries — truth gate (fast, no overwrite)', () => {
  it('auto-accepts high-confidence lore and batches contradictions for later review', async () => {
    const deps = makeDeps();
    const result = await importLoreEntries(
      USER_ID,
      [
        { text: 'Marcus lives in Seattle.', source: 'email' },
        { text: 'Marcus lives in Austin.', source: 'chatgpt' },
        { text: 'In 2024, email shows travel involving Example Airlines.', source: 'email' },
      ],
      deps,
    );
    // Both contradicting sides are stored as-is; nothing is overwritten.
    expect(result.counts).toEqual({ created: 3, merged: 0, failed: 0, total: 3, review: 2 });
    expect(result.results[0].truth?.decision).toBe('review_later');
    expect(result.results[1].truth?.decision).toBe('review_later');
    expect(result.results[2].truth?.decision).toBe('auto_accept');
    expect(result.results[2].truth?.provenance).toBe('import:email');
  });
});
