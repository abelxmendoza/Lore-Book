import { fetchJson } from '../lib/api';

export type ThreadSummaryPayload = {
  short: string | null;
  medium: string | null;
  long: string | null;
  version: number;
  messageCount: number;
  people: string[];
  places: string[];
  themes: string[];
};

export type StoryBeatStatus = 'current' | 'open' | 'done';
export type StoryBeatSource = 'theme' | 'episode' | 'open_loop' | 'user';

export type StoryBeat = {
  id: string;
  label: string;
  status: StoryBeatStatus;
  source: StoryBeatSource;
  created_at: string;
};

export type ThreadSummaryResponse = {
  success: boolean;
  summary: ThreadSummaryPayload;
  continuity: string;
  recallText: string;
  storyBeats?: StoryBeat[];
  showStoryBeats?: boolean;
};

export type ThreadBeatsPatchResponse = {
  success: boolean;
  storyBeats: StoryBeat[];
  showStoryBeats: boolean;
  continueAbout: string | null;
};

export async function fetchThreadSummary(threadId: string): Promise<ThreadSummaryResponse> {
  return fetchJson<ThreadSummaryResponse>(`/api/conversation/threads/${threadId}/summary`);
}

export async function refreshThreadSummary(threadId: string): Promise<ThreadSummaryResponse> {
  return fetchJson<ThreadSummaryResponse>(`/api/conversation/threads/${threadId}/summary/refresh`, {
    method: 'POST',
  });
}

export async function patchThreadStoryBeat(
  threadId: string,
  body: { action: 'set_current' | 'mark_done' | 'pin'; beatId?: string; label?: string },
): Promise<ThreadBeatsPatchResponse> {
  return fetchJson<ThreadBeatsPatchResponse>(`/api/conversation/threads/${threadId}/beats`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}
