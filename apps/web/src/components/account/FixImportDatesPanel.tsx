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
};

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
    { method: 'POST', body: JSON.stringify(apply ? { apply: true } : {}) },
  );
  if (!data || !Array.isArray(data.candidates)) {
    throw new Error('Fix import dates returned no result. Nothing was changed.');
  }
  return data;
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
    try {
      const done = await runFix(true);
      setResult(done);
      setPhase('done');
    } catch (e: any) {
      setError(e?.message || 'Fixing import dates failed. Nothing was deleted; try again.');
      setPhase('error');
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

      {phase === 'done' && (
        <div className="flex items-start gap-2 text-sm text-white/70">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
          {result ? (
            <p>
              Dates fixed: {result.updated} entr{result.updated === 1 ? 'y' : 'ies'} re-dated
              {result.failures.length > 0
                ? `, ${result.failures.length} could not be updated${
                    failureSummaryText(result) ? ` (${failureSummaryText(result)})` : ''
                  } — run check again to retry.`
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
