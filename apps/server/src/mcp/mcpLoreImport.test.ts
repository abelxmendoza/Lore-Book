import { beforeEach, describe, it, expect, vi } from 'vitest';

const mockImportLoreEntries = vi.fn(
  async (..._args: unknown[]): Promise<unknown> => undefined,
);
const mockAudit = vi.fn(async () => undefined);

vi.mock('../services/import/loreImportService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/import/loreImportService')>();
  return {
    ...actual,
    importLoreEntries: (...args: unknown[]) => mockImportLoreEntries(...args),
  };
});

vi.mock('./mcpAuditService', () => ({
  auditMcpToolCall: (...args: unknown[]) => mockAudit(...args),
}));

import { mcpIngestStories } from './mcpLoreImport';
import { LoreImportGateError } from '../services/import/loreImportService';
import type { McpAuthContext } from './types';

const baseCtx: McpAuthContext = {
  user: {
    id: '11111111-1111-1111-1111-111111111111',
    email: 'marcus@example.com',
    lastSignInAt: '2026-01-01T00:00:00Z',
    fullName: 'Marcus',
  },
  clientId: 'ingest-stories-test',
  requestId: 'req-ingest-stories',
  scopes: ['memory:read', 'memory:write'],
};

const entries = [
  { text: 'Marcus started at Vanguard Robotics this spring.' },
  { text: 'Jamie taught Marcus to bake sourdough.', occurred_at: '2025-06-01' },
];

describe('mcpIngestStories — bulk lore import', () => {
  beforeEach(() => {
    mockImportLoreEntries.mockReset();
    mockAudit.mockClear();
  });

  it('denies a read-only token without importing', async () => {
    const result = await mcpIngestStories(
      { ...baseCtx, scopes: ['memory:read'] },
      { entries, source_tool: 'test_agent' },
    );
    expect(result.accepted).toBe(false);
    expect(result.reason).toBe('insufficient_scope');
    expect(mockImportLoreEntries).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'denied', errorCode: 'insufficient_scope' }),
    );
  });

  it('maps entries to the shared import service and returns counts', async () => {
    mockImportLoreEntries.mockResolvedValue({
      results: [
        { index: 0, status: 'created', messageId: 'msg-1' },
        { index: 1, status: 'merged', reason: 'duplicate', messageId: 'msg-0' },
      ],
      counts: { created: 1, merged: 1, failed: 0, total: 2 },
    });

    const result = await mcpIngestStories(baseCtx, { entries, source_tool: 'test_agent' });

    expect(mockImportLoreEntries).toHaveBeenCalledWith(baseCtx.user.id, [
      { text: entries[0].text, occurredAt: undefined, source: 'test_agent' },
      { text: entries[1].text, occurredAt: '2025-06-01', source: 'test_agent' },
    ]);
    expect(result.accepted).toBe(true);
    if (result.accepted) {
      expect(result.counts).toEqual({ created: 1, merged: 1, failed: 0, total: 2 });
    }
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'ingest_stories', status: 'ok' }),
    );
  });

  it('surfaces the writeLivingMemory gate as a denial, not a throw', async () => {
    mockImportLoreEntries.mockRejectedValue(new LoreImportGateError());
    const result = await mcpIngestStories(baseCtx, { entries, source_tool: 'test_agent' });
    expect(result.accepted).toBe(false);
    expect(result.reason).toBe('write_living_memory_disabled');
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'denied', errorCode: 'write_living_memory_disabled' }),
    );
  });
});
