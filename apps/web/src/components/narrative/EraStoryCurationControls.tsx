import { useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Loader2, Music2, Pencil, Plus, Trash2 } from 'lucide-react';

import { eraStoryCurationApi, type CurationKind } from '../../api/eraStoryCuration';
import {
  isEditorialOwner,
  movedOrder,
  parseSpotifyPlaylistUrl,
  readCuration,
  type SpotifyPlaylistLink,
} from '../../lib/spotifyPlaylist';

/** Playlist chips shown on the era/story card header. */
export function PlaylistChips({ metadata }: { metadata: Record<string, unknown> }) {
  const { playlists } = readCuration(metadata);
  if (playlists.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1" data-testid="playlist-chips">
      {playlists.map((playlist) => (
        <a
          key={playlist.id}
          href={playlist.url}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => event.stopPropagation()}
          className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 text-emerald-200/90 hover:bg-emerald-500/20"
        >
          <Music2 className="h-3 w-3" />
          {playlist.title || 'Spotify playlist'}
        </a>
      ))}
    </span>
  );
}

type Props = {
  kind: CurationKind;
  id: string;
  title: string;
  summary: string;
  metadata: Record<string, unknown>;
  /** Called with the server-returned row after any save. */
  onChanged: (item: Record<string, unknown>) => void;
};

/**
 * Easy review / correct / reorder for one era or story, plus attaching
 * your own Spotify playlists. Only playlists you created — followed and
 * Spotify editorial playlists are excluded (attestation + owner check,
 * re-validated on the server).
 */
