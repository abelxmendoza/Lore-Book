/**
 * Story beats — lightweight "where am I in this chat?" spine.
 *
 * Not a second thread title. Multiple beats can exist; the title still names
 * the whole conversation. Beats are derived from themes/episodes/open_loops
 * already tracked in threadMeta, plus any user-pinned beats.
 */

export type StoryBeatStatus = 'current' | 'open' | 'done';
export type StoryBeatSource = 'theme' | 'episode' | 'open_loop' | 'user';

export type StoryBeat = {
  id: string;
  label: string;
  status: StoryBeatStatus;
  source: StoryBeatSource;
  created_at: string;
};

export const MAX_STORY_BEATS = 5;
/** Only surface the bar once the chat has enough material that title alone is weak. */
export const MIN_MESSAGES_FOR_STORY_BEATS = 6;
/** One beat usually duplicates the title — wait until there are at least two. */
export const MIN_STORY_BEATS_TO_SHOW = 2;

function slugLabel(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
}

export function beatIdForLabel(label: string, source: StoryBeatSource): string {
  return `${source}:${slugLabel(label)}`.slice(0, 120);
}

export function tooSimilarToTitle(label: string, title: string | null | undefined): boolean {
  if (!title?.trim()) return false;
  const a = slugLabel(label);
  const b = slugLabel(title);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function normalizeLabel(raw: string): string | null {
  const label = raw.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  if (label.length < 3 || label.length > 120) return null;
  return label;
}

/**
 * Merge auto-derived candidates with existing beats. Preserves user pins and
 * done/current status; never invents prose beyond source labels.
 */
export function reconcileStoryBeats(
  existing: StoryBeat[] | undefined,
  sources: {
    themes?: string[];
    episodes?: string[];
    open_loops?: string[];
    title?: string | null;
  },
  nowIso = new Date().toISOString(),
): StoryBeat[] {
  const prior = existing ?? [];
  const byId = new Map<string, StoryBeat>();
  for (const beat of prior) {
    if (!beat?.id || !beat.label) continue;
    byId.set(beat.id, beat);
  }

  const pushCandidate = (raw: string, source: Exclude<StoryBeatSource, 'user'>) => {
    const label = normalizeLabel(raw);
    if (!label) return;
    if (tooSimilarToTitle(label, sources.title)) return;
    const id = beatIdForLabel(label, source);
    if (byId.has(id)) return;
    // Skip if an existing beat already covers this label (any source).
    const slug = slugLabel(label);
    for (const beat of byId.values()) {
      if (slugLabel(beat.label) === slug) return;
    }
    byId.set(id, {
      id,
      label,
      status: 'open',
      source,
      created_at: nowIso,
    });
  };

  for (const episode of sources.episodes ?? []) pushCandidate(episode, 'episode');
  for (const theme of sources.themes ?? []) pushCandidate(theme, 'theme');
  for (const loop of sources.open_loops ?? []) pushCandidate(loop, 'open_loop');

  const ranked = [...byId.values()].sort((a, b) => {
    const rank = (beat: StoryBeat) => {
      if (beat.status === 'current') return 0;
      if (beat.source === 'user') return 1;
      if (beat.status === 'open' && beat.source === 'episode') return 2;
      if (beat.status === 'open') return 3;
      return 4;
    };
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.created_at.localeCompare(b.created_at);
  });

  const capped = ranked.slice(0, MAX_STORY_BEATS);
  const hasCurrent = capped.some((beat) => beat.status === 'current');
  if (!hasCurrent) {
    const firstOpen = capped.find((beat) => beat.status === 'open');
    if (firstOpen) firstOpen.status = 'current';
  } else {
    let seenCurrent = false;
    for (const beat of capped) {
      if (beat.status !== 'current') continue;
      if (seenCurrent) beat.status = 'open';
      else seenCurrent = true;
    }
  }

  return capped;
}

export function shouldShowStoryBeats(beats: StoryBeat[], messageCount: number): boolean {
  if (messageCount < MIN_MESSAGES_FOR_STORY_BEATS) return false;
  const active = beats.filter((beat) => beat.status !== 'done');
  return active.length >= MIN_STORY_BEATS_TO_SHOW || beats.length >= MIN_STORY_BEATS_TO_SHOW;
}

export function setCurrentStoryBeat(beats: StoryBeat[], beatId: string): StoryBeat[] {
  return beats.map((beat) => {
    if (beat.id === beatId) return { ...beat, status: 'current' as const };
    if (beat.status === 'current') return { ...beat, status: 'open' as const };
    return beat;
  });
}

export function markStoryBeatDone(beats: StoryBeat[], beatId: string): StoryBeat[] {
  const next = beats.map((beat) =>
    beat.id === beatId ? { ...beat, status: 'done' as const } : beat,
  );
  if (!next.some((beat) => beat.status === 'current')) {
    const firstOpen = next.find((beat) => beat.status === 'open');
    if (firstOpen) firstOpen.status = 'current';
  }
  return next;
}

export function pinUserStoryBeat(
  beats: StoryBeat[],
  label: string,
  nowIso = new Date().toISOString(),
): StoryBeat[] {
  const normalized = normalizeLabel(label);
  if (!normalized) return beats;
  const id = beatIdForLabel(normalized, 'user');
  const withoutDup = beats.filter(
    (beat) => beat.id !== id && slugLabel(beat.label) !== slugLabel(normalized),
  );
  return reconcileStoryBeats(
    [
      { id, label: normalized, status: 'current', source: 'user', created_at: nowIso },
      ...withoutDup.map((beat) =>
        beat.status === 'current' ? { ...beat, status: 'open' as const } : beat,
      ),
    ],
    {},
    nowIso,
  );
}

export function continueAboutPrompt(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  return `Let's get back to the main story about ${clean}.`;
}
