import { useState } from 'react';
import { CalendarClock, CheckCircle2, Loader2 } from 'lucide-react';
import { fetchJson } from '../../lib/api';

export type FixImportDatesResult = {
  dryRun: boolean;
  scanned: number;
  candidates: Array<{ id: string; occurredAt: string; kind?: 'chat' | 'journal' }>;
  updated: number;
  enqueued: number;
  failures: Array<{ id: string; table?: string; reason?: string; error: string }>;
  /** Failure counts by table + sanitized reason (no content). */
  failureSummary?: Array<{ table: string; reason: string; count: number }>;
  /** Candidates not attempted this request (batch cap); loop until 0. */
  remaining?: number;
};

/**
 * Candidates per apply request. One request repairing ~200 rows
 * sequentially blew the 30s client timeout (live Dec 26: timed out
 * twice, partially applied); capped batches + auto-continue keep
 * every request well inside it.
 */
export const FIX_IMPORT_DATES_BATCH_LIMIT = 50;
/** Safety stop for the auto-continue loop (50 × 200 = 10,000 rows). */
const MAX_FIX_BATCHES = 200;

function failureSummaryText(result: FixImportDatesResult): string | null {
  if (!result.failureSummary || result.failureSummary.length === 0) return null;
  return result.failureSummary
    .map((f) => `${f.table}: ${f.reason} ×${f.count}`)
    .join('; ');
}

type Phase = 'idle' | 'checking' | 'confirm' | 'fixing' | 'done' | 'error';

async function runFix(apply: boolean): Promise<FixImportDatesResult> {
  const data = await fetchJson<{ success: boolean } & FixImportDatesResult>(
    '/api/import/backfill-occurred-at',
    {
      method: 'POST',
      body: JSON.stringify(
        apply ? { apply: true, limit: FIX_IMPORT_DATES_BATCH_LIMIT } : {},
      ),
    },
    // The scan alone is heavy on a large import; batches keep apply
    // fast, this is headroom, not the fix.
    { timeoutMs: 60_000 },
  );
  if (!data || !Array.isArray(data.candidates)) {
    throw new Error('Fix import dates returned no result. Nothing was changed.');
  }
  return data;
}

function mergeBatch(
  total: FixImportDatesResult | null,
  batch: FixImportDatesResult,
): FixImportDatesResult {
  if (!total) return batch;
  // A row that fails stays a candidate and may be retried by a later
  // batch; count it once (latest outcome wins).
  const failuresById = new Map(total.failures.map((f) => [f.id, f]));
  for (const failure of batch.failures) failuresById.set(failure.id, failure);
  const failures = [...failuresById.values()];
  const summary = new Map<string, { table: string; reason: string; count: number }>();
  for (const failure of failures) {
    const table = failure.table ?? 'unknown';
    const reason = failure.reason ?? 'update_failed';
    const key = `${table}:${reason}`;
    const existing = summary.get(key);
    if (existing) existing.count += 1;
    else summary.set(key, { table, reason, count: 1 });
  }
  return {
    ...batch,
    candidates: total.candidates,
    updated: total.updated + batch.updated,
    enqueued: total.enqueued + batch.enqueued,
    failures,
    failureSummary: [...summary.values()].sort((a, b) => b.count - a.count),
  };
}

function yearRange(result: FixImportDatesResult): string | null {
  const years = result.candidates
    .map((c) => Number(c.occurredAt.slice(0, 4)))
    .filter((y) => Number.isFinite(y));
  if (years.length === 0) return null;
  const min = Math.min(...years);
  const max = Math.max(...years);
  return min === max ? `${min}` : `${min}–${max}`;
}

/**
 * One-click "Fix import dates" (Account → Memory & data).
 * Older imports recorded the day you imported them instead of the day they
 * happened, so they sit in the wrong spot on your timeline. This checks
 * first (dry-run, changes nothing), shows how many entries would move and
 * to which years, and only re-dates after an explicit confirm. Caller-scoped
 * server-side: it can only ever touch your own lore.
 */
