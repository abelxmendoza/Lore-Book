/**
 * Backfill: re-date imported lore whose occurrence date only exists as
 * "(This happened on YYYY-MM-DD.)" text (pre-fix imports bucketed at
 * import day on timeline/swimlanes). Sets metadata.occurredAt and force
 * re-enqueues through ingestion, which now honors it.
 *
 * Shared by the CLI script (scripts/backfillImportOccurredAt.ts, any user)
 * and the admin endpoint (POST /api/admin/import/backfill-occurred-at,
 * caller-scoped only). Dry-run unless apply=true.
 */
import { ingestionQueue } from '../ingestion/ingestionQueue';
import { supabaseAdmin } from '../supabaseClient';

export const IMPORT_OCCURRED_SUFFIX = /\(This happened on (\d{4}-\d{2}-\d{2})\.\)\s*$/;

export interface BackfillRow {
  id: string;
  user_id: string;
  session_id: string | null;
  content: string | null;
  metadata: Record<string, unknown> | null;
}

export interface BackfillDeps {
  fetchRows: (userId?: string) => Promise<BackfillRow[]>;
  updateMetadata: (id: string, metadata: Record<string, unknown>) => Promise<string | null>;
  enqueueForce: (row: BackfillRow) => Promise<string>;
}

export interface BackfillResult {
  dryRun: boolean;
  scanned: number;
  candidates: Array<{ id: string; occurredAt: string }>;
  updated: number;
  enqueued: number;
  failures: Array<{ id: string; error: string }>;
}

export function defaultBackfillDeps(): BackfillDeps {
  return {
    fetchRows: async (userId) => {
      let query = supabaseAdmin
        .from('chat_messages')
        .select('id, user_id, session_id, content, metadata')
        .eq('role', 'user')
        .like('content', '%(This happened on %')
        .limit(1000);
      if (userId) query = query.eq('user_id', userId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as BackfillRow[];
    },
    updateMetadata: async (id, metadata) => {
      const { error } = await supabaseAdmin
        .from('chat_messages')
        .update({ metadata })
        .eq('id', id);
      return error ? error.message : null;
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

export async function runBackfillImportOccurredAt(
  opts: { userId?: string; apply?: boolean },
  deps: BackfillDeps = defaultBackfillDeps(),
): Promise<BackfillResult> {
  const apply = opts.apply === true;
  const rows = await deps.fetchRows(opts.userId);
  const candidates = rows.flatMap((row) => {
    const match = IMPORT_OCCURRED_SUFFIX.exec(row.content ?? '');
    if (!match || row.metadata?.occurredAt) return [];
    return [{ row, occurredAt: `${match[1]}T00:00:00.000Z` }];
  });

  const result: BackfillResult = {
    dryRun: !apply,
    scanned: rows.length,
    candidates: candidates.map(({ row, occurredAt }) => ({ id: row.id, occurredAt })),
    updated: 0,
    enqueued: 0,
    failures: [],
  };
  if (!apply) return result;

  for (const { row, occurredAt } of candidates) {
    const updateError = await deps.updateMetadata(row.id, {
      ...(row.metadata ?? {}),
      occurredAt,
    });
    if (updateError) {
      result.failures.push({ id: row.id, error: updateError });
      continue;
    }
    result.updated += 1;
    try {
      await deps.enqueueForce(row);
      result.enqueued += 1;
    } catch (error) {
      result.failures.push({
        id: row.id,
        error: error instanceof Error ? error.message : 'enqueue failed',
      });
    }
  }
  return result;
}
