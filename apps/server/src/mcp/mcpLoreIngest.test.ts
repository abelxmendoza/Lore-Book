import { beforeEach, describe, it, expect, vi } from 'vitest';

const mockLoadPrefs = vi.fn();
const mockIngestStandaloneText = vi.fn(async () => 'msg-synthetic-1');
const mockAudit = vi.fn(async () => undefined);

vi.mock('../services/preferences/livingMemoryPreferences', () => ({
  loadLivingMemoryPreferences: (...args: unknown[]) => mockLoadPrefs(...args),
}));

vi.mock('../services/omegaChatService', () => ({
  omegaChatService: {
    ingestStandaloneText: (...args: unknown[]) => mockIngestStandaloneText(...args),
  },
}));

vi.mock('./mcpAuditService', () => ({
  auditMcpToolCall: (...args: unknown[]) => mockAudit(...args),
}));

import { assessNarrative, mcpIngestStory } from './mcpLoreIngest';
import type { McpAuthContext } from './types';

describe('assessNarrative — dev-session lore guard', () => {
  it('accepts real autobiographical narrative (a club story)', () => {
    const story =
      'I went to the club last night after the comic con, there was an afters at the Warehouse. ' +
      'I got to dance with Mothdoll and Vexadoll and I was grabbing Vexadoll by the waist. ' +
      'Later I stopped by my tia’s to eat before the afters.';
    expect(assessNarrative(story)).toEqual({ isNarrative: true, reason: 'narrative' });
  });

  it('rejects technical discussion even in first person', () => {
    for (const text of [
      'I fixed the resolver bug by adding a migration and now the tests pass in CI',
      'I think we should refactor the ingestion endpoint, the API returns error TS2345',
      'My plan: npm run build, then git push to main and CREATE TABLE for the roster',
      'const x = () => { return 1 } // I wrote this function for my app',
    ]) {
      expect(assessNarrative(text).isNarrative, text).toBe(false);
    }
  });

  it('rejects third-person text with no autobiographical voice', () => {
    const r = assessNarrative('The quarterly report shows revenue increased across all regions during the fiscal year.');
    expect(r).toEqual({ isNarrative: false, reason: 'no_first_person' });
  });

  it('rejects too-short fragments', () => {
    expect(assessNarrative('I saw her.')).toEqual({ isNarrative: false, reason: 'too_short' });
  });

  it('accepts emotional life narrative that mentions no tech', () => {
    const r = assessNarrative(
      'My uncle Juan came over for dinner and we talked about my grandmother for hours. I miss how things used to be.',
    );
    expect(r.isNarrative).toBe(true);
  });
});


describe('mcpIngestStory — writeLivingMemory gate', () => {
  const ctx: McpAuthContext = {
    user: {
      id: '11111111-1111-1111-1111-111111111111',
      email: 'marcus@example.com',
      lastSignInAt: '2026-01-01T00:00:00Z',
      fullName: 'Marcus',
    },
    clientId: 'ingest-gate-test',
    requestId: 'req-ingest-gate',
    scopes: ['memory:read', 'memory:write'],
  };

  const story =
    'I started my new job at Vanguard Robotics this week and I met my teammate Jamie. ' +
    'We had lunch together and I told her about my move to the new apartment.';

  const basePrefs = {
    useLivingMemory: true,
    writeLivingMemory: true,
    ambientCapturePaused: false,
    externalContextWrites: true,
    autoFileNotableEvents: true,
  };

  beforeEach(() => {
    mockLoadPrefs.mockReset();
    mockIngestStandaloneText.mockClear();
    mockAudit.mockClear();
  });

  it('rejects ingest when writeLivingMemory is off, without storing', async () => {
    mockLoadPrefs.mockResolvedValue({ ...basePrefs, writeLivingMemory: false });

    const result = await mcpIngestStory(ctx, { story, source_tool: 'test_agent' });

    expect(result.accepted).toBe(false);
    expect(result.reason).toBe('write_living_memory_disabled');
    expect(result.note).toContain('turned off Living Memory writes');
    expect(mockIngestStandaloneText).not.toHaveBeenCalled();
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'denied', errorCode: 'write_living_memory_disabled' }),
    );
  });

  it('allows ingest when writeLivingMemory is on', async () => {
    mockLoadPrefs.mockResolvedValue(basePrefs);

    const result = await mcpIngestStory(ctx, { story, source_tool: 'test_agent' });

    expect(result.accepted).toBe(true);
    expect(result.reason).toBe('stored');
    expect(result.messageId).toBe('msg-synthetic-1');
    expect(mockIngestStandaloneText).toHaveBeenCalledTimes(1);
  });

  it('ambientCapturePaused does not block an explicit write', async () => {
    mockLoadPrefs.mockResolvedValue({ ...basePrefs, ambientCapturePaused: true });

    const result = await mcpIngestStory(ctx, { story, source_tool: 'test_agent' });

    expect(result.accepted).toBe(true);
    expect(mockIngestStandaloneText).toHaveBeenCalledTimes(1);
  });
});
