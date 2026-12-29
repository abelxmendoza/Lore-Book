import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, Pencil, RefreshCw, Undo2, X } from 'lucide-react';

import { isDemoRuntimeActive } from '../../lib/demoRuntime';
import {
  actionSummary,
  canUndo,
  decideSweepBatchObvious,
  decideSweepProposal,
  fetchSweepHistory,
  hasRepairableHistory,
  mergeSweepHistory,
  removeSweepHistoryEntry,
  repairSweepReflections,
  sweepHistoryLabel,
  groupSweepProposals,
  summarizeSweep,
  undoSweepBatch,
  decisionForKey,
  fetchSweepProposals,
  isEditedValueValid,
  kindIconText,
  kindLabel,
  nextIndexAfterDecision,
  queueProgressLabel,
  sweepHeaderLabel,
  swipeDecision,
  undoSweepDecision,
  type LastSweepDecision,
  type SweepDecision,
  type SweepHistoryEntry,
  type SweepProposal,
} from '../../lib/characterSweep';

/**
 * Character confirm queue 👻 — Wisp proposes character-graph fixes one card
 * at a time ("Is Ink blocked?", "Is AnySignal your employer?") and the owner
 * approves, rejects, or edits each with a tap, a swipe, or the arrow keys.
 * Nothing auto-applies: every mutation is the owner's explicit decision, the
 * card only advances after the server confirms, and the last decision can
 * always be undone.
 */
