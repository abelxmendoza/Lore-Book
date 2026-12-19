/**
 * Backfill: re-ingest standalone stories that filed nothing searchable.
 *
 * Root cause (2026-12-19): entry_ir.canon shipped in code before its
 * migration, so IRCompiler.saveIR failed on every compile, consolidation
 * never ran, and ingest_story / onboarding narratives produced no
 * journal_entry while their ingestion jobs reported completed.
 *
 * This script finds chat_messages written by ingestStandaloneText
 * (metadata.source = 'standalone' or 'dev_session:*') with no journal
 * entry referencing them, and force re-enqueues them through the normal
 * ingestion pipeline. Run AFTER migration 20261219010000 is applied
 * (the saveIR fallback also makes it safe before).
 *
 * Dry-run by default. Pass --apply to enqueue.
 * Run with: cd apps/server && npx tsx src/scripts/backfillStandaloneIngest.ts [--apply] [userId]
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import { supabaseAdmin } from '../services/supabaseClient';
import { ingestionQueue } from '../services/ingestion/ingestionQueue';

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));

  let query = supabaseAdmin
    .from('chat_messages')
    .select('id, user_id, session_id, created_at, metadata')
    .eq('role', 'user')
    .or('metadata->>source.eq.standalone,metadata->>source.like.dev_session:%')
    .order('created_at', { ascending: true })
    .limit(500);
  if (userId) query = query.eq('user_id', userId);

  const { data: messages, error } = await query;
  if (error) throw error;
  if (!messages?.length) {
    console.log('No standalone ingest messages found.');
    return;
  }

  // A message counts as filed if any journal entry references it as its
  // source (consolidation writes source_ir_id; semantic conversion and
  // direct writes record source_message_id).
  const { data: filed } = await supabaseAdmin
    .from('journal_entries')
    .select('metadata')
    .in(
      'metadata->>source_message_id',
      messages.map((m) => m.id),
    );
  const filedIds = new Set(
    (filed ?? [])
      .map((r) => (r.metadata as Record<string, unknown> | null)?.source_message_id)
      .filter(Boolean),
  );

  const missing = messages.filter((m) => !filedIds.has(m.id));
  console.log(
    `${messages.length} standalone messages, ${missing.length} with no journal entry referencing them.`,
  );
  for (const m of missing) {
    console.log(`  ${m.created_at} ${m.id} source=${(m.metadata as any)?.source}`);
  }

  if (!apply) {
    console.log('Dry run — pass --apply to force re-enqueue these through ingestion.');
    return;
  }

  for (const m of missing) {
    const result = await ingestionQueue.enqueueDurable(
      {
        userId: m.user_id,
        chatMessageId: m.id,
        sessionId: m.session_id ?? '',
        conversationHistory: [],
        force: true,
      },
      'LOW',
    );
    console.log(`  enqueued ${m.id}: ${result.status} job=${result.jobId}`);
  }
  // Give in-memory workers a chance to drain before exit; durable jobs
  // are also picked up by the server's recovery sweep if this exits early.
  await new Promise((r) => setTimeout(r, 60_000));
}

main().catch((e) => {
  console.error('Backfill failed:', e);
  process.exit(1);
});
