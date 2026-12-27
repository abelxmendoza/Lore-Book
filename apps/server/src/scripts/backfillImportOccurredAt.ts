/**
 * Backfill: re-date imported lore whose occurrence date only exists as
 * "(This happened on YYYY-MM-DD.)" text. Logic lives in
 * services/import/backfillImportOccurredAt (also exposed caller-scoped at
 * POST /api/admin/import/backfill-occurred-at for environments without
 * direct Supabase credentials).
 * Dry-run by default. Pass --apply to write + enqueue.
 * Run: cd apps/server && npx tsx src/scripts/backfillImportOccurredAt.ts [--apply] [userId]
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import { runBackfillImportOccurredAt } from '../services/import/backfillImportOccurredAt';

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));
  const result = await runBackfillImportOccurredAt({ userId, apply });
  console.log(
    `${result.candidates.length} suffix-dated import messages without metadata.occurredAt`,
  );
  for (const c of result.candidates) console.log(`  ${c.occurredAt.slice(0, 10)} ${c.id}`);
  if (!apply) {
    console.log('Dry run — pass --apply to set metadata + re-enqueue.');
    return;
  }
  console.log(`updated=${result.updated} enqueued=${result.enqueued}`);
  for (const f of result.failures) console.log(`  FAILED ${f.id}: ${f.error}`);
  await new Promise((r) => setTimeout(r, 60_000));
}
main().catch((e) => { console.error('Backfill failed:', e); process.exit(1); });
