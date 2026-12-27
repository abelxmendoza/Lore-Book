import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, Link2, Loader2, Music2, Unlink } from 'lucide-react';

import { fetchJson } from '../../lib/api';
import { movedOrder } from '../../lib/spotifyPlaylist';
import { useShouldUseMockData } from '../../hooks/useShouldUseMockData';

type SpotifyStatus = {
  configured: boolean;
  connected: boolean;
  username: string | null;
  status: string;
  setupHint?: string;
};

type OwnPlaylist = {
  id: string;
  name: string;
  description: string;
  trackTotal: number;
  url: string;
  isPublic: boolean | null;
};

type Preview = {
  playlist: OwnPlaylist;
  trackCount: number;
  start: string | null;
  end: string | null;
  rangeLabel: string;
  sampleTracks: Array<{ name: string; artists: string }>;
  entryText: string;
  /** Metadata-only preview: Spotify refused the track list. */
  trackFetchWarning?: string | null;
};

// Preview/import fetch track lists server-side; give them minutes, not 30s.
export const SPOTIFY_PREVIEW_TIMEOUT_MS = 5 * 60_000;

export function SpotifyConnectionPanel() {
  const isMock = useShouldUseMockData();
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Preview/import errors render next to their button (and scroll into
  // view) — the panel-top error slot is off-screen after selecting from
  // a long playlist list, which read as "Preview silently did nothing".
  const [actionError, setActionError] = useState<string | null>(null);
  const actionErrorRef = useRef<HTMLDivElement | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [playlists, setPlaylists] = useState<OwnPlaylist[]>([]);
  const [excludedCount, setExcludedCount] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const [correctedTitles, setCorrectedTitles] = useState<Record<string, string>>({});

  useEffect(() => {
    if (actionError) {
      actionErrorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
  }, [actionError]);

  const loadPlaylists = useCallback(async () => {
    const data = await fetchJson<{ playlists: OwnPlaylist[]; excludedCount: number }>(
      '/api/integrations/spotify/playlists',
      undefined,
      { cache: false, timeoutMs: SPOTIFY_PREVIEW_TIMEOUT_MS },
    );
    setPlaylists(data.playlists);
    setExcludedCount(data.excludedCount);
  }, []);

  useEffect(() => {
    if (isMock) {
      setStatus({ configured: false, connected: false, username: null, status: 'not_configured' });
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('spotify') === 'connected') setMessage('Spotify connected — your own playlists only.');
        if (params.get('spotify') === 'error') setError('Spotify connection did not finish. Try connecting again.');
        const data = await fetchJson<SpotifyStatus>('/api/integrations/spotify/status', undefined, { cache: false });
        if (cancelled) return;
        setStatus(data);
        if (data.connected) await loadPlaylists();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load Spotify status.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isMock, loadPlaylists]);

  const connect = async () => {
    setWorking(true);
    setError(null);
    try {
      const result = await fetchJson<{ authorizeUrl: string }>('/api/integrations/spotify/begin', {
        method: 'POST',
        body: JSON.stringify({ returnTo: window.location.pathname }),
      });
      window.location.href = result.authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Spotify connection.');
      setWorking(false);
    }
  };

  const disconnect = async () => {
    setWorking(true);
    setError(null);
    try {
      await fetchJson('/api/integrations/spotify/connection', { method: 'DELETE' });
      setStatus((s) => (s ? { ...s, connected: false, username: null, status: 'disconnected' } : s));
      setPlaylists([]);
      setPreviews([]);
      setMessage('Spotify disconnected.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect Spotify.');
    } finally {
      setWorking(false);
    }
  };

  const toggle = (set: Set<string>, id: string, apply: (next: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  };

  const move = async (id: string, direction: -1 | 1) => {
    const ids = playlists.map((p) => p.id);
    const nextIds = movedOrder(ids, id, direction);
    if (nextIds === ids) return;
    const byId = new Map(playlists.map((p) => [p.id, p]));
    setPlaylists(nextIds.map((nextId) => byId.get(nextId)!));
    try {
      await fetchJson('/api/integrations/spotify/reorder', {
        method: 'POST',
        body: JSON.stringify({ orderedIds: nextIds }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save playlist order.');
      await loadPlaylists().catch(() => undefined);
    }
  };

  const preview = async () => {
    setWorking(true);
    setError(null);
    setActionError(null);
    setMessage(null);
    try {
      const data = await fetchJson<{ previews: Preview[] }>(
        '/api/integrations/spotify/preview',
        { method: 'POST', body: JSON.stringify({ playlistIds: [...selected] }) },
        { timeoutMs: SPOTIFY_PREVIEW_TIMEOUT_MS },
      );
      setPreviews(data.previews);
      setApproved(new Set(data.previews.map((p) => p.playlist.id)));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not preview playlists. Nothing was imported.',
      );
    } finally {
      setWorking(false);
    }
  };

  const importApproved = async () => {
    setWorking(true);
    setError(null);
    setActionError(null);
    try {
      const items = previews
        .filter((p) => approved.has(p.playlist.id))
        .map((p) => ({
          playlistId: p.playlist.id,
          correctedTitle: correctedTitles[p.playlist.id]?.trim() || undefined,
        }));
      const data = await fetchJson<{ counts: { created: number; merged: number; failed: number } }>(
        '/api/integrations/spotify/import',
        { method: 'POST', body: JSON.stringify({ items }) },
        { timeoutMs: SPOTIFY_PREVIEW_TIMEOUT_MS },
      );
      setMessage(
        `Imported ${data.counts.created} playlist chapter${data.counts.created === 1 ? '' : 's'}` +
          (data.counts.merged ? `, ${data.counts.merged} already in your lore` : '') +
          (data.counts.failed ? `, ${data.counts.failed} failed` : '') +
          '.',
      );
      setPreviews([]);
      setSelected(new Set());
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not import playlists.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 ring-1 ring-white/10">
          <Music2 className="h-5 w-5 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-white">Spotify — your playlists as chapters</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-white/55">
            Connect Spotify to turn only the playlists you created into dated life chapters.
            Playlists you follow and Spotify editorial playlists are always excluded. Date
            ranges come from when you added each track. You preview and approve before
            anything is imported. Spotify connect is invite-only while LoreBook is on
            Spotify's Personal tier (5 users) — if connect fails, paste your own
            playlist links in Import Lore instead.
          </p>

          {error && (
            <div role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-1.5 text-sm text-red-300">
              {error}
            </div>
          )}
          {message && (
            <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-1.5 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" /> {message}
            </div>
          )}

          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-white/55">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking Spotify…
            </p>
          ) : !status?.configured ? (
            <p className="mt-3 text-sm text-white/55">
              Spotify connect is not set up on this server yet. Once the Spotify app
              credentials are added, a Connect button will appear here — no Spotify
              password is ever asked for.
            </p>
          ) : !status.connected ? (
            <button
              type="button"
              onClick={connect}
              disabled={working}
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
            >
              {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
              Connect Spotify
            </button>
          ) : (
            <div className="mt-3 space-y-3">
              <p className="text-sm text-white/70">
                Connected{status.username ? ` as ${status.username}` : ''}.{' '}
                {playlists.length} playlist{playlists.length === 1 ? '' : 's'} you created
                {excludedCount > 0
                  ? ` — ${excludedCount} followed/editorial playlist${excludedCount === 1 ? '' : 's'} excluded`
                  : ''}
                .
              </p>

              {previews.length === 0 ? (
                <>
                  <ul className="space-y-1.5">
                    {playlists.map((playlist) => (
                      <li key={playlist.id} className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm">
                        <input
                          type="checkbox"
                          aria-label={`Select ${playlist.name}`}
                          checked={selected.has(playlist.id)}
                          onChange={() => toggle(selected, playlist.id, setSelected)}
                        />
                        <span className="min-w-0 flex-1 truncate text-white/85">
                          {playlist.name || 'Untitled playlist'}
                          <span className="text-white/45"> · {playlist.trackTotal} tracks{playlist.isPublic === false ? ' · private' : ''}</span>
                        </span>
                        <button type="button" aria-label={`Move ${playlist.name} up`} onClick={() => move(playlist.id, -1)} className="text-white/50 hover:text-white">
                          <ArrowUp className="h-4 w-4" />
                        </button>
                        <button type="button" aria-label={`Move ${playlist.name} down`} onClick={() => move(playlist.id, 1)} className="text-white/50 hover:text-white">
                          <ArrowDown className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={preview}
                      disabled={working || selected.size === 0}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
                    >
                      {working && <Loader2 className="h-4 w-4 animate-spin" />}
                      {working
                        ? 'Previewing…'
                        : `Preview ${selected.size > 0 ? `${selected.size} ` : ''}selected`}
                    </button>
                    <button
                      type="button"
                      onClick={disconnect}
                      disabled={working}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 disabled:opacity-50"
                    >
                      <Unlink className="h-4 w-4" /> Disconnect
                    </button>
                  </div>
                  {actionError && (
                    <div
                      ref={actionErrorRef}
                      role="alert"
                      className="rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm text-red-300"
                    >
                      {actionError}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-sm text-white/70">
                    Review each chapter — rename it, uncheck anything you don't want, then import.
                  </p>
                  <ul className="space-y-2">
                    {previews.map((item) => (
                      <li key={item.playlist.id} className="rounded-lg border border-white/10 px-3 py-2 text-sm">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            aria-label={`Approve ${item.playlist.name}`}
                            checked={approved.has(item.playlist.id)}
                            onChange={() => toggle(approved, item.playlist.id, setApproved)}
                          />
                          <input
                            aria-label={`Chapter title for ${item.playlist.name}`}
                            className="min-w-0 flex-1 rounded bg-white/5 px-2 py-1 text-white/90"
                            value={correctedTitles[item.playlist.id] ?? item.playlist.name}
                            onChange={(e) =>
                              setCorrectedTitles((prev) => ({ ...prev, [item.playlist.id]: e.target.value }))
                            }
                          />
                          <span className="shrink-0 text-white/55">{item.rangeLabel}</span>
                        </label>
                        <p className="mt-1 text-white/50">
                          {item.trackCount} tracks
                          {item.start
                            ? ` · added ${item.start} to ${item.end}`
                            : item.trackFetchWarning
                              ? ' · date range unavailable'
                              : ' · no track dates'}
                          {item.sampleTracks.length
                            ? ` · starts with ${item.sampleTracks[0].name}${item.sampleTracks[0].artists ? ` by ${item.sampleTracks[0].artists}` : ''}`
                            : ''}
                        </p>
                        {item.trackFetchWarning && (
                          <p role="alert" className="mt-1 text-amber-300/90">
                            {item.trackFetchWarning}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={importApproved}
                      disabled={working || approved.size === 0}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-500/90 px-3 py-1.5 text-sm font-medium text-black disabled:opacity-50"
                    >
                      {working && <Loader2 className="h-4 w-4 animate-spin" />}
                      Import {approved.size} approved chapter{approved.size === 1 ? '' : 's'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviews([])}
                      disabled={working}
                      className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 disabled:opacity-50"
                    >
                      Back to playlists
                    </button>
                  </div>
                  {actionError && (
                    <div
                      ref={actionErrorRef}
                      role="alert"
                      className="rounded-lg border border-red-500/30 bg-red-500/5 px-3 py-2 text-sm text-red-300"
                    >
                      {actionError}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
