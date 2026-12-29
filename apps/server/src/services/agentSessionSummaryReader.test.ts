import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabaseAdmin } from './supabaseClient';
import { readAgentSessionSummaries } from './agentSessionSummaryReader';

const { from, select, eq, order, limit } = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}));

vi.mock('./supabaseClient', () => ({ supabaseAdmin: { from } }));

beforeEach(() => {
  vi.clearAllMocks();
  from.mockReturnValue({ select });
  select.mockReturnValue({ eq });
  eq.mockReturnValue({ order });
  order.mockReturnValue({ order, limit });
  limit.mockResolvedValue({ data: [], error: null });
});

describe('readAgentSessionSummaries', () => {
  it('limits reads to the signed-in account and orders newest first', async () => {
    expect(await readAgentSessionSummaries('test-user', 20)).toEqual({ ok: true, summaries: [] });
    expect(supabaseAdmin.from).toHaveBeenCalledWith('agent_session_summaries');
    expect(eq).toHaveBeenCalledWith('user_id', 'test-user');
    expect(order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false });
    expect(order).toHaveBeenNthCalledWith(2, 'idempotency_key');
    expect(limit).toHaveBeenCalledWith(20);
  });

  it('bounds the result size and reports storage errors', async () => {
    limit.mockResolvedValue({ data: null, error: { code: 'unavailable' } });
    expect(await readAgentSessionSummaries('test-user', 999)).toEqual({
      ok: false,
      reason: 'storage_failed',
    });
    expect(limit).toHaveBeenCalledWith(50);
  });
});
