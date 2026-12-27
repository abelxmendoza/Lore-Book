/**
 * Backfill: re-date imported lore whose occurrence date only exists in
 * the entry text — either the "(This happened on YYYY-MM-DD.)" suffix or
 * a year-prefixed import story ("In 2009, my email history shows …",
 * "In 2022, my ChatGPT conversations show …").
 *
 * Two row shapes can be mis-dated, and the checker must scan BOTH:
 * 1. chat_messages ingested without metadata.occurredAt (or with an
 *    occurredAt in the wrong year, e.g. stamped at import day). Fix:
 *    set metadata.occurredAt and force re-enqueue through ingestion.
 * 2. journal_entries derived from those imports. The importer often DID
 *    supply occurredAt on the chat message, so shape 1 looks clean,
 *    while the journal entry extraction produced still carries
 *    source='chat' and date=import day (the sentence-initial "In 2009,"
 *    never grounded). search_memories / timeline read journal_entries,
 *    so a chat-only checker reported "no mis-dated imports" while the
 *    journal sat in the import year. Fix: re-date the journal row
 *    directly — re-enqueue alone would leave the mis-dated entry in
 *    place next to a corrected duplicate.
 *
 * Known importer templates match regardless of the row's source field;
 * ordinary chat that merely starts with a year never matches (see
 * importOccurredAtInference). Shared by the CLI script
 * (scripts/backfillImportOccurredAt.ts, any user) and the caller-scoped
 * endpoints. Dry-run unless apply=true.
 *
 * Apply is batched + parallel: HTTP callers cap each request
 * (BACKFILL_APPLY_BATCH_LIMIT) and loop until `remaining` is 0, and
 * updates inside a batch run with bounded concurrency. Sequential
 * per-row updates for ~200 candidates exceeded the web client's 30s
 * timeout (live Dec 26: fix timed out in the UI twice, partially
 * applied each time) even though the server kept going.
 */
import { ingestionQueue } from '../ingestion/ingestionQueue';
import { supabaseAdmin } from '../supabaseClient';

import { IMPORT_OCCURRED_SUFFIX, inferImportOccurredAt } from './importOccurredAtInference';

export { IMPORT_OCCURRED_SUFFIX };

export interface BackfillRow {
  id: string;
  user_id: string;
  session_id: string | null;
  content: string | null;
  metadata: Record<string, unknown> | null;
  created_at?: string | null;
  /** 'journal' rows are journal_entries; absent means chat_messages. */
  kind?: 'chat' | 'journal';
  /** journal_entries.date (current occurrence date), journal rows only. */
  date?: string | null;
  /** journal_entries.source (e.g. 'chat'), journal rows only. */
  source?: string | null;
}

export interface JournalDatePatch {
  date: string;
  timestamp: string;
  end_time: string | null;
  /**
   * DB column vocabulary ONLY: journal_entries_time_precision_check
   * allows exact|day|month|year|approximate. The app/metadata
   * vocabulary calls a precise calendar date 'date' — writing that to
   * the column violates the check constraint and the update fails
   * deterministically (live Dec 26: every suffix-dated journal row
   * stuck, year-precision rows repaired fine).
   */
  time_precision: 'year' | 'day';
  time_confidence: number;
  metadata: Record<string, unknown>;
}

export type BackfillTable = 'chat_messages' | 'journal_entries';

export interface BackfillFailure {
  id: string;
  table: BackfillTable;
  /** Sanitized reason code (see classifyFailureReason) — never row content. */
  reason: string;
  error: string;
}

export interface BackfillFailureSummary {
  table: BackfillTable;
  reason: string;
  count: number;
}

export interface BackfillDeps {
  fetchRows: (userId?: string) => Promise<BackfillRow[]>;
  updateMetadata: (id: string, metadata: Record<string, unknown>) => Promise<string | null>;
  updateJournalDate: (id: string, patch: JournalDatePatch) => Promise<string | null>;
  enqueueForce: (row: BackfillRow) => Promise<string>;
}

