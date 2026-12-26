/**
 * Backfill: re-date imported lore whose occurrence date only exists as
 * "(This happened on YYYY-MM-DD.)" text (pre-fix imports bucketed at
 * import day on timeline/swimlanes). Sets metadata.occurredAt and force
 * re-enqueues through ingestion, which now honors it.
 * Dry-run by default. Pass --apply to write + enqueue.
 * Run: cd apps/server && npx tsx src/scripts/backfillImportOccurredAt.ts [--apply] [userId]
 */
import '../config';
import { resolveSupabaseUrlAtBoot } from '../lib/supabaseUrlResolution';
import { supabaseAdmin } from '../services/supabaseClient';
import { ingestionQueue } from '../services/ingestion/ingestionQueue';

const SUFFIX = /\(This happened on (\d{4}-\d{2}-\d{2})\.\)\s*$/;

async function main() {
  await resolveSupabaseUrlAtBoot();
  const apply = process.argv.includes('--apply');
  const userId = process.argv.find((a) => /^[0-9a-f-]{36}$/i.test(a));
  let query = supabaseAdmin
    .from('chat_messages')
    .select('id, user_id, session_id, content, metadata')
    .eq('role', 'user')
    .like('content', '%(This happened on %')
    .limit(1000);
  if (userId) query = query.eq('user_id', userId);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []).filter((r) => {
    const m = SUFFIX.exec(r.content ?? '');
    return m && !(r.metadata as Record<string, unknown> | null)?.occurredAt;
  });
  console.log(`${rows.length} suffix-dated import messages without metadata.occurredAt`);
  for (const r of rows) console.log(`  ${SUFFIX.exec(r.content)?.[1]} ${r.id}`);
  if (!apply) { console.log('Dry run — pass --apply to set metadata + re-enqueue.'); return; }
  for (const r of rows) {
    const occurredAt = `${SUFFIX.exec(r.content)?.[1]}T00:00:00.000Z`;
    const { error: upErr } = await supabaseAdmin.from('chat_messages')
      .update({ metadata: { ...((r.metadata as object) ?? {}), occurredAt } })
      .eq('id', r.id);
    if (upErr) { console.log(`  FAILED ${r.id}: ${upErr.message}`); continue; }
    const res = await ingestionQueue.enqueueDurable(
      { userId: r.user_id, chatMessageId: r.id, sessionId: r.session_id ?? '', conversationHistory: [], force: true },
      'LOW',
    );
    console.log(`  re-dated+enqueued ${r.id}: ${res.status}`);
  }
  await new Promise((r) => setTimeout(r, 60_000));
}
main().catch((e) => { console.error('Backfill failed:', e); process.exit(1); });
