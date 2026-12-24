import { useState } from 'react';
import { CheckCircle2, Copy, Loader2 } from 'lucide-react';
import { fetchJson } from '../../lib/api';

export type RepairSummary = {
  dryRun: boolean;
  journalScanned: number;
  resolvedScanned: number;
  timelineEventsScanned?: number;
  timelineEventsArchived?: number;
  timelineDuplicateGroups?: number;
  journalDuplicateGroups: number;
  journalArchived: number;
  resolvedDuplicateGroups: number;
  resolvedArchived: number;
  precisionRepaired: number;
  plannedRepaired: number;
  chronologyIndexSynced: number;
  journalBackfillError: string | null;
};

type Phase = 'idle' | 'checking' | 'confirm' | 'repairing' | 'done' | 'error';

async function runRepair(dryRun: boolean): Promise<RepairSummary> {
  const data = await fetchJson<{ success: boolean; summary: RepairSummary }>(
    '/api/chronology/repair-dedupe',
    {
      method: 'POST',
      body: JSON.stringify(dryRun ? { dry_run: true } : {}),
    },
  );
  if (!data?.summary) throw new Error('Repair returned no summary.');
  return data.summary;
}

function Counts({ summary, verb }: { summary: RepairSummary; verb: string }) {
  const groups = summary.journalDuplicateGroups + summary.resolvedDuplicateGroups + (summary.timelineDuplicateGroups ?? 0);
  const archived = summary.journalArchived + summary.resolvedArchived + (summary.timelineEventsArchived ?? 0);
  return (
    <ul className="text-sm text-white/60 space-y-1 tabular-nums">
      <li>{groups} duplicate group{groups === 1 ? '' : 's'} {verb} ({archived} duplicate cop{archived === 1 ? 'y' : 'ies'} to archive)</li>
      <li>{summary.precisionRepaired} date{summary.precisionRepaired === 1 ? '' : 's'} {verb === 'found' ? 'needing' : 'given'} clearer precision</li>
      <li>{summary.plannedRepaired} planned item{summary.plannedRepaired === 1 ? '' : 's'} {verb === 'found' ? 'needing' : 'given'} repair</li>
      <li className="text-white/35">Scanned {summary.journalScanned} journal entries, {summary.resolvedScanned} resolved events and {summary.timelineEventsScanned ?? 0} timeline events.</li>
    </ul>
  );
}

/**
 * In-app trigger for POST /api/chronology/repair-dedupe (#623).
 * Always dry-runs first and shows what was found; the real repair only
 * runs after an explicit confirm. Duplicates are soft-archived server-side
 * (merged into the keeper), never hard-deleted.
 */
export function RepairDuplicatesPanel() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [preview, setPreview] = useState<RepairSummary | null>(null);
  const [result, setResult] = useState<RepairSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    setPhase('checking');
    setError(null);
    setResult(null);
    try {
      const summary = await runRepair(true);
      setPreview(summary);
      // Round 6: timeline-event twins alone must reach confirm — omitting
      // timelineEventsArchived made dry-run report "no duplicates" and the
      // repair never ran.
      const actionable =
        summary.journalArchived + summary.resolvedArchived +
        (summary.timelineEventsArchived ?? 0) +
        summary.precisionRepaired + summary.plannedRepaired;
      setPhase(actionable > 0 ? 'confirm' : 'done');
    } catch (e: any) {
      setError(e?.message || 'Could not check for duplicates. Nothing was changed.');
      setPhase('error');
    }
  };

  const repair = async () => {
    setPhase('repairing');
    setError(null);
    try {
      const summary = await runRepair(false);
      setResult(summary);
      setPhase('done');
    } catch (e: any) {
      setError(e?.message || 'Repair failed. Your memories were not deleted; try again.');
      setPhase('error');
    }
  };

  const busy = phase === 'checking' || phase === 'repairing';

  return (
    <div className="space-y-4">
      <p className="text-sm text-white/45 leading-relaxed">
        Finds duplicate memories and timeline events, merges each set into one keeper,
        and archives the extra copies — nothing is permanently deleted. Checking first
        changes nothing; you confirm before any repair runs.
      </p>

      {phase === 'confirm' && preview && (
        <div className="rounded-lg border border-white/15 bg-white/[0.03] p-4 space-y-3">
          <p className="text-sm text-white/80 font-medium">Here is what a repair would do:</p>
          <Counts summary={preview} verb="found" />
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={repair}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary/20 border border-primary/40 text-white text-sm font-medium hover:bg-primary/30 transition"
            >
              <Copy className="h-4 w-4" />
              Repair duplicate memories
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

      {phase === 'done' && (result ?? preview) && (
        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-4 space-y-2" role="status">
          <p className="flex items-center gap-2 text-sm text-emerald-300 font-medium">
            <CheckCircle2 className="h-4 w-4" />
            {result ? 'Repair complete.' : 'No duplicates found — nothing to repair.'}
          </p>
          <Counts summary={(result ?? preview)!} verb={result ? 'repaired' : 'found'} />
          {(result ?? preview)!.journalBackfillError && (
            <p className="text-xs text-amber-300/80">
              Note: journal backfill reported: {(result ?? preview)!.journalBackfillError}
            </p>
          )}
        </div>
      )}

      {phase === 'error' && error && (
        <p className="text-sm text-red-300" role="alert">{error}</p>
      )}

      {phase !== 'confirm' && (
        <button
          type="button"
          onClick={check}
          disabled={busy}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/15 text-white/70 text-sm hover:text-white hover:border-white/30 transition disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
          {phase === 'checking'
            ? 'Checking for duplicates…'
            : phase === 'repairing'
              ? 'Repairing…'
              : phase === 'done' || phase === 'error'
                ? 'Check again'
                : 'Check for duplicate memories'}
        </button>
      )}
    </div>
  );
}
