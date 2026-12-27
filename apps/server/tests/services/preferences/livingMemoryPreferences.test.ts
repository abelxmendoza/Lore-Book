import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getUserById, updateUserById } = vi.hoisted(() => ({
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
}));

vi.mock('../../../src/services/supabaseClient', () => ({
  supabaseAdmin: { auth: { admin: { getUserById, updateUserById } } },
}));

import {
  DEFAULT_LIVING_MEMORY_PREFERENCES,
  loadLivingMemoryPreferences,
  normalizeLivingMemoryPreferences,
  saveLivingMemoryPreferences,
} from '../../../src/services/preferences/livingMemoryPreferences';

/** Fresh module = fresh server process: nothing cached in memory. */
async function restartedServer() {
  vi.resetModules();
  return import('../../../src/services/preferences/livingMemoryPreferences');
}

describe('livingMemoryPreferences', () => {
  let metadata: Record<string, unknown>;

  beforeEach(() => {
    metadata = { full_name: 'Jamie' };
    getUserById.mockReset().mockImplementation(async () => ({
      data: { user: { user_metadata: metadata } },
      error: null,
    }));
    updateUserById.mockReset().mockImplementation(async (_id, patch) => {
      metadata = patch.user_metadata;
      return { data: {}, error: null };
    });
  });

  it('returns defaults for empty user id', async () => {
    await expect(loadLivingMemoryPreferences('')).resolves.toEqual(
      DEFAULT_LIVING_MEMORY_PREFERENCES,
    );
  });

  it('round-trips saved preferences', async () => {
    const userId = `living-memory-test-${Date.now()}`;
    const saved = await saveLivingMemoryPreferences(userId, {
      useLivingMemory: false,
      ambientCapturePaused: true,
    });

    expect(saved.useLivingMemory).toBe(false);
    expect(saved.writeLivingMemory).toBe(true);
    expect(saved.ambientCapturePaused).toBe(true);
    expect(saved.externalContextWrites).toBe(true);

    const loaded = await loadLivingMemoryPreferences(userId);
    expect(loaded).toEqual(saved);
  });

  it('autoFileNotableEvents defaults to false (opt-in)', () => {
    expect(DEFAULT_LIVING_MEMORY_PREFERENCES.autoFileNotableEvents).toBe(false);
    // Existing stored prefs without the key, and junk values, stay off.
    expect(normalizeLivingMemoryPreferences({}).autoFileNotableEvents).toBe(false);
    expect(
      normalizeLivingMemoryPreferences({ useLivingMemory: true }).autoFileNotableEvents,
    ).toBe(false);
    expect(
      normalizeLivingMemoryPreferences({ autoFileNotableEvents: 'yes' }).autoFileNotableEvents,
    ).toBe(false);
    expect(normalizeLivingMemoryPreferences(null).autoFileNotableEvents).toBe(false);
  });

  it('round-trips autoFileNotableEvents=true', async () => {
    expect(
      normalizeLivingMemoryPreferences({ autoFileNotableEvents: true }).autoFileNotableEvents,
    ).toBe(true);

    const userId = `living-memory-autofile-test-${Date.now()}`;
    const saved = await saveLivingMemoryPreferences(userId, {
      autoFileNotableEvents: true,
    });
    expect(saved.autoFileNotableEvents).toBe(true);

    const loaded = await loadLivingMemoryPreferences(userId);
    expect(loaded.autoFileNotableEvents).toBe(true);
  });

  it('keeps a paused setting after a server restart', async () => {
    await saveLivingMemoryPreferences('u1', { ambientCapturePaused: true, writeLivingMemory: false });

    const server = await restartedServer();
    const prefs = await server.loadLivingMemoryPreferences('u1');

    expect(prefs.ambientCapturePaused).toBe(true);
    expect(prefs.writeLivingMemory).toBe(false);
  });

  it('leaves other account metadata alone', async () => {
    await saveLivingMemoryPreferences('u1', { useLivingMemory: false });
    expect(metadata.full_name).toBe('Jamie');
  });

  it('rejects when the change could not be stored', async () => {
    updateUserById.mockResolvedValue({ data: null, error: new Error('unavailable') });
    await expect(
      saveLivingMemoryPreferences('u1', { writeLivingMemory: false }),
    ).rejects.toThrow('unavailable');
  });

  it('falls back to the last known choice when a read fails', async () => {
    await saveLivingMemoryPreferences('u2', { writeLivingMemory: false });
    getUserById.mockRejectedValueOnce(new Error('down'));
    expect((await loadLivingMemoryPreferences('u2')).writeLivingMemory).toBe(false);
  });
});
