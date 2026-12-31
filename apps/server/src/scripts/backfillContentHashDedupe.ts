/**
 * Backfill: collapse duplicate journal rows by content hash + occurred
 * bucket (2026-12-28 AnySignal audit: 39 references, 14 duplicate rows,
 * because direct ingest had no idempotency).
 *
 * For each duplicate group the earliest-filed row is the keeper: it
 * absorbs the provenance union (source message/unit/utterance/session
 * ids, sources, tags) and gets stamped with metadata.content_hash +
 * occurred_bucket. Losers are soft-archived via metadata
 * {archived, merged_into, archived_reason: 'duplicate_content_hash'} —
 * NEVER hard-deleted, fully reversible by clearing those keys.
 * character_memories links on losers are repointed to the keeper (or
 * soft-archived when the keeper already links that character), so entity
 * references count the fact once.
 *
 * Idempotent: archived rows are excluded from grouping, so a second run
 * plans zero patches. Dry-run by default; prints counts and group
 * keeper/loser ids only (no lore content in logs).
 *
 * Run with:
 *   cd apps/server && npx tsx src/scripts/backfillContentHashDedupe.ts [--apply] [userId]
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import {
  planContentHashBackfill,
  type BackfillJournalRow,
  type BackfillLinkRow,
} from '../services/ingestion/contentHashDedupe';
import { supabaseAdmin } from '../services/supabaseClient';

const PAGE = 1000;

async function loadJournalRows(userId: string | undefined): Promise<BackfillJournalRow[]> {
  const rows: BackfillJournalRow[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabaseAdmin
      .from('journal_entries')
      .select('id, user_id, content, date, time_precision, tags, source, created_at, metadata')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...((data ?? []) as BackfillJournalRow[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function loadLinks(entryIds: string[]): Promise<BackfillLinkRow[]> {
  const links: BackfillLinkRow[] = [];
  for (let i = 0; i < entryIds.length; i += 200) {
    const chunk = entryIds.slice(i, i + 200);
    const { data, error } = await supabaseAdmin
      .from('character_memories')
      .select('id, user_id, character_id, journal_entry_id, metadata')
      .in('journal_entry_id', chunk);
    if (error) throw error;
    links.push(...((data ?? []) as BackfillLinkRow[]));
  }
  return links;
}

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));

  const rows = await loadJournalRows(userId);
  // Links only matter for rows in a duplicate group; plan once without
  // links to find keeper/loser ids, then re-plan with their links.
  const preliminary = planContentHashBackfill(rows);
  const involvedIds = preliminary.groups.flatMap((g) => [g.keeperId, ...g.loserIds]);
  const links = involvedIds.length ? await loadLinks(involvedIds) : [];
  const plan = planContentHashBackfill(rows, links);

  console.log(
    `Scanned ${plan.stats.scanned} journal rows (${plan.stats.eligible} dedupe-eligible, ` +
      `${plan.stats.alreadyArchived} already archived)${userId ? ` for user ${userId}` : ''}.`,
  );
  console.log(
    `${plan.stats.duplicateGroups} duplicate groups, ${plan.stats.rowsToArchive} rows to ` +
      `soft-archive, ${plan.stats.linksToRepoint} character links to repoint, ` +
      `${plan.stats.linksToArchive} redundant links to soft-archive. Nothing is deleted.`,
  );
  for (const group of plan.groups.slice(0, 50)) {
    console.log(
      `  ${group.bucket} hash=${group.hash.slice(0, 12)} keeper=${group.keeperId} ` +
        `losers=${group.loserIds.join(',')}`,
    );
  }
  if (plan.groups.length > 50) {
    console.log(`  … and ${plan.groups.length - 50} more groups`);
  }

  if (!apply) {
    console.log('Dry run — pass --apply to merge provenance and soft-archive duplicates.');
    return;
  }

  let applied = 0;
  let failed = 0;
  for (const { id, userId: owner, patch } of plan.journalPatches) {
    const { error } = await supabaseAdmin
      .from('journal_entries')
      .update(patch)
      .eq('id', id)
      .eq('user_id', owner);
    if (error) {
      failed += 1;
      console.error(`  journal ${id} failed: ${error.message}`);
    } else {
      applied += 1;
    }
  }
  for (const { id, userId: owner, patch } of plan.linkPatches) {
    const { error } = await supabaseAdmin
      .from('character_memories')
      .update(patch)
      .eq('id', id)
      .eq('user_id', owner);
    if (error) {
      failed += 1;
      console.error(`  character_memories ${id} failed: ${error.message}`);
    } else {
      applied += 1;
    }
  }
  console.log(`Applied ${applied} patches, ${failed} failed. Re-run to verify idempotency (expect 0 groups).`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error('Backfill failed:', e);
  process.exit(1);
});