export interface BackfillResult {
  dryRun: boolean;
  scanned: number;
  candidates: Array<{ id: string; occurredAt: string; kind: 'chat' | 'journal' }>;
  updated: number;
  enqueued: number;
  failures: BackfillFailure[];
  /** Failure counts by table + sanitized reason. No ids, no content. */
  failureSummary: BackfillFailureSummary[];
  /**
   * Candidates found but NOT attempted this call because of the batch
   * limit (dry-run: every candidate). HTTP apply callers loop with the
   * same limit until this is 0; repaired rows drop out of the next
   * scan, so each loop makes progress unless a batch updates nothing.
   */
  remaining: number;
}

/** Max candidates one HTTP apply request attempts; panel loops. */
export const BACKFILL_APPLY_BATCH_LIMIT = 50;
/** Parallel row updates inside a batch (bounded: DB triggers/reweave). */
export const BACKFILL_APPLY_CONCURRENCY = 10;

/**
 * Map a raw PostgREST/Postgres error message to a stable, PII-free
 * reason code for the apply response and logs. Constraint names are
 * schema identifiers, safe to surface; row values never are.
 */
export function classifyFailureReason(error: string): string {
  const constraint = /constraint "([a-z0-9_]+)"/i.exec(error)?.[1];
  if (/violates check constraint/i.test(error)) {
    return constraint ? `check_violation:${constraint}` : 'check_violation';
  }
  if (/violates not-null constraint/i.test(error)) {
    return constraint ? `not_null_violation:${constraint}` : 'not_null_violation';
  }
  if (/violates foreign key constraint/i.test(error)) {
    return constraint ? `foreign_key_violation:${constraint}` : 'foreign_key_violation';
  }
  if (/duplicate key|violates unique constraint/i.test(error)) {
    return constraint ? `unique_violation:${constraint}` : 'unique_violation';
  }
  if (/row-level security/i.test(error)) return 'row_level_security';
  if (/matched no rows/i.test(error)) return 'no_rows_updated';
  if (/enqueue/i.test(error)) return 'enqueue_failed';
  return 'update_failed';
}

function summarizeFailures(failures: BackfillFailure[]): BackfillFailureSummary[] {
  const byKey = new Map<string, BackfillFailureSummary>();
  for (const failure of failures) {
    const key = `${failure.table}:${failure.reason}`;
    const existing = byKey.get(key);
    if (existing) existing.count += 1;
    else byKey.set(key, { table: failure.table, reason: failure.reason, count: 1 });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count);
}

/**
 * SQL LIKE supersets of the inference patterns. The leading % tolerates
 * leading whitespace/titles in stored content; the pure inference
 * re-checks every fetched row (anchored template match) before it can
 * become a candidate, so a broader fetch cannot create false positives.
 */
const CONTENT_PATTERNS = [
  '%(This happened on %',
  '%In %, my email history shows%',
  '%In %, my ChatGPT%',
  '%In %, my % posts show%',
];

const PAGE_SIZE = 1000;

/**
 * Run `fn` over items with at most `concurrency` in flight. Results
 * keep input order regardless of completion order, so failure lists
 * stay deterministic under parallel updates.
 */
