import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIVING_MEMORY_PREFERENCES,
  loadLivingMemoryPreferences,
  normalizeLivingMemoryPreferences,
  saveLivingMemoryPreferences,
} from '../../../src/services/preferences/livingMemoryPreferences';

describe('livingMemoryPreferences', () => {
  it('returns defaults for empty user id', async () => {
    await expect(loadLivingMemoryPreferences('')).resolves.toEqual(
      DEFAULT_LIVING_MEMORY_PREFERENCES,
    );
  });

  it('round-trips in-memory when profile write is unavailable', async () => {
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
});
