/**
 * Living Memory preferences — LoreBook’s user-facing analog of Codex
 * use_memories / generate_memories / ambient pause controls.
 *
 * Persisted on the auth user's user_metadata.living_memory. The user_profiles
 * table this used to target was never created in production, so every change
 * was lost on the next server restart.
 */

import { logger } from '../../logger';
import { supabaseAdmin } from '../supabaseClient';

export type LivingMemoryPreferences = {
  /** Inject life-graph evidence into Working Memory / recall. */
  useLivingMemory: boolean;
  /** Allow this session’s content to propose durable memory writes. */
  writeLivingMemory: boolean;
  /** Pause ambient Life Chronicle intake (e.g. X → lore). */
  ambientCapturePaused: boolean;
  /** Allow durable writes that originated from external/integration context. */
  externalContextWrites: boolean;
  /**
   * Opt-in: connected AI agents (MCP) file notable life events via
   * ingest_story as they come up in conversation, without asking each time.
   * Default off — ambient intake is opt-in (product invariant).
   */
  autoFileNotableEvents: boolean;
};

export const DEFAULT_LIVING_MEMORY_PREFERENCES: LivingMemoryPreferences = {
  useLivingMemory: true,
  writeLivingMemory: true,
  ambientCapturePaused: false,
  externalContextWrites: true,
  autoFileNotableEvents: false,
};

const META_KEY = 'living_memory';

const mem = new Map<string, LivingMemoryPreferences>();

export function normalizeLivingMemoryPreferences(raw: unknown): LivingMemoryPreferences {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    useLivingMemory: typeof src.useLivingMemory === 'boolean'
      ? src.useLivingMemory
      : DEFAULT_LIVING_MEMORY_PREFERENCES.useLivingMemory,
    writeLivingMemory: typeof src.writeLivingMemory === 'boolean'
      ? src.writeLivingMemory
      : DEFAULT_LIVING_MEMORY_PREFERENCES.writeLivingMemory,
    ambientCapturePaused: typeof src.ambientCapturePaused === 'boolean'
      ? src.ambientCapturePaused
      : DEFAULT_LIVING_MEMORY_PREFERENCES.ambientCapturePaused,
    externalContextWrites: typeof src.externalContextWrites === 'boolean'
      ? src.externalContextWrites
      : DEFAULT_LIVING_MEMORY_PREFERENCES.externalContextWrites,
    autoFileNotableEvents: typeof src.autoFileNotableEvents === 'boolean'
      ? src.autoFileNotableEvents
      : DEFAULT_LIVING_MEMORY_PREFERENCES.autoFileNotableEvents,
  };
}

async function readUserMetadata(userId: string): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (error) throw error;
  return (data.user?.user_metadata ?? {}) as Record<string, unknown>;
}

export async function loadLivingMemoryPreferences(
  userId: string,
): Promise<LivingMemoryPreferences> {
  if (!userId) return { ...DEFAULT_LIVING_MEMORY_PREFERENCES };

  try {
    const metadata = await readUserMetadata(userId);
    const prefs = normalizeLivingMemoryPreferences(metadata[META_KEY]);
    mem.set(userId, prefs);
    return prefs;
  } catch (e) {
    // Prefer the last choice this process saw over the permissive defaults.
    logger.warn({ e, userId }, 'livingMemoryPreferences: load failed, using fallback');
    return mem.get(userId) ?? { ...DEFAULT_LIVING_MEMORY_PREFERENCES };
  }
}

/** Throws when the change could not be stored, so callers never report a false save. */
export async function saveLivingMemoryPreferences(
  userId: string,
  patch: Partial<LivingMemoryPreferences>,
): Promise<LivingMemoryPreferences> {
  const metadata = await readUserMetadata(userId);
  const current = normalizeLivingMemoryPreferences(metadata[META_KEY]);
  const next = normalizeLivingMemoryPreferences({ ...current, ...patch });

  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    user_metadata: { ...metadata, [META_KEY]: next },
  });
  if (error) throw error;

  mem.set(userId, next);
  return next;
}
