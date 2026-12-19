/**
 * Backfill: embed journal_entries rows that have no embedding.
 *
 * Rows without an embedding are invisible to match_journal_entries
 * (semantic search filters `embedding IS NOT NULL`). Consolidation
 * generated embeddings fire-and-forget with an unchecked update, so
 * failures left entries keyword-only with no trace (found via MCP
 * search_memories returning 0 for a freshly ingested story,
 * 2026-12-19).
 *
 * Two entry points share this runner:
 * - CLI: src/scripts/backfillJournalEmbeddings.ts (dry-run by default)
 * - Boot hook: bootstrap.ts runs it with apply=true when
 *   RUN_EMBEDDING_BACKFILL=1, so production can be repaired from the
 *   Railway dashboard by toggling one variable — no shell needed.
 */
import { embeddingService } from './embeddingService';
import { supabaseAdmin } from './supabaseClient';

export interface JournalEmbeddingBackfillOptions {
  apply: boolean;
  limit?: number;
  userId?: string;
}

export interface JournalEmbeddingBackfillResult {
  found: number;
  embedded: number;
  failed: number;
}

export async function runJournalEmbeddingBackfill(
  options: JournalEmbeddingBackfillOptions,
): Promise<JournalEmbeddingBackfillResult> {
  const limit = options.limit ?? 500;

  let query = supabaseAdmin
    .from('journal_entries')
    .select('id, user_id, content, created_at')
    .is('embedding', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (options.userId) query = query.eq('user_id', options.userId);

  const { data: rows, error } = await query;
  if (error) throw error;
  if (!rows?.length) {
    console.log('[embedding-backfill] No journal entries missing embeddings.');
    return { found: 0, embedded: 0, failed: 0 };
  }

  console.log(
    `[embedding-backfill] ${rows.length} journal entries missing embeddings (limit ${limit}).`,
  );
  for (const row of rows) {
    console.log(`  ${row.created_at} ${row.id} chars=${row.content?.length ?? 0}`);
  }

  if (!options.apply) {
    console.log('[embedding-backfill] Dry run — pass --apply to embed these rows.');
    return { found: rows.length, embedded: 0, failed: 0 };
  }

  let embedded = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      const embedding = await embeddingService.embedText(row.content);
      const { error: updateError } = await supabaseAdmin
        .from('journal_entries')
        .update({ embedding })
        .eq('id', row.id)
        .eq('user_id', row.user_id);
      if (updateError) throw updateError;
      embedded++;
    } catch (err) {
      failed++;
      console.error(
        `[embedding-backfill]   failed ${row.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  console.log(
    `[embedding-backfill] Embedded ${embedded}, failed ${failed}. Re-run to continue past the limit.`,
  );
  return { found: rows.length, embedded, failed };
}