async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await fn(items[index], index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export function defaultBackfillDeps(): BackfillDeps {
  return {
    fetchRows: async (userId) => {
      const byKey = new Map<string, BackfillRow>();
      // Paginate every pattern query: a bare .limit(1000) silently drops
      // rows past the first page (PostgREST also caps page size), which
      // is exactly how a large import can hide its mis-dated tail.
      const collect = async (
        table: 'chat_messages' | 'journal_entries',
        build: (query: any) => any,
      ) => {
        for (let from = 0; ; from += PAGE_SIZE) {
          let query =
            table === 'chat_messages'
              ? supabaseAdmin
                  .from('chat_messages')
                  .select('id, user_id, session_id, content, metadata, created_at')
                  .eq('role', 'user')
              : supabaseAdmin
                  .from('journal_entries')
                  .select('id, user_id, content, metadata, created_at, date, source');
          if (userId) query = query.eq('user_id', userId);
          const { data, error } = await build(query)
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          if (error) throw error;
          const rows = (data ?? []) as BackfillRow[];
          for (const row of rows) {
            byKey.set(`${table}:${row.id}`, {
              ...row,
              kind: table === 'journal_entries' ? 'journal' : 'chat',
              session_id: row.session_id ?? null,
            });
          }
          if (rows.length < PAGE_SIZE) break;
        }
      };
      // The pattern scans are independent; run a few at a time instead
      // of nine sequential LIKE scans eating the client's timeout
      // budget before any update starts. byKey dedupes overlaps.
      const scans: Array<() => Promise<void>> = [];
      for (const pattern of CONTENT_PATTERNS) {
        scans.push(() => collect('chat_messages', (query) => query.like('content', pattern)));
        // Journal rows match on content alone — their source is 'chat'
        // (extraction provenance), never an import marker.
        scans.push(() => collect('journal_entries', (query) => query.like('content', pattern)));
      }
      scans.push(() =>
        collect('chat_messages', (query) =>
          query
            .like('content', '%In ____,%')
            .filter('metadata->>source', 'like', 'import%'),
        ),
      );
      await runWithConcurrency(scans, 3, (scan) => scan());
      return [...byKey.values()];
    },
    // .select('id') so a silent zero-row update (RLS, stale id) counts
    // as a failure instead of a repair the checker then re-reports.
    updateMetadata: async (id, metadata) => {
      const { data, error } = await supabaseAdmin
        .from('chat_messages')
        .update({ metadata })
        .eq('id', id)
        .select('id');
      if (error) return error.message;
      return data && data.length > 0 ? null : 'update matched no rows';
    },
    updateJournalDate: async (id, patch) => {
      const { data, error } = await supabaseAdmin
        .from('journal_entries')
        .update(patch)
        .eq('id', id)
        .select('id');
      if (error) return error.message;
      return data && data.length > 0 ? null : 'update matched no rows';
    },
    enqueueForce: async (row) => {
      const res = await ingestionQueue.enqueueDurable(
        {
          userId: row.user_id,
          chatMessageId: row.id,
          sessionId: row.session_id ?? '',
          conversationHistory: [],
          force: true,
        },
        'LOW',
      );
      return res.status;
    },
  };
}

function yearOf(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-/.test(value) ? value.slice(0, 4) : null;
}

/**
 * Decide whether a fetched row is mis-dated, and to what. Exported for
 * tests. Returns the occurredAt to write, or null when the row is fine.
 */
export function backfillCandidateFor(row: BackfillRow): string | null {
  const occurredAt = inferImportOccurredAt(row.content, row.metadata);
  if (!occurredAt) return null;
  // Never move an entry forward past the day it was actually recorded.
  if (row.created_at && occurredAt > row.created_at) return null;

  if (row.kind === 'journal') {
    // Already sitting in the story's year: correctly dated (a precise
    // in-year date beats the inferred Jan 1). Null/wrong-year date —
    // including import-day stamps — is the mis-dated shape.
    if (yearOf(row.date) === occurredAt.slice(0, 4)) return null;
    return occurredAt;
  }

  const existing = row.metadata?.occurredAt;
  if (existing) {
    // A same-year occurredAt is the importer's precise date; keep it
    // (the journal scan repairs any derived entry separately). A
    // wrong-year occurredAt (e.g. import day) is itself the bug.
    if (yearOf(existing) === occurredAt.slice(0, 4)) return null;
  }
  return occurredAt;
}

export async function runBackfillImportOccurredAt(
  opts: {
    userId?: string;
    apply?: boolean;
    /** Cap candidates attempted this call (HTTP batching); omit = all. */
    limit?: number;
    /** Parallel updates inside the batch; clamped to 1..25. */
    concurrency?: number;
  },
  deps: BackfillDeps = defaultBackfillDeps(),
): Promise<BackfillResult> {
  const apply = opts.apply === true;
  const rows = await deps.fetchRows(opts.userId);
  const candidates = rows.flatMap((row) => {
    const occurredAt = backfillCandidateFor(row);
    return occurredAt ? [{ row, occurredAt }] : [];
  });

  const limit =
    opts.limit === undefined
      ? candidates.length
      : Math.max(0, Math.min(Math.floor(opts.limit), candidates.length));
  const batch = apply ? candidates.slice(0, limit) : [];

  const result: BackfillResult = {
    dryRun: !apply,
    scanned: rows.length,
    candidates: candidates.map(({ row, occurredAt }) => ({
      id: row.id,
      occurredAt,
      kind: row.kind === 'journal' ? 'journal' : 'chat',
    })),
    updated: 0,
    enqueued: 0,
    failures: [],
    failureSummary: [],
    remaining: candidates.length - batch.length,
  };
  if (!apply) return result;

  const concurrency = Math.max(
    1,
    Math.min(25, Math.floor(opts.concurrency ?? BACKFILL_APPLY_CONCURRENCY)),
  );
  // Outcomes land in batch order even though updates run in parallel.
  const outcomes = await runWithConcurrency(batch, concurrency, async ({ row, occurredAt }) => {
    const outcome: { updated: boolean; enqueued: boolean; failure?: BackfillFailure } = {
      updated: false,
      enqueued: false,
    };
    if (row.kind === 'journal') {
      // Year-prefix inference lands on Jan 1 with year precision; an
      // explicit suffix date is precise even when it is Jan 1.
      const yearPrecision = !IMPORT_OCCURRED_SUFFIX.test((row.content ?? '').trim());
      const updateError = await deps.updateJournalDate(row.id, {
        date: occurredAt,
        timestamp: occurredAt,
        end_time: yearPrecision ? `${occurredAt.slice(0, 4)}-12-31T00:00:00.000Z` : null,
        // Column: DB vocabulary ('day'). Metadata below keeps the
        // app vocabulary ('date') readers map day->date from.
        time_precision: yearPrecision ? 'year' : 'day',
        time_confidence: 0.95,
        metadata: {
          ...(row.metadata ?? {}),
          occurredAt,
          temporal_source: 'user_stated',
          time_precision: yearPrecision ? 'year' : 'date',
          time_confidence: 0.95,
          occurrenceStatus: 'confirmed',
          unresolvedReason: null,
        },
      });
      if (updateError) {
        outcome.failure = {
          id: row.id,
          table: 'journal_entries',
          reason: classifyFailureReason(updateError),
          error: updateError,
        };
        return outcome;
      }
      outcome.updated = true;
      return outcome;
    }

    const updateError = await deps.updateMetadata(row.id, {
      ...(row.metadata ?? {}),
      occurredAt,
    });
    if (updateError) {
      outcome.failure = {
        id: row.id,
        table: 'chat_messages',
        reason: classifyFailureReason(updateError),
        error: updateError,
      };
      return outcome;
    }
    outcome.updated = true;
    try {
      await deps.enqueueForce(row);
      outcome.enqueued = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'enqueue failed';
      outcome.failure = {
        id: row.id,
        table: 'chat_messages',
        reason: 'enqueue_failed',
        error: message,
      };
    }
    return outcome;
  });

  for (const outcome of outcomes) {
    if (outcome.updated) result.updated += 1;
    if (outcome.enqueued) result.enqueued += 1;
    if (outcome.failure) result.failures.push(outcome.failure);
  }
  result.failureSummary = summarizeFailures(result.failures);
  return result;
}
