import { fetchJson } from '../lib/api';
import type { SpotifyPlaylistLink } from '../lib/spotifyPlaylist';

export type CurationKind = 'era' | 'story';

const pathFor = (kind: CurationKind, id: string) =>
  kind === 'era'
    ? `/api/story/life-eras/${encodeURIComponent(id)}/curation`
    : `/api/story/story-chapters/${encodeURIComponent(id)}/curation`;

export const eraStoryCurationApi = {
  /** Correct title/summary and/or replace the attached playlist list. */
  update: (
    kind: CurationKind,
    id: string,
    patch: { title?: string; summary?: string; playlists?: SpotifyPlaylistLink[] },
  ) =>
    fetchJson<{ success: boolean; item: Record<string, unknown> }>(pathFor(kind, id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  /** Persist the full display order for eras or stories. */
  reorder: (kind: CurationKind, orderedIds: string[]) =>
    fetchJson<{ success: boolean; moved: number }>('/api/story/curation/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, orderedIds }),
    }),
};
