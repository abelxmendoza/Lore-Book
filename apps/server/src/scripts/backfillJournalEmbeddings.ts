/**
 * Backfill: embed journal_entries rows that have no embedding.
 *
 * Rows without an embedding are invisible to match_journal_entries
 * (semantic search filters `embedding IS NOT NULL`). Consolidation
 * generated embeddings fire-and-forget with an unchecked update, so
 * failures left entries keyword-only with no trace (found via MCP
 * search_memories returning 0 for a freshly ingested story,
 * 2026-12-19). This script finds and re-embeds those rows.
 *
 * Dry-run by default. Pass --apply to embed and update.
 * Run with: cd apps/server && npx tsx src/scripts/backfillJournalEmbeddings.ts [--apply] [--limit=N] [userId]
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import { embeddingService } from '../services/embeddingService';
import { supabaseAdmin } from '../services/supabaseClient';

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Math.max(1, parseInt(limitArg.slice('--limit='.length), 10) || 500) : 500;

  let query = supabaseAdmin
    .from('journal_entries')
    .select('id, user_id, content, created_at')
    .is('embedding', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (userId) query = query.eq('user_id', userId);

  const { data: rows, error } = await query;
  if (error) throw error;
  if (!rows?.length) {
    console.log('No journal entries missing embeddings.');
    return;
  }

  console.log(`${rows.length} journal entries missing embeddings (limit ${limit}).`);
  for (const row of rows) {
    console.log(`  ${row.created_at} ${row.id} chars=${row.content?.length ?? 0}`);
  }

  if (!apply) {
    console.log('Dry run — pass --apply to embed these rows.');
    return;
  }

  let ok = 0;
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
      ok++;
    } catch (err) {
      failed++;
      console.error(`  failed ${row.id}:`, err instanceof Error ? err.message : err);
    }
  }
  console.log(`Embedded ${ok}, failed ${failed}. Re-run to continue past the limit.`);
}

main().catch((e) => {
  console.error('Backfill failed:', e);
  process.exit(1);
});