export function FixImportDatesPanel() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [preview, setPreview] = useState<FixImportDatesResult | null>(null);
  const [result, setResult] = useState<FixImportDatesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ updated: number; total: number } | null>(null);

  const check = async () => {
    setPhase('checking');
    setError(null);
    setResult(null);
    try {
      const found = await runFix(false);
      setPreview(found);
      setPhase(found.candidates.length > 0 ? 'confirm' : 'done');
    } catch (e: any) {
      setError(e?.message || 'Could not check import dates. Nothing was changed.');
      setPhase('error');
    }
  };

  const fix = async () => {
    setPhase('fixing');
    setError(null);
    const total = preview?.candidates.length ?? 0;
    setProgress({ updated: 0, total });
    let aggregate: FixImportDatesResult | null = null;
    try {
      // Auto-continue capped batches until the server reports nothing
      // left. Stop early if a batch updates nothing while rows remain:
      // the same failing rows head the next batch, so looping would
      // retry them forever instead of reaching the rest.
      for (let batchIndex = 0; batchIndex < MAX_FIX_BATCHES; batchIndex += 1) {
        const batch = await runFix(true);
        aggregate = mergeBatch(aggregate, batch);
        setProgress({ updated: aggregate.updated, total: Math.max(total, aggregate.updated) });
        const remaining = batch.remaining ?? 0;
        if (remaining <= 0 || batch.updated === 0) break;
      }
      setResult(aggregate);
      setPhase('done');
    } catch (e: any) {
      const base = e?.message || 'Fixing import dates failed. Nothing was deleted; try again.';
      setError(
        aggregate && aggregate.updated > 0
          ? `${base} ${aggregate.updated} entr${aggregate.updated === 1 ? 'y was' : 'ies were'} re-dated before it stopped — run check again to continue.`
          : base,
      );
      setPhase('error');
    } finally {
      setProgress(null);
    }
  };

  const busy = phase === 'checking' || phase === 'fixing';
  const previewYears = preview ? yearRange(preview) : null;

  return (
    <div className="space-y-4">
      <p className="text-sm text-white/45 leading-relaxed">
        Older imports were dated the day you imported them, not the day they
        happened — so they can sit in the wrong year on your timeline and
        swimlanes. Checking first changes nothing; you confirm before any
        dates move. This only ever touches your own lore.
      </p>

      {phase === 'confirm' && preview && (
        <div className="rounded-lg border border-white/15 bg-white/[0.03] p-4 space-y-3">
          <p className="text-sm text-white/80 font-medium">
            {preview.candidates.length} imported entr
            {preview.candidates.length === 1 ? 'y' : 'ies'} would move to{' '}
            {previewYears ?? 'their original dates'}.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={fix}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary/20 border border-primary/40 text-white text-sm font-medium hover:bg-primary/30 transition"
            >
              <CalendarClock className="h-4 w-4" />
              Fix import dates
            </button>
            <button
              type="button"
              onClick={() => { setPhase('idle'); setPreview(null); }}
              className="px-4 py-2 rounded-lg border border-white/15 text-white/50 text-sm hover:text-white transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {phase === 'fixing' && progress && (
        <p className="flex items-center gap-2 text-sm text-white/70" role="status">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          Fixing import dates in batches — {progress.updated}
          {progress.total > 0 ? ` of ${progress.total}` : ''} re-dated so far. Keep this
          page open.
        </p>
      )}

      {phase === 'done' && (
        <div className="flex items-start gap-2 text-sm text-white/70">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
          {result ? (
            <p>
              Dates fixed: {result.updated} entr{result.updated === 1 ? 'y' : 'ies'} re-dated
              {result.failures.length > 0
                ? `, ${result.failures.length} could not be updated${
                    failureSummaryText(result) ? ` (${failureSummaryText(result)})` : ''
                  }`
                : ''}
              {(result.remaining ?? 0) > 0
                ? `, ${result.remaining} still to fix — run check again to continue.`
                : result.failures.length > 0
                  ? ' — run check again to retry.'
                  : '.'}{' '}
              Give your timeline a few minutes to re-weave them into the right years.
            </p>
          ) : (
            <p>No mis-dated imports found — your imported lore already sits on its original dates.</p>
          )}
        </div>
      )}

      {phase === 'error' && error && (
        <p role="alert" className="text-sm text-red-300">{error}</p>
      )}

      {phase !== 'confirm' && (
        <button
          type="button"
          onClick={check}
          disabled={busy}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/15 text-white/70 text-sm hover:text-white hover:border-white/30 transition disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
          {phase === 'error' ? 'Check again' : 'Check import dates'}
        </button>
      )}
    </div>
  );
}
