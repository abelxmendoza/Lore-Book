/**
 * Backfill: embed journal_entries rows that have no embedding.
 *
 * Thin CLI wrapper around services/journalEmbeddingBackfill.
 * Dry-run by default. Pass --apply to embed and update.
 * Run with: cd apps/server && npx tsx src/scripts/backfillJournalEmbeddings.ts [--apply] [--limit=N] [userId]
 *
 * In production (no shell), set RUN_EMBEDDING_BACKFILL=1 on the Railway
 * service instead — bootstrap.ts runs the same backfill at boot.
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import { runJournalEmbeddingBackfill } from '../services/journalEmbeddingBackfill';

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));
  const limitArg = process.argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Math.max(1, parseInt(limitArg.slice('--limit='.length), 10) || 500) : 500;

  await runJournalEmbeddingBackfill({ apply, limit, userId });
}

main().catch((e) => {
  console.error('Backfill failed:', e);
  process.exit(1);
});