export function CharacterConfirmQueue({ onDecided }: { onDecided?: () => void } = {}) {
  const demo = isDemoRuntimeActive();
  const [proposals, setProposals] = useState<SweepProposal[] | null>(null);
  const [index, setIndex] = useState(0);
  const [lastDecision, setLastDecision] = useState<LastSweepDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [dragX, setDragX] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [lastBatch, setLastBatch] = useState<{ batchId: string; count: number } | null>(null);
  const [history, setHistory] = useState<SweepHistoryEntry[]>([]);
  const dragStartX = useRef<number | null>(null);

  useEffect(() => {
    if (demo) return;
    let cancelled = false;
    setLoadError(false);
    fetchSweepProposals()
      .then((res) => {
        if (cancelled) return;
        setProposals(res.proposals ?? []);
        setIndex(0);
        setLastDecision(null);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    // History is undo support, not the queue itself — a failed
    // history read must not blank the confirm cards.
    fetchSweepHistory()
      .then((res) => {
        if (!cancelled && res?.history) {
          setHistory((current) => mergeSweepHistory(current, res.history));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demo, reloadKey]);

  const total = proposals?.length ?? 0;
  const summary = proposals ? summarizeSweep(proposals) : null;
  const groups = proposals ? groupSweepProposals(proposals) : [];
  const remainingProposals = proposals ? proposals.slice(index) : [];
  const remainingSummary = summarizeSweep(remainingProposals);

  const approveObvious = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const result = await decideSweepBatchObvious();
      setLastBatch({ batchId: result.batchId, count: result.applied.length });
      setLastDecision(null);
      setReloadKey((key) => key + 1);
      onDecided?.();
    } catch {
      setActionError('Bulk approve did not save — nothing was applied. Try again.');
    } finally {
      setBusy(false);
    }
  }, [busy, onDecided]);

  const undoBatch = useCallback(async () => {
    if (!lastBatch || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await undoSweepBatch(lastBatch.batchId);
      setHistory((entries) => entries.filter((e) => e.batchId !== lastBatch.batchId));
      setLastBatch(null);
      setReloadKey((key) => key + 1);
      onDecided?.();
    } catch {
      setActionError('Batch undo did not go through — the batch still stands.');
    } finally {
      setBusy(false);
    }
  }, [busy, lastBatch, onDecided]);
  const current: SweepProposal | null =
    proposals && index < proposals.length ? proposals[index] : null;
  const remaining = Math.max(total - index, 0);

  const decide = useCallback(
    async (decision: SweepDecision, editedValue?: string) => {
      if (!current || busy) return;
      setBusy(true);
      setActionError(null);
      try {
        await decideSweepProposal(current.id, decision, editedValue);
        setLastDecision({ proposal: current, decision, index, editedValue });
        setHistory((entries) =>
          mergeSweepHistory(entries, [
            {
              proposalId: current.id,
              entityId: current.entityId,
              entityName: current.entityName,
              table: 'characters',
              kind: current.kind,
              decision,
              decidedAt: new Date().toISOString(),
              ...(editedValue ? { editedValue } : {}),
            },
          ]),
        );
        setIndex(nextIndexAfterDecision(index, total));
        setEditing(false);
        setDragX(0);
        onDecided?.();
      } catch {
        setActionError('That decision did not save — the card is still here. Try again.');
        setDragX(0);
      } finally {
        setBusy(false);
      }
    },
    [busy, current, index, onDecided, total],
  );

  const undo = useCallback(async () => {
    if (!canUndo(lastDecision, busy) || !lastDecision) return;
    setBusy(true);
    setActionError(null);
    try {
      await undoSweepDecision(lastDecision.proposal.id);
      setHistory((entries) =>
        removeSweepHistoryEntry(entries, lastDecision.proposal.id),
      );
      setIndex(lastDecision.index);
      setLastDecision(null);
      setEditing(false);
      onDecided?.();
    } catch {
      setActionError('Undo did not go through — your last decision still stands.');
    } finally {
      setBusy(false);
    }
  }, [busy, lastDecision, onDecided]);

  const undoHistoryEntry = useCallback(
    async (entry: SweepHistoryEntry) => {
      if (busy) return;
      setBusy(true);
      setActionError(null);
      try {
        await undoSweepDecision(entry.proposalId);
        setHistory((entries) => removeSweepHistoryEntry(entries, entry.proposalId));
        setLastDecision((last) =>
          last?.proposal.id === entry.proposalId ? null : last,
        );
        setReloadKey((key) => key + 1);
        onDecided?.();
      } catch {
        setActionError('Undo did not go through — that decision still stands.');
      } finally {
        setBusy(false);
      }
    },
    [busy, onDecided],
  );

  const repairReflections = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      await repairSweepReflections();
      setReloadKey((key) => key + 1);
      onDecided?.();
    } catch {
      setActionError('List repair did not go through — your approvals still stand.');
    } finally {
      setBusy(false);
    }
  }, [busy, onDecided]);

  const startEditing = (proposal: SweepProposal) => {
    setEditValue(proposal.editable?.value ?? '');
    setEditing(true);
  };

  // Arrow keys decide, E opens the editor, U undoes. Never while typing.
  useEffect(() => {
    if (demo) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA';
      if (typing) {
        if (event.key === 'Escape') setEditing(false);
        return;
      }
      const decision = decisionForKey(event.key);
      if (decision && current && !editing) {
        event.preventDefault();
        void decide(decision);
      } else if ((event.key === 'e' || event.key === 'E') && current?.editable && !editing) {
        startEditing(current);
      } else if ((event.key === 'u' || event.key === 'U') && canUndo(lastDecision, busy)) {
        void undo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, current, decide, demo, editing, lastDecision, undo]);

  // Swipe: pointer drag on the card body (not on buttons/inputs). Right =
  // approve, left = reject; a short drag snaps back and decides nothing.
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (busy || editing || !current) return;
    if ((event.target as HTMLElement).closest('button, input, select, textarea, a')) return;
    dragStartX.current = event.clientX;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragStartX.current === null) return;
    setDragX(event.clientX - dragStartX.current);
  };
  const onPointerEnd = () => {
    if (dragStartX.current === null) return;
    dragStartX.current = null;
    const decision = swipeDecision(dragX);
    if (decision) {
      void decide(decision);
    } else {
      setDragX(0);
    }
  };

  const undoButton = canUndo(lastDecision, busy) && lastDecision && (
    <button
      type="button"
      onClick={() => void undo()}
      className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/70 hover:text-white"
    >
      <Undo2 className="h-3.5 w-3.5" />
      Undo {lastDecision.decision} · {lastDecision.proposal.entityName}
    </button>
  );

  const historySection = history.length > 0 && (
    <div className="mt-3 border-t border-border/30 pt-3" data-testid="sweep-decision-history">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-white/50">
        Decision history 👻 — undo any of these, not just the last
      </p>
      <ul className="mt-1.5 space-y-1">
        {history.slice(0, 20).map((entry) => (
          <li
            key={entry.proposalId}
            className="flex items-center justify-between gap-2 text-xs text-white/60"
          >
            <span className="min-w-0 truncate">{sweepHistoryLabel(entry)}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void undoHistoryEntry(entry)}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/70 hover:text-white disabled:opacity-40"
            >
              <Undo2 className="h-3.5 w-3.5" /> Undo
            </button>
          </li>
        ))}
      </ul>
      {history.length > 20 && (
        <p className="mt-1 text-[11px] text-white/40">
          Showing the newest 20 of {history.length} decisions.
        </p>
      )}
      {hasRepairableHistory(history) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void repairReflections()}
          className="mt-2 inline-flex min-h-9 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/70 hover:text-white disabled:opacity-40"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Make People / Groups / Places match my approvals
        </button>
      )}
    </div>
  );

  return (
    <section
      data-testid="character-confirm-queue"
      aria-label="Character confirm queue"
      className="rounded-lg border border-border/40 bg-black/20 p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-white/60">
          👻 {demo || proposals === null ? 'Wisp confirm queue' : sweepHeaderLabel(remaining)}
        </h4>
        {proposals !== null && total > 0 && (
          <span className="text-xs text-white/50" aria-live="polite">
            {queueProgressLabel(index, total)}
          </span>
        )}
      </div>

      {demo ? (
        <p className="text-xs text-white/50">
          Confirm cards load from your real lore — Wisp 👻 asks before changing any character
          card, one quick tap at a time.
        </p>
      ) : loadError ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-white/50">Wisp couldn&apos;t load the confirm queue.</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/80 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : proposals === null ? (
        <p className="text-xs text-white/50">Wisp 👻 is checking your characters…</p>
      ) : !current ? (
        <div>
          <p className="text-sm text-white/85">All confirmed 👻</p>
          <p className="mt-1 text-xs text-white/50">
            {total === 0
              ? 'No character fixes waiting — your people graph looks clean.'
              : 'Every card decided. Wisp will ask again when new lore needs a check.'}
          </p>
          {actionError && <p className="mt-2 text-xs text-amber-200/80">{actionError}</p>}
          {lastBatch && (
            <div className="mt-3 flex items-center justify-between gap-2">
              <p className="text-xs text-white/60">Applied {lastBatch.count} structural fixes 👻</p>
              <button type="button" disabled={busy} onClick={() => void undoBatch()} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/70 hover:text-white disabled:opacity-40">
                <Undo2 className="h-3.5 w-3.5" /> Undo batch
              </button>
            </div>
          )}
          {undoButton && <div className="mt-3">{undoButton}</div>}
          {historySection}
        </div>
      ) : (
        <>
          {summary && remainingSummary.total > 1 && (
            <div className="mb-3 rounded-lg border border-border/40 bg-black/20 p-3">
              <p className="text-xs text-white/70">
                👻 {remainingSummary.total} to confirm ·{' '}
                {remainingSummary.obvious} structural fix
                {remainingSummary.obvious === 1 ? '' : 'es'} Wisp can batch ·{' '}
                {remainingSummary.review} need your judgment
              </p>
              <ul className="mt-1.5 space-y-0.5 text-[11px] text-white/50">
                {groups.map((group) => (
                  <li key={group.kind}>
                    {kindIconText(group.kind)} {kindLabel(group.kind)}:{' '}
                    {group.obvious.length} structural · {group.review.length} your call
                    {group.review.length > 0 &&
                      ` (${group.review.slice(0, 4).map((p) => p.entityName).join(', ')}${group.review.length > 4 ? '…' : ''})`}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] text-white/40">
                Bulk only applies mechanical fixes (wrong type, duplicates, fragment
                junk). Relationship, importance, subtitles, and employer evidence are
                your truth to confirm — Wisp groups them with evidence, never auto-applies.
              </p>
              {remainingSummary.obvious > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void approveObvious()}
                  className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-md border border-emerald-300/30 bg-emerald-400/10 px-3 text-sm font-medium text-emerald-100 disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  Approve all {remainingSummary.obvious} structural fixes
                </button>
              )}
            </div>
          )}
          {lastBatch && (
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs text-white/60">
                Applied {lastBatch.count} structural fix{lastBatch.count === 1 ? '' : 'es'} 👻
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void undoBatch()}
                className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border/40 px-2.5 text-xs text-white/70 hover:text-white disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" /> Undo batch
              </button>
            </div>
          )}
          <div
            className="mb-3 h-1 overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={Math.min(index + 1, total)}
            aria-label={`Card ${queueProgressLabel(index, total)}`}
          >
            <div
              className="h-full rounded-full bg-white/50 transition-all"
              style={{ width: `${total ? ((index + 1) / total) * 100 : 0}%` }}
            />
          </div>

          <div
            data-testid="character-confirm-card"
            className="touch-pan-y select-none rounded-lg border border-border/40 bg-black/20 p-3"
            style={{
              transform: dragX ? `translateX(${dragX}px) rotate(${dragX / 40}deg)` : undefined,
              transition: dragStartX.current === null ? 'transform 150ms ease' : undefined,
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/50">
              {kindIconText(current.kind)} {kindLabel(current.kind)} · {current.entityName}
            </p>
            <p className="mt-1.5 text-sm font-medium text-white/90">{current.question}</p>
            <p className="mt-1 text-xs text-white/60">{current.reason}</p>
            {current.evidence && (
              <p className="mt-2 border-l-2 border-border/40 pl-2 text-xs italic text-white/50">
                {current.evidence}
              </p>
            )}
            <p className="mt-2 text-[11px] text-white/40">
              If you approve: {actionSummary(current)}
            </p>
            {current.confidenceReason && (
              <p className="mt-1 text-[11px] text-white/40">
                {current.confidence === 'high' ? 'Structural · bulk-eligible' : 'Your call'} —{' '}
                {current.confidenceReason}
              </p>
            )}
            {dragX !== 0 && (
              <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-white/60">
                {swipeDecision(dragX) === 'approve'
                  ? 'Release to approve ✓'
                  : swipeDecision(dragX) === 'reject'
                    ? 'Release to reject ✕'
                    : dragX > 0
                      ? 'Keep swiping right to approve…'
                      : 'Keep swiping left to reject…'}
              </p>
            )}

            {editing && current.editable ? (
              <div className="mt-3">
                <label
                  htmlFor="character-sweep-edit"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-white/50"
                >
                  Edit {current.editable.field}
                </label>
                {current.editable.options?.length ? (
                  <select
                    id="character-sweep-edit"
                    value={editValue}
                    onChange={(event) => setEditValue(event.target.value)}
                    className="min-h-11 w-full rounded-md border border-border/40 bg-black/40 px-2 text-sm text-white/90"
                  >
                    {current.editable.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="character-sweep-edit"
                    type="text"
                    value={editValue}
                    onChange={(event) => setEditValue(event.target.value)}
                    className="min-h-11 w-full rounded-md border border-border/40 bg-black/40 px-2 text-sm text-white/90"
                  />
                )}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy || !isEditedValueValid(current, editValue)}
                    onClick={() => void decide('edit', editValue.trim())}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-emerald-300/30 bg-emerald-400/10 px-3 text-sm font-medium text-emerald-100 disabled:opacity-40"
                  >
                    <Check className="h-4 w-4" />
                    Save edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-md border border-border/40 px-3 text-sm text-white/70 hover:text-white disabled:opacity-40"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide('reject')}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-rose-300/30 bg-rose-400/10 px-3 text-sm font-medium text-rose-100 disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                  Reject
                </button>
                {current.editable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEditing(current)}
                    className="inline-flex min-h-11 items-center justify-center gap-1 rounded-md border border-border/40 px-3 text-sm text-white/80 hover:text-white disabled:opacity-40"
                  >
                    <Pencil className="h-4 w-4" />
                    Edit
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide('approve')}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-emerald-300/30 bg-emerald-400/10 px-3 text-sm font-medium text-emerald-100 disabled:opacity-40"
                >
                  <Check className="h-4 w-4" />
                  Approve
                </button>
              </div>
            )}
          </div>

          {actionError && <p className="mt-2 text-xs text-amber-200/80">{actionError}</p>}

          <div className="mt-2 flex items-center justify-between gap-2">
            <p className="text-[11px] text-white/40">
              Swipe or use ← → keys. Nothing changes until you tap.
            </p>
            {undoButton}
          </div>
          {historySection}
        </>
      )}
    </section>
  );
}
