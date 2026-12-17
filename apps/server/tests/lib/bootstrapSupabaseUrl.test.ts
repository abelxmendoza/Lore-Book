import { describe, expect, it, vi } from 'vitest';

const CUSTOM = 'https://auth.custom.test';
const WORKING = 'https://projectref.supabase.co';
const seenByApp = vi.hoisted(() => ({ url: '' }));

vi.mock('../../src/config', () => ({ config: { supabaseUrl: 'https://auth.custom.test' } }));
vi.mock('../../src/lib/monitoring', () => ({ initErrorTracking: vi.fn() }));
vi.mock('../../src/lib/supabaseUrlResolution', () => ({
  resolveSupabaseUrlAtBoot: vi.fn(async () => 'https://projectref.supabase.co'),
}));
vi.mock('../../src/index', async () => {
  const { config } = await import('../../src/config');
  seenByApp.url = config.supabaseUrl;
  return {};
});

describe('bootstrap', () => {
  it('gives the app the reachable Supabase URL before any route module loads', async () => {
    await import('../../src/bootstrap');
    await vi.waitFor(() => expect(seenByApp.url).not.toBe(''));
    expect(seenByApp.url).toBe(WORKING);
    expect(seenByApp.url).not.toBe(CUSTOM);
  });
});
