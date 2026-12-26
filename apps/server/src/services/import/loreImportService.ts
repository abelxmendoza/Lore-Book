/**
 * "Import your lore" — bulk transfer of existing lore into LoreBook.
 *
 * One shared path for both surfaces: the authenticated web endpoint
 * (POST /api/import/lore) and the MCP `ingest_stories` tool for connected
 * agents. Every entry goes through the same ingestion pipeline as
 * `ingest_story` (journal entry, extraction, embedding, resolve-before-write
 * dedupe) with provenance source='import'.
 *
 * Deliberate differences from ingest_story:
 * - No narrative guard. Imports are explicit user transfers and exported
 *   memories from other assistants are often third-person ("User works at…");
 *   rejecting those would break the feature's main use case. Entries are
 *   still story text the user chose to bring over, and high-risk claims
 *   still pass through the Memory Review Queue downstream.
 * - Exact duplicates (same final text already stored for this user, or
 *   repeated inside the batch) report as 'merged' instead of re-storing.
 *   Near-duplicates are resolved by the pipeline's existing machinery.
 *
 * Partial failure never fails the batch: each entry reports its own status.
 */

export const MAX_IMPORT_ENTRIES = 200;
export const MAX_IMPORT_ENTRY_CHARS = 20_000;

export type LoreImportEntry = {
  text: string;
  /** ISO date the event happened, when known. */
  occurredAt?: string;
  /** Where this entry came from (e.g. "chatgpt_export", "notes"). */
  source?: string;
};

export type LoreImportEntryStatus = 'created' | 'merged' | 'failed';

export type LoreImportEntryResult = {
  index: number;
  status: LoreImportEntryStatus;
  /** Machine-readable detail: 'empty' | 'too_long' | 'duplicate' | 'persist_failed'. */
  reason?: string;
  messageId?: string;
};

export type LoreImportResult = {
  results: LoreImportEntryResult[];
  counts: { created: number; merged: number; failed: number; total: number };
};

export class LoreImportGateError extends Error {
  readonly code = 'write_living_memory_disabled';
  constructor() {
    super(
      'The user has turned off Living Memory writes in LoreBook settings, so lore cannot be imported. Do not retry until they turn it back on.',
    );
    this.name = 'LoreImportGateError';
  }
}

export class LoreImportValidationError extends Error {
  readonly code = 'invalid_import_batch';
  constructor(message: string) {
    super(message);
    this.name = 'LoreImportValidationError';
  }
}

export type LoreImportDeps = {
  loadWriteEnabled: (userId: string) => Promise<boolean>;
  /** Returns the existing message id when this exact text is already stored. */
  findExistingMessageId: (userId: string, text: string) => Promise<string | null>;
  /** Stores one entry through the ingestion pipeline; null on failure. */
  ingestText: (
    userId: string,
    text: string,
    opts: { source: string; occurredAt?: string },
  ) => Promise<string | null>;
};

async function defaultDeps(): Promise<LoreImportDeps> {
  const { loadLivingMemoryPreferences } = await import(
    '../preferences/livingMemoryPreferences'
  );
  const { supabaseAdmin } = await import('../supabaseClient');
  const { omegaChatService } = await import('../omegaChatService');
  return {
    loadWriteEnabled: async (userId) =>
      (await loadLivingMemoryPreferences(userId)).writeLivingMemory,
    findExistingMessageId: async (userId, text) => {
      const { data } = await supabaseAdmin
        .from('chat_messages')
        .select('id')
        .eq('user_id', userId)
        .eq('content', text)
        .limit(1)
        .maybeSingle();
      return data?.id ?? null;
    },
    ingestText: (userId, text, opts) =>
      omegaChatService.ingestStandaloneText(userId, text, opts),
  };
}

/** Valid past/present occurrence date as ISO, else undefined (invalid/future dropped). */
export function normalizeOccurredAt(value?: string | null): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || parsed > Date.now() + 24 * 60 * 60 * 1000) return undefined;
  return new Date(parsed).toISOString();
}

