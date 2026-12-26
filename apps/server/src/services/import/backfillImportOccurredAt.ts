/**
 * Backfill: re-date imported lore whose occurrence date only exists in
 * the entry text — either the "(This happened on YYYY-MM-DD.)" suffix or
 * a year-prefixed import story ("In 2009, my email history shows …",
 * "In 2022, my ChatGPT conversations show …") ingested without an
 * occurredAt. Those entries bucketed at import day on timeline/swimlanes
 * and the suffix-only check reported "no mis-dated imports" while they
 * sat in the import year. Sets metadata.occurredAt and force re-enqueues
 * through ingestion, which now honors it.
 *
 * Shared by the CLI script (scripts/backfillImportOccurredAt.ts, any user)
 * and the admin endpoint (POST /api/admin/import/backfill-occurred-at,
 * caller-scoped only). Dry-run unless apply=true.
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
      // Candidate shapes (see importOccurredAtInference): the explicit
      // suffix, known year-prefixed import stories, and any year-prefixed
      // entry carrying email/ChatGPT/social import provenance. Each query
      // is caller-scoped when userId is set; results dedupe by id and the
      // pure inference re-checks every row before it becomes a candidate.
      const contentPatterns = [
        '%(This happened on %',
        'In %, my email history shows%',
        'In %, my ChatGPT%',
        'In %, my % posts show%',
      ];
      const byId = new Map<string, BackfillRow>();
      const collect = async (build: (query: any) => any) => {
        let query = supabaseAdmin
          .from('chat_messages')
          .select('id, user_id, session_id, content, metadata, created_at')
          .eq('role', 'user')
          .limit(1000);
        if (userId) query = query.eq('user_id', userId);
        const { data, error } = await build(query);
        if (error) throw error;
        for (const row of (data ?? []) as BackfillRow[]) byId.set(row.id, row);
      };
      for (const pattern of contentPatterns) {
        await collect((query) => query.like('content', pattern));
      }
      await collect((query) =>
        query
          .like('content', 'In ____,%')
          .filter('metadata->>source', 'like', 'import%'),
      );
      return [...byId.values()];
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
    if (row.metadata?.occurredAt) return [];
    const occurredAt = inferImportOccurredAt(row.content, row.metadata);
    if (!occurredAt) return [];
    // Never move an entry forward past the day it was actually recorded.
    if (row.created_at && occurredAt > row.created_at) return [];
    return [{ row, occurredAt }];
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
