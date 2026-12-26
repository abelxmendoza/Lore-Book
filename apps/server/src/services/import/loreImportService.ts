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

import { inferImportOccurredAt } from './importOccurredAtInference';
import { assessTruthBatch, type TruthAssessment } from './truthGate';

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
  /**
   * Truth gate verdict: high-confidence lore auto-accepts; contradictions
   * and low-confidence inference are preserved as-is and flagged
   * review_later for the Memory Review Queue. Never an overwrite.
   */
  truth?: TruthAssessment;
};

export type LoreImportResult = {
  results: LoreImportEntryResult[];
  counts: { created: number; merged: number; failed: number; total: number; review: number };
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

/** Normalize a user-supplied occurrence date; invalid/future dates drop. */
export function normalizeOccurredAt(value?: string): string | undefined {
  if (!value) return undefined;
  // Date.parse rolls impossible dates over (2021-02-31 -> Mar 3); an
  // imported story must land on its real date or none, never a shifted one.
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (isoDay) {
    const [y, m, d] = [Number(isoDay[1]), Number(isoDay[2]), Number(isoDay[3])];
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
      return undefined;
    }
  }
  const t = Date.parse(value);
  if (!Number.isFinite(t) || t > Date.now()) return undefined;
  return new Date(t).toISOString();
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

  // Batch truth check up front: contradictions flag each other for later
  // review without blocking or rewriting anything in the batch.
  const truth = assessTruthBatch(
    entries.map((e) => ({ text: e.text, source: sanitizeSource(e.source) })),
  );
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

    // Agents ingesting importer stories via MCP sometimes omit occurredAt;
    // a year-prefixed import story ("In 2009, my email history shows …")
    // still carries its year, so infer Jan 1 of that year instead of
    // bucketing the entry at import day.
    const occurredAt =
      normalizeOccurredAt(entry.occurredAt) ??
      inferImportOccurredAt(text, { source: entry.source ?? '' });
    const finalText = occurredAt
      ? `${text}\n\n(This happened on ${occurredAt.slice(0, 10)}.)`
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
        results.push({ index, status: 'merged', reason: 'duplicate', messageId: existingId, truth: truth[index] });
        continue;
      }
      const messageId = await deps.ingestText(userId, finalText, {
        source: sanitizeSource(entry.source),
        ...(occurredAt ? { occurredAt } : {}),
      });
      if (!messageId) {
        results.push({ index, status: 'failed', reason: 'persist_failed' });
        continue;
      }
      seenInBatch.set(finalText, messageId);
      results.push({ index, status: 'created', messageId, truth: truth[index] });
    } catch {
      // One bad entry must not fail the batch.
      results.push({ index, status: 'failed', reason: 'persist_failed' });
    }
  }

  const counts = { created: 0, merged: 0, failed: 0, total: results.length, review: 0 };
  for (const r of results) {
    counts[r.status] += 1;
    if (r.truth?.decision === 'review_later') counts.review += 1;
  }
  return { results, counts };
}
