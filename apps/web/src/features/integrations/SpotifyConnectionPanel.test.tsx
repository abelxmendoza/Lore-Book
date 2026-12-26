import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
vi.mock('../../lib/api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../hooks/useShouldUseMockData', () => ({ useShouldUseMockData: () => false }));

import { SpotifyConnectionPanel } from './SpotifyConnectionPanel';

// Synthetic fixtures only — Marcus, invented playlist ids.
const ownPlaylist = {
  id: 'own-playlist-1',
  name: 'Blue Screen',
  description: '',
  trackTotal: 12,
  url: 'https://open.spotify.com/playlist/own-playlist-1',
  isPublic: false,
};

beforeEach(() => {
  fetchJson.mockReset();
});

describe('SpotifyConnectionPanel', () => {
  it('shows the not-set-up state when the server has no Spotify credentials', async () => {
    fetchJson.mockResolvedValue({
      configured: false,
      connected: false,
      username: null,
      status: 'not_configured',
    });
    render(<SpotifyConnectionPanel />);
    expect(await screen.findByText(/not set up on this server yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /connect spotify/i })).not.toBeInTheDocument();
  });

  it('lists own playlists with excluded count, previews, and imports approved only', async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url === '/api/integrations/spotify/status') {
        return { configured: true, connected: true, username: 'Marcus', status: 'connected' };
      }
      if (url === '/api/integrations/spotify/playlists') {
        return { playlists: [ownPlaylist], excludedCount: 3, libraryTotal: 4 };
      }
      if (url === '/api/integrations/spotify/preview') {
        return {
          previews: [
            {
              playlist: ownPlaylist,
              trackCount: 12,
              start: '2021-02-01',
              end: '2023-06-15',
              rangeLabel: 'Feb 2021 – Jun 2023',
              sampleTracks: [{ name: 'First Song', artists: 'Jamie' }],
              entryText: 'chapter',
            },
          ],
        };
      }
      if (url === '/api/integrations/spotify/import') {
        return { counts: { created: 1, merged: 0, failed: 0 } };
      }
      return {};
    });

    render(<SpotifyConnectionPanel />);
    expect(await screen.findByText(/3 followed\/editorial playlists excluded/i)).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText(/select blue screen/i));
    await userEvent.click(screen.getByRole('button', { name: /preview 1 selected/i }));
    expect(await screen.findByText('Feb 2021 – Jun 2023')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /import 1 approved chapter/i }));
    expect(await screen.findByText(/imported 1 playlist chapter/i)).toBeInTheDocument();
    expect(fetchJson).toHaveBeenCalledWith(
      '/api/integrations/spotify/import',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ items: [{ playlistId: 'own-playlist-1' }] }),
      }),
      expect.anything(),
    );
  });
  it('shows a preview failure next to the button instead of silently returning', async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url === '/api/integrations/spotify/status') {
        return { configured: true, connected: true, username: 'Marcus', status: 'connected' };
      }
      if (url === '/api/integrations/spotify/playlists') {
        return { playlists: [ownPlaylist], excludedCount: 0, libraryTotal: 1 };
      }
      if (url === '/api/integrations/spotify/preview') {
        throw new Error('Spotify API failed: 403');
      }
      return {};
    });

    render(<SpotifyConnectionPanel />);
    await userEvent.click(await screen.findByLabelText(/select blue screen/i));
    await userEvent.click(screen.getByRole('button', { name: /preview 1 selected/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Spotify API failed: 403');
    // Selection and button survive so the user can retry.
    expect(screen.getByRole('button', { name: /preview 1 selected/i })).toBeInTheDocument();
  });

  it('shows the metadata-only warning when Spotify refuses the track list', async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url === '/api/integrations/spotify/status') {
        return { configured: true, connected: true, username: 'Marcus', status: 'connected' };
      }
      if (url === '/api/integrations/spotify/playlists') {
        return { playlists: [ownPlaylist], excludedCount: 0, libraryTotal: 1 };
      }
      if (url === '/api/integrations/spotify/preview') {
        return {
          previews: [
            {
              playlist: ownPlaylist,
              trackCount: 12,
              start: null,
              end: null,
              rangeLabel: 'Undated',
              sampleTracks: [],
              entryText: 'chapter',
              trackFetchWarning:
                'Spotify would not return the track list. Previewing from playlist metadata only — date range unavailable.',
            },
          ],
        };
      }
      return {};
    });

    render(<SpotifyConnectionPanel />);
    await userEvent.click(await screen.findByLabelText(/select blue screen/i));
    await userEvent.click(screen.getByRole('button', { name: /preview 1 selected/i }));
    expect(
      await screen.findByText(/Previewing from playlist metadata only/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/12 tracks/)).toBeInTheDocument();
  });
});
