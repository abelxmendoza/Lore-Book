// Load .env before Supabase URL resolution — resolveSupabaseUrlAtBoot reads process.env
// and must not run with an empty SUPABASE_URL (dotenv lives in config.ts side effects).
import { config } from './config';
import { initErrorTracking } from './lib/monitoring';
import { resolveSupabaseUrlAtBoot } from './lib/supabaseUrlResolution';

// Initialize before anything else so module-load-time failures in later
// imports (including index.ts's own route/service wiring) are still caught.
initErrorTracking();

void resolveSupabaseUrlAtBoot()
  .then(async (activeUrl) => {
    // config was read before the fallback was chosen. Auth, avatars and other modules build
    // clients from it, so without this they keep calling an unreachable custom domain.
    if (activeUrl) config.supabaseUrl = activeUrl;
    await import('./index');

    // One-shot maintenance hook: production has no shell, so the journal
    // embedding backfill is triggered by setting RUN_EMBEDDING_BACKFILL=1
    // on the Railway service, watching the deploy logs for
    // "[embedding-backfill] Embedded N, failed M", then unsetting it.
    // Fire-and-forget: a backfill failure must never take the server down.
    if (process.env.RUN_EMBEDDING_BACKFILL === '1') {
      console.log('[embedding-backfill] RUN_EMBEDDING_BACKFILL=1 — starting backfill');
      void import('./services/journalEmbeddingBackfill')
        .then(({ runJournalEmbeddingBackfill }) =>
          runJournalEmbeddingBackfill({ apply: true }),
        )
        .then((result) => {
          console.log(
            `[embedding-backfill] Done. found=${result.found} embedded=${result.embedded} failed=${result.failed}. Unset RUN_EMBEDDING_BACKFILL to stop re-running on boot.`,
          );
        })
        .catch((error) => {
          console.error('[embedding-backfill] Backfill failed:', error);
        });
    }
  })
  .catch((error) => {
    console.error('Failed to resolve Supabase URL at boot:', error);
    process.exit(1);
  });