function sanitizeSource(source?: string): string {
  const cleaned = (source ?? '').replace(/[^a-z0-9_-]/gi, '_').slice(0, 60);
  return cleaned ? `import:${cleaned}` : 'import';
}

export function validateImportBatch(entries: unknown): LoreImportEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new LoreImportValidationError('entries must be a non-empty array');
  }
  if (entries.length > MAX_IMPORT_ENTRIES) {
    throw new LoreImportValidationError(
      `entries is capped at ${MAX_IMPORT_ENTRIES} per request (got ${entries.length}); split the import into batches`,
    );
  }
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || typeof (entry as LoreImportEntry).text !== 'string') {
      throw new LoreImportValidationError(`entries[${index}].text must be a string`);
    }
    const e = entry as LoreImportEntry;
    return {
      text: e.text,
      occurredAt: typeof e.occurredAt === 'string' ? e.occurredAt : undefined,
      source: typeof e.source === 'string' ? e.source : undefined,
    };
  });
}

/**
 * Import a batch of lore entries for one user.
 *
 * Throws LoreImportValidationError for a malformed/oversized batch and
 * LoreImportGateError when the user has Living Memory writes off (the same
 * gate as ingest_story; ambientCapturePaused deliberately does not block an
 * explicit user-requested import).
 */
export async function importLoreEntries(
  userId: string,
  rawEntries: unknown,
  depsOverride?: Partial<LoreImportDeps>,
): Promise<LoreImportResult> {
  const entries = validateImportBatch(rawEntries);
  // Only load the real pipeline deps that weren't injected (tests inject all).
  const deps: LoreImportDeps =
    depsOverride?.loadWriteEnabled && depsOverride?.findExistingMessageId && depsOverride?.ingestText
      ? (depsOverride as LoreImportDeps)
      : { ...(await defaultDeps()), ...depsOverride };

  if (!(await deps.loadWriteEnabled(userId))) {
    throw new LoreImportGateError();
  }

  const results: LoreImportEntryResult[] = [];
  const seenInBatch = new Map<string, string | undefined>();

  for (const [index, entry] of entries.entries()) {
    const text = entry.text.trim();
    if (!text) {
      results.push({ index, status: 'failed', reason: 'empty' });
      continue;
    }
    if (text.length > MAX_IMPORT_ENTRY_CHARS) {
      results.push({ index, status: 'failed', reason: 'too_long' });
      continue;
    }

    const finalText = entry.occurredAt
      ? `${text}\n\n(This happened on ${entry.occurredAt}.)`
      : text;

    try {
      if (seenInBatch.has(finalText)) {
        results.push({
          index,
          status: 'merged',
          reason: 'duplicate',
          messageId: seenInBatch.get(finalText),
        });
        continue;
      }
      const existingId = await deps.findExistingMessageId(userId, finalText);
      if (existingId) {
        seenInBatch.set(finalText, existingId);
        results.push({ index, status: 'merged', reason: 'duplicate', messageId: existingId });
        continue;
      }
      const messageId = await deps.ingestText(userId, finalText, {
        source: sanitizeSource(entry.source),
        // Structured occurrence, not just the text suffix: timeline and
        // swimlanes bucket by occurred_at, so imports land in their own
        // year instead of import day.
        occurredAt: normalizeOccurredAt(entry.occurredAt),
      });
      if (!messageId) {
        results.push({ index, status: 'failed', reason: 'persist_failed' });
        continue;
      }
      seenInBatch.set(finalText, messageId);
      results.push({ index, status: 'created', messageId });
    } catch {
      // One bad entry must not fail the batch.
      results.push({ index, status: 'failed', reason: 'persist_failed' });
    }
  }

  const counts = { created: 0, merged: 0, failed: 0, total: results.length };
  for (const r of results) counts[r.status] += 1;
  return { results, counts };
}
