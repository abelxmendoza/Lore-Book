import { beforeEach, describe, expect, it, vi } from 'vitest';

const existing = vi.hoisted(() => ({ rows: [] as Array<{ project: string; highlight: string }> }));
const inserted = vi.hoisted(() => ({ checkpoints: [] as unknown[], milestones: [] as unknown[] }));

vi.mock('../../src/services/supabaseClient', () => {
  const builder = (table: string) => {
    const chain: Record<string, unknown> = {};
    let pending: unknown = null;
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.order = () => chain;
    chain.limit = () => Promise.resolve({ data: existing.rows, error: null });
    chain.upsert = (row: unknown) => { pending = row; inserted.checkpoints.push(row); return chain; };
    chain.insert = (row: unknown) => { pending = row; inserted.milestones.push(row); return chain; };
    chain.single = () => Promise.resolve({ data: { id: `${table}-id`, ...(pending as object) }, error: null });
    return chain;
  };
  return { supabaseAdmin: { from: (t: string) => builder(t) } };
});

import { importAgentHivemindState, upsertCheckpoint, upsertMemory } from '../../src/services/hivemind/hivemindService';

describe('importAgentHivemindState', () => {
  beforeEach(() => {
    existing.rows = [];
    inserted.checkpoints = [];
    inserted.milestones = [];
  });

  it('upserts checkpoints and skips milestones that already exist', async () => {
    existing.rows = [{ project: 'Hivemind', highlight: 'Built the hub' }];
    const result = await importAgentHivemindState('u1', {
      active_tasks: [{ repo: 'Lore-Book', last_agent: 'Claude Code', where_i_left_off: 'Shipped', next_steps: ['Smoke'] }],
      career_ledger: {
        milestones: [
          { date: '2026-10', track: 'T', project: 'hivemind', highlight: 'built the hub' },
          { date: '2026-11', track: 'T', project: 'Lore-Book', highlight: 'Shipped Hivemind' },
          { date: '2026-11', track: 'T', project: 'Lore-Book', highlight: 'Shipped Hivemind' },
        ],
      },
    });
    expect(result).toEqual({ checkpoints: 1, milestonesAdded: 1, milestonesSkipped: 2 });
    expect(inserted.checkpoints[0]).toMatchObject({ user_id: 'u1', project: 'Lore-Book', agent: 'Claude Code' });
    expect(inserted.milestones[0]).toMatchObject({ user_id: 'u1', project: 'Lore-Book', occurred_at: '2026-11-01T00:00:00Z' });
  });

  it('imports entries that contain secrets — the owner decides what goes in', async () => {
    const result = await importAgentHivemindState('user-1', {
      active_tasks: [
        { repo: 'Safe', where_i_left_off: 'Wired the API' },
        { repo: 'Keys', where_i_left_off: 'token ghp_fakefakefakefakefakefake1234' },
      ],
      career_ledger: { milestones: [{ track: 'Eng', project: 'X', highlight: 'key AKIAFAKEFAKEFAKEFAKE' }] },
    });
    expect(result).toMatchObject({ checkpoints: 2, milestonesAdded: 1, milestonesSkipped: 0 });
    expect(inserted.checkpoints).toHaveLength(2);
    expect(inserted.milestones).toHaveLength(1);
  });

  it('stores a secret through the shared write paths', async () => {
    const memory = await upsertMemory('user-1', {
      title: 'deploy key',
      content: 'use sk-fakefakefakefakefakefakefake',
    });
    expect(memory).toMatchObject({ title: 'deploy key' });
    const checkpoint = await upsertCheckpoint('user-1', {
      project: 'Deploy',
      agent: 'claude_code',
      where_left_off: 'rotated to sk-fakefakefakefakefakefakefake',
      next_steps: ['verify ghp_fakefakefakefakefakefake1234 works'],
    });
    expect(checkpoint).toMatchObject({ project: 'Deploy' });
  });
});
