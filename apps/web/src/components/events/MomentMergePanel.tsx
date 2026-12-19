import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, GitMerge, X } from 'lucide-react';
import { Button } from '../ui/button';
import { fetchJson } from '../../lib/api';
import { MergeKeepSelectionBar, mergeNoticeWithReview } from '../common/MergeKeepSelectionBar';
import type { Event } from './EventProfileCard';

export type MomentDuplicateGroup = {
  match_type: 'duplicate';
  canonical_name: string;
  reason?: string;
  events: Array<{
    id: string;
    title: string | null;
    summary?: string | null;
    start_time?: string | null;
  }>;
};

type Props = {
  events: Event[];
  demoMode?: boolean;
  onMerged: () => void;
  selectionMode: boolean;
  onSelectionModeChange: (active: boolean) => void;
  selectedForMerge: Set<string>;
  onToggleSelected: (eventId: string) => void;
  onClearSelection: () => void;
};

export const MomentMergePanel = ({
  events,
  demoMode = false,
  onMerged,
  selectionMode,
  onSelectionModeChange,
  selectedForMerge,
  onToggleSelected,
  onClearSelection,
}: Props) => {
  const [duplicateGroups, setDuplicateGroups] = useState<MomentDuplicateGroup[]>([]);
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const loadDuplicateGroups = useCallback(async () => {
    if (demoMode) {
      const byName = new Map<string, Event[]>();
      for (const event of events) {
        const key = (event.title || '').trim().toLowerCase();
        if (!key) continue;
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key)!.push(event);
      }
      setDuplicateGroups(
        [...byName.entries()]
          .filter(([, group]) => group.length > 1)
          .map(([canonical_name, group]) => ({
            match_type: 'duplicate' as const,
            canonical_name,
            events: group.map(e => ({ id: e.id, title: e.title, summary: e.summary, start_time: e.start_time })),
          }))
      );
      return;
    }
    try {
      const response = await fetchJson<{ duplicate_groups: MomentDuplicateGroup[] }>(
        '/api/conversation/events/duplicates'
      );
      setDuplicateGroups(response.duplicate_groups ?? []);
    } catch {
      setDuplicateGroups([]);
    }
  }, [demoMode, events]);

  useEffect(() => {
    void loadDuplicateGroups();
  }, [loadDuplicateGroups]);

  const selectedEvents = useMemo(
    () => events.filter(e => selectedForMerge.has(e.id)),
    [events, selectedForMerge]
  );

  const cancelManualMerge = () => {
    onSelectionModeChange(false);
    onClearSelection();
    setMergeError(null);
  };

  const mergeDuplicateGroup = async (group: MomentDuplicateGroup, targetId: string) => {
    setMergeBusy(true);
    setMergeError(null);
    setMergeNotice(null);
    try {
      const sources = group.events.filter(e => e.id !== targetId);
      let mergedName = group.events.find(e => e.id === targetId)?.title ?? 'the selected moment';
      if (demoMode) {
        setMergeNotice(
          `Demo merge complete: consolidated ${sources.length} duplicate ${sources.length === 1 ? 'card' : 'cards'} into ${mergedName}.`
        );
        setDuplicateGroups(prev => prev.filter(g => g.canonical_name !== group.canonical_name));
        onMerged();
        return;
      }
      for (const source of sources) {
        const result = await fetchJson<{ event?: { title?: string } | null; report?: { targetTitle?: string } }>(
          '/api/conversation/events/merge',
          {
            method: 'POST',
            body: JSON.stringify({
              source_id: source.id,
              target_id: targetId,
              reason: 'Merged from duplicate review',
            }),
          }
        );
        mergedName = result.event?.title ?? result.report?.targetTitle ?? mergedName;
      }
      await loadDuplicateGroups();
      onMerged();
      setMergeNotice(
        mergeNoticeWithReview(mergedName, 0, `consolidated ${sources.length} duplicate ${sources.length === 1 ? 'card' : 'cards'}`)
      );
    } catch (error) {
      setMergeError(error instanceof Error ? error.message : 'Failed to merge duplicate moments');
    } finally {
      setMergeBusy(false);
    }
  };

  const mergeSelectedEvents = async (targetId: string) => {
    const sources = Array.from(selectedForMerge).filter(id => id !== targetId);
    if (sources.length === 0) return;
    setMergeBusy(true);
    setMergeError(null);
    setMergeNotice(null);
    try {
      let mergedName = events.find(e => e.id === targetId)?.title ?? 'the selected moment';
      if (demoMode) {
        cancelManualMerge();
        setMergeNotice(`Demo merge complete: merged ${sources.length + 1} selected cards into ${mergedName}.`);
        onMerged();
        return;
      }
      for (const sourceId of sources) {
        const result = await fetchJson<{ event?: { title?: string } | null; report?: { targetTitle?: string } }>(
          '/api/conversation/events/merge',
          {
            method: 'POST',
            body: JSON.stringify({
              source_id: sourceId,
              target_id: targetId,
              reason: 'Merged from manual moment selection',
            }),
          }
        );
        mergedName = result.event?.title ?? result.report?.targetTitle ?? mergedName;
      }
      cancelManualMerge();
      await loadDuplicateGroups();
      onMerged();
      setMergeNotice(
        mergeNoticeWithReview(mergedName, 0, `combined ${sources.length + 1} selected cards`)
      );
    } catch (error) {
      setMergeError(error instanceof Error ? error.message : 'Failed to merge selected moments');
    } finally {
      setMergeBusy(false);
    }
  };

  return (
    <>
      {duplicateGroups.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-4 w-4 text-amber-300 mt-0.5 flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-amber-100">
                {duplicateGroups.length} possible duplicate moment {duplicateGroups.length === 1 ? 'group' : 'groups'}
              </p>
              <p className="text-xs text-amber-100/65">
                Same scene may have been captured twice — merge to keep one card.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => setShowMergeDialog(true)}
            leftIcon={<GitMerge className="h-3.5 w-3.5" />}
            className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 border border-amber-500/30"
          >
            Review duplicates
          </Button>
        </div>
      )}

      {mergeNotice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
          {mergeNotice}
        </div>
      )}

      <div className="flex flex-col items-start gap-1">
        <Button
          size="sm"
          variant={selectionMode ? 'subtle' : 'outline'}
          leftIcon={<GitMerge className="h-3.5 w-3.5" />}
          onClick={() => {
            if (selectionMode) cancelManualMerge();
            else onSelectionModeChange(true);
          }}
          className="text-xs"
        >
          {selectionMode ? 'Cancel merge' : 'Select to merge'}
        </Button>
      </div>

      {selectionMode && (
        <div className="rounded-lg border border-teal-500/25 bg-teal-500/10 px-3 py-3 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-white">Manual moment merge</p>
              <p className="text-xs text-white/55">
                Select duplicate cards, then choose which card keeps the combined people, places, and evidence.
              </p>
            </div>
            <span className="text-xs text-white/45">{selectedForMerge.size} selected</span>
          </div>
          {mergeError && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-100">
              {mergeError}
            </div>
          )}
        </div>
      )}

      <MergeKeepSelectionBar
        visible={selectionMode && selectedEvents.length >= 2}
        selectedCount={selectedEvents.length}
        options={selectedEvents.map((event) => ({ id: event.id, name: event.title || 'Untitled moment' }))}
        busy={mergeBusy}
        error={mergeError}
        onKeep={(targetId) => void mergeSelectedEvents(targetId)}
      />

      {showMergeDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-xl border border-white/10 bg-[#0d1117] shadow-2xl">
            <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-white/10 bg-[#0d1117] px-4 py-3">
              <div>
                <h3 className="text-base font-semibold text-white">Review duplicate moments</h3>
                <p className="text-xs text-white/45">Pick the card to keep. Its title and date stay canonical.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowMergeDialog(false)}
                className="rounded-lg p-2 text-white/40 hover:text-white hover:bg-white/5"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-4">
              {mergeError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-100">
                  {mergeError}
                </div>
              )}
              {duplicateGroups.map((group, index) => (
                <div key={`${group.canonical_name}-${index}`} className="rounded-lg border border-white/10 bg-white/5 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-white">Possible duplicate</p>
                      {group.reason && <p className="text-[10px] text-white/40">{group.reason}</p>}
                      <p className="text-xs text-white/45">{group.canonical_name}</p>
                    </div>
                    <span className="text-[10px] uppercase tracking-wider text-white/35">
                      {group.events.length} cards
                    </span>
                  </div>
                  <div className="grid gap-2">
                    {group.events.map(event => (
                      <div
                        key={event.id}
                        className="rounded-lg border border-white/10 bg-black/25 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{event.title || 'Untitled moment'}</p>
                          {event.summary && <p className="text-xs text-white/45 line-clamp-1">{event.summary}</p>}
                        </div>
                        <Button
                          size="sm"
                          disabled={mergeBusy || group.events.length < 2}
                          onClick={() => void mergeDuplicateGroup(group, event.id)}
                          leftIcon={<GitMerge className="h-3.5 w-3.5 shrink-0" />}
                          className="max-w-full shrink-0 sm:shrink"
                        >
                          <span className="truncate">Keep {event.title || 'this card'}</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {duplicateGroups.length === 0 && (
                <p className="text-sm text-white/55">No duplicate groups found.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