export function EraStoryCurationControls({ kind, id, title, summary, metadata, onChanged }: Props) {
  const curation = readCuration(metadata);
  const [playlists, setPlaylists] = useState<SpotifyPlaylistLink[]>(curation.playlists);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftSummary, setDraftSummary] = useState(summary);
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [owner, setOwner] = useState('');
  const [mine, setMine] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const save = async (patch: Parameters<typeof eraStoryCurationApi.update>[2], done: string) => {
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      const res = await eraStoryCurationApi.update(kind, id, patch);
      onChanged(res.item);
      setNote(done);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const attach = async () => {
    const parsed = parseSpotifyPlaylistUrl(url);
    if (!parsed) {
      setError('Paste a Spotify playlist link (open.spotify.com/playlist/…). Tracks and albums do not attach.');
      return;
    }
    if (!mine) {
      setError('Only playlists you created can attach — tick “I created this playlist”. Followed/editorial playlists stay out.');
      return;
    }
    if (isEditorialOwner(owner)) {
      setError('That owner looks like Spotify editorial — only your own playlists attach.');
      return;
    }
    if (playlists.some((p) => p.id === parsed.id)) {
      setError('That playlist is already attached here.');
      return;
    }
    const next: SpotifyPlaylistLink[] = [
      ...playlists,
      {
        id: parsed.id,
        url: parsed.url,
        title: label.trim(),
        ownerDisplayName: owner.trim(),
        createdByUser: true,
        addedAt: new Date().toISOString(),
        sortOrder: playlists.length,
      },
    ];
    if (await save({ playlists: next }, 'Playlist attached.')) {
      setPlaylists(next);
      setUrl('');
      setLabel('');
      setMine(false);
    }
  };

  const savePlaylists = async (next: SpotifyPlaylistLink[]) => {
    const renumbered = next.map((p, i) => ({ ...p, sortOrder: i }));
    if (await save({ playlists: renumbered }, 'Playlists updated.')) setPlaylists(renumbered);
  };

  const inputClass =
    'w-full rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-white/85 placeholder:text-white/30';

  return (
    <div className="space-y-3 pt-2" data-testid={`curation-controls-${id}`}>
      {playlists.length > 0 && (
        <ul className="space-y-1">
          {playlists.map((playlist, index) => (
            <li
              key={playlist.id}
              className="flex items-center gap-2 rounded-md border border-emerald-400/20 bg-emerald-500/[0.06] px-2 py-1.5"
            >
              <Music2 className="h-3.5 w-3.5 text-emerald-300/80 shrink-0" />
              <a
                href={playlist.url}
                target="_blank"
                rel="noreferrer"
                className="flex-1 min-w-0 truncate text-xs text-emerald-100/90 hover:underline"
              >
                {playlist.title || 'Spotify playlist'}
                {playlist.ownerDisplayName ? (
                  <span className="text-white/35"> · by {playlist.ownerDisplayName}</span>
                ) : null}
              </a>
              <ExternalLink className="h-3 w-3 text-white/30 shrink-0" />
              <button
                type="button"
                aria-label="Move playlist up"
                disabled={saving || index === 0}
                onClick={() => {
                  const order = movedOrder(playlists.map((p) => p.id), playlist.id, -1);
                  void savePlaylists(order.map((pid) => playlists.find((p) => p.id === pid)!));
                }}
                className="text-white/40 hover:text-white/80 disabled:opacity-30"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Move playlist down"
                disabled={saving || index === playlists.length - 1}
                onClick={() => {
                  const order = movedOrder(playlists.map((p) => p.id), playlist.id, 1);
                  void savePlaylists(order.map((pid) => playlists.find((p) => p.id === pid)!));
                }}
                className="text-white/40 hover:text-white/80 disabled:opacity-30"
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Remove playlist"
                disabled={saving}
                onClick={() => void savePlaylists(playlists.filter((p) => p.id !== playlist.id))}
                className="text-white/40 hover:text-red-300 disabled:opacity-30"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-md border border-white/10 bg-white/[0.02] p-2 space-y-2">
        <p className="text-[11px] font-medium text-white/70">
          Attach your Spotify playlist to this {kind === 'era' ? 'era' : 'story'}
        </p>
        <input
          className={inputClass}
          placeholder="https://open.spotify.com/playlist/…"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          data-testid="playlist-url-input"
        />
        <div className="flex gap-2">
          <input
            className={inputClass}
            placeholder="Label (e.g. 2024 — 404)"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <input
            className={inputClass}
            placeholder="Your Spotify name"
            value={owner}
            onChange={(event) => setOwner(event.target.value)}
          />
        </div>
        <label className="flex items-start gap-2 text-[11px] text-white/55">
          <input
            type="checkbox"
            checked={mine}
            onChange={(event) => setMine(event.target.checked)}
            className="mt-0.5"
          />
          I created this playlist. (Playlists you only follow, and Spotify
          editorial playlists, cannot be attached.)
        </label>
        <button
          type="button"
          disabled={saving || !url.trim()}
          onClick={() => void attach()}
          className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-40"
          data-testid="playlist-attach-button"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Attach playlist
        </button>
      </div>

      {editing ? (
        <div className="rounded-md border border-white/10 bg-white/[0.02] p-2 space-y-2">
          <input
            className={inputClass}
            value={draftTitle}
            onChange={(event) => setDraftTitle(event.target.value)}
            placeholder="Title"
            data-testid="curation-title-input"
          />
          <textarea
            className={`${inputClass} min-h-[72px]`}
            value={draftSummary}
            onChange={(event) => setDraftSummary(event.target.value)}
            placeholder="Summary — correct anything LoreBook got wrong"
            data-testid="curation-summary-input"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving || !draftTitle.trim()}
              onClick={async () => {
                if (await save({ title: draftTitle.trim(), summary: draftSummary.trim() }, 'Saved — your correction wins over rebuilds.')) {
                  setEditing(false);
                }
              }}
              className="rounded-md border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-xs text-sky-100 hover:bg-sky-500/25 disabled:opacity-40"
            >
              Save correction
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftTitle(title);
                setDraftSummary(summary);
                setEditing(false);
              }}
              className="rounded-md border border-white/15 px-2.5 py-1.5 text-xs text-white/60 hover:text-white/85"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1 text-[11px] text-white/45 hover:text-white/80"
          data-testid="curation-edit-button"
        >
          <Pencil className="h-3 w-3" />
          Review / correct title &amp; summary
        </button>
      )}

      {error && <p className="text-[11px] text-red-300/90" role="alert">{error}</p>}
      {note && <p className="text-[11px] text-emerald-300/80">{note}</p>}
    </div>
  );
}
