import { useState } from 'react';
import { CornerUpLeft } from 'lucide-react';

import { patchThreadStoryBeat, type StoryBeat } from '../../../api/threadSummary';
import { useThreadSummary } from '../hooks/useThreadSummary';

type ThreadBeatsBarProps = {
  threadId: string | null;
  messageCount: number;
  onContinueAbout?: (prompt: string) => void;
};

function continueAboutPrompt(label: string): string {
  return `Let's get back to the main story about ${label.replace(/\s+/g, ' ').trim()}.`;
}

export function ThreadBeatsBar({ threadId, messageCount, onContinueAbout }: ThreadBeatsBarProps) {
  const { data, reload } = useThreadSummary(threadId, messageCount);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [localBeats, setLocalBeats] = useState<StoryBeat[] | null>(null);

  if (!threadId || messageCount < 6) return null;

  const beats = localBeats ?? data?.storyBeats ?? [];
  const show = data?.showStoryBeats === true && beats.length >= 2;
  if (!show) return null;

  const current = beats.find((beat) => beat.status === 'current') ?? null;
  const openBeats = beats.filter((beat) => beat.status !== 'done');

  const setCurrent = async (beat: StoryBeat) => {
    if (busyId || beat.status === 'current') return;
    setBusyId(beat.id);
    try {
      const result = await patchThreadStoryBeat(threadId, {
        action: 'set_current',
        beatId: beat.id,
      });
      setLocalBeats(result.storyBeats);
      await reload();
    } catch {
      // Keep prior chips; user can retry.
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid="thread-beats-bar"
      className="flex-shrink-0 border-b border-white/10 px-3 py-2 sm:px-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] uppercase tracking-wide text-white/35">Story beats</span>
        {openBeats.map((beat) => {
          const isCurrent = beat.status === 'current';
          return (
            <button
              key={beat.id}
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => void setCurrent(beat)}
              data-testid={`story-beat-${beat.id}`}
              className={`max-w-[14rem] truncate rounded-full border px-2.5 py-1 text-[11px] transition-colors disabled:opacity-50 ${
                isCurrent
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-50'
                  : 'border-white/10 bg-white/[0.04] text-white/65 hover:border-white/25 hover:text-white'
              }`}
              title={isCurrent ? 'Current beat' : 'Make this the current beat'}
            >
              {isCurrent ? 'Now · ' : ''}
              {beat.label}
            </button>
          );
        })}
        {current && onContinueAbout && (
          <button
            type="button"
            data-testid="story-beat-continue"
            onClick={() => onContinueAbout(continueAboutPrompt(current.label))}
            className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/20"
          >
            <CornerUpLeft className="h-3 w-3" aria-hidden="true" />
            Continue about this
          </button>
        )}
      </div>
    </div>
  );
}
