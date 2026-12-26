/**
 * Spotify connection — OAuth 2.0 Authorization Code + PKCE, own playlists only.
 *
 * Mirrors the X integration pattern (signed state, encrypted tokens in
 * external_account_connections, provider='spotify'). Inert until
 * SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are set on the server:
 * status reports configured:false and begin() throws a clear setup error.
 * Setup steps: docs/integrations/spotify-own-playlists.md.
 *
 * Scopes are read-only: playlist-read-private + playlist-read-collaborative.
 * Nothing here writes to Spotify, and only playlists where
 * owner.id === the connected user's id are ever listed, previewed, or
 * imported (see spotifyPlaylists.ts).
 */

import crypto from 'node:crypto';

import type { Request } from 'express';

import { config } from '../../config';
import { logger } from '../../logger';
import { decrypt, encrypt } from '../../services/encryption';
import { importLoreEntries } from '../../services/import/loreImportService';
import { supabaseAdmin } from '../../services/supabaseClient';
import { ensureExternalAccountConnectionsTable } from '../x/xConnection.service';

import {
  applySavedOrder,
  buildPlaylistPreview,
  filterOwnPlaylists,
  isOwnPlaylist,
  toPlaylistSummary,
  toTrackAdd,
  validateReorder,
  type PlaylistPreview,
  type SpotifyPlaylistSummary,
  type SpotifyTrackAdd,
} from './spotifyPlaylists';

const PROVIDER = 'spotify';
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_BASE = 'https://api.spotify.com/v1';
export const SPOTIFY_SCOPES = ['playlist-read-private', 'playlist-read-collaborative'];
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PLAYLIST_PAGES = 20; // 20 * 50 = 1000 library playlists
const MAX_TRACKS_PER_PLAYLIST = 2000;
export const MAX_PREVIEW_PLAYLISTS = 50;

export class SpotifyNotConfiguredError extends Error {
  readonly code = 'spotify_not_configured';
  constructor() {
    super(
      'Spotify is not configured on this server yet. Create an app at developer.spotify.com and set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET (see docs/integrations/spotify-own-playlists.md).',
    );
    this.name = 'SpotifyNotConfiguredError';
  }
}

export function spotifyConfigured(): boolean {
  return Boolean(config.spotifyClientId && config.spotifyClientSecret);
}

type ConnectionRow = {
  user_id: string;
  provider: string;
  provider_user_id: string | null;
  provider_username: string | null;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  scopes: string[] | null;
  expires_at: string | null;
  last_sync_at: string | null;
  status: string | null;
  metadata: Record<string, unknown> | null;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
};

type SignedStatePayload = {
  userId: string;
  codeVerifier: string;
  returnTo: string;
  exp: number;
  nonce: string;
};

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function stateSecret(): string {
  return config.encryptionSalt || config.spotifyClientSecret || 'spotify-oauth-state-dev-secret';
}

function sign(value: string): string {
  return crypto.createHmac('sha256', stateSecret()).update(value).digest('base64url');
}

function signedState(payload: SignedStatePayload): string {
  const body = base64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

function verifySignedState(state: string): SignedStatePayload {
  const [body, signature] = state.split('.');
  if (!body || !signature) throw new Error('Invalid OAuth state');
  const expected = Buffer.from(sign(body));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw new Error('Invalid OAuth state signature');
  }
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedStatePayload;
  if (!payload.userId || !payload.codeVerifier || Date.now() > payload.exp) {
    throw new Error('Expired OAuth state');
  }
  return payload;
}

function requestBaseUrl(req: Request): string {
  const configured = process.env.API_URL || process.env.BACKEND_URL;
  if (configured) return configured.trim().replace(/\/$/, '');
  const proto =
    (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] || req.protocol || 'http';
  const host =
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0] ||
    req.get('host') ||
    'localhost:4000';
  return `${proto}://${host}`;
}

export function spotifyRedirectUri(req: Request): string {
  if (config.spotifyRedirectUri) return config.spotifyRedirectUri;
  return `${requestBaseUrl(req)}/api/integrations/spotify/callback`;
}

function webReturnUrl(returnTo = '/settings/integrations'): string {
  const root = (process.env.FRONTEND_URL || config.mcpWebAppUrl || 'http://localhost:5173').replace(
    /\/$/,
    '',
  );
  const path =
    returnTo.startsWith('/') && !returnTo.startsWith('//') && !returnTo.includes('\\')
      ? returnTo
      : '/settings/integrations';
  return `${root}${path}`;
}

function basicAuthHeader(): Record<string, string> {
  const raw = `${config.spotifyClientId ?? ''}:${config.spotifyClientSecret ?? ''}`;
  return { Authorization: `Basic ${Buffer.from(raw).toString('base64')}` };
}

async function getConnection(userId: string): Promise<ConnectionRow | null> {
  const query = () =>
    supabaseAdmin
      .from('external_account_connections')
      .select('*')
      .eq('user_id', userId)
      .eq('provider', PROVIDER)
      .maybeSingle();
  let { data, error } = await query();
  if (error && (error.code === 'PGRST205' || /schema cache|external_account_connections/i.test(error.message ?? ''))) {
    if (await ensureExternalAccountConnectionsTable()) {
      ({ data, error } = await query());
    }
  }
  if (error) throw error;
  return (data as ConnectionRow | null) ?? null;
}

async function saveConnection(input: {
  userId: string;
  spotifyUserId: string;
  displayName: string;
  token: TokenResponse;
  metadataPatch?: Record<string, unknown>;
}): Promise<void> {
  let existingMeta: Record<string, unknown> = {};
  try {
    existingMeta = ((await getConnection(input.userId))?.metadata as Record<string, unknown>) ?? {};
  } catch {
    // Table may be mid-create; proceed with patch only.
  }
  const row = {
    user_id: input.userId,
    provider: PROVIDER,
    provider_user_id: input.spotifyUserId,
    provider_username: input.displayName,
    access_token_enc: encrypt(input.token.access_token),
    refresh_token_enc: input.token.refresh_token ? encrypt(input.token.refresh_token) : null,
    scopes: input.token.scope?.split(/\s+/).filter(Boolean) ?? SPOTIFY_SCOPES,
    expires_at: input.token.expires_in
      ? new Date(Date.now() + input.token.expires_in * 1000).toISOString()
      : null,
    status: 'connected',
    metadata: { ...existingMeta, ...(input.metadataPatch ?? {}) },
    updated_at: new Date().toISOString(),
  };
  let { error } = await supabaseAdmin
    .from('external_account_connections')
    .upsert(row, { onConflict: 'user_id,provider' });
  if (error && (error.code === 'PGRST205' || /schema cache|external_account_connections/i.test(error.message ?? ''))) {
    if (await ensureExternalAccountConnectionsTable()) {
      ({ error } = await supabaseAdmin
        .from('external_account_connections')
        .upsert(row, { onConflict: 'user_id,provider' }));
    }
  }
  if (error) throw error;
}

async function patchMetadata(userId: string, patch: Record<string, unknown>): Promise<void> {
  const row = await getConnection(userId);
  if (!row) throw new Error('Spotify is not connected for this account.');
  const { error } = await supabaseAdmin
    .from('external_account_connections')
    .update({
      metadata: { ...(row.metadata ?? {}), ...patch },
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('provider', PROVIDER);
  if (error) throw error;
}

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...basicAuthHeader() },
    body,
  });
  if (!response.ok) {
    throw new Error(`Spotify token request failed: ${response.status} ${await response.text()}`);
  }
  return response.json() as Promise<TokenResponse>;
}

async function getValidAccessToken(
  userId: string,
): Promise<{ row: ConnectionRow; accessToken: string }> {
  const row = await getConnection(userId);
  if (!row || row.status !== 'connected' || !row.access_token_enc || !row.provider_user_id) {
    throw new Error('Spotify is not connected for this account.');
  }
  const expiresAt = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  if (expiresAt && expiresAt - Date.now() < 60_000 && row.refresh_token_enc) {
    const refreshed = await tokenRequest(
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: decrypt(row.refresh_token_enc),
      }),
    );
    await saveConnection({
      userId,
      spotifyUserId: row.provider_user_id,
      displayName: row.provider_username ?? '',
      token: { ...refreshed, refresh_token: refreshed.refresh_token ?? decrypt(row.refresh_token_enc) },
    });
    return { row: (await getConnection(userId)) ?? row, accessToken: refreshed.access_token };
  }
  return { row, accessToken: decrypt(row.access_token_enc) };
}

async function spotifyGet(accessToken: string, url: string): Promise<any> {
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'api.spotify.com' ||
    !parsed.pathname.startsWith('/v1/')
  ) {
    throw new Error('Refusing non-Spotify API URL');
  }
  // Fetch the reconstructed URL from validated parts only — pagination
  // `next` values come from the remote API and are never fetched raw.
  const safeUrl = `https://api.spotify.com${parsed.pathname}${parsed.search}`;
  const response = await fetch(safeUrl, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 429) {
    const retryAfter = response.headers.get('retry-after');
    throw new Error(`Spotify rate limit hit${retryAfter ? ` — retry after ${retryAfter}s` : ''}.`);
  }
  if (!response.ok) {
    throw new Error(`Spotify API failed: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function fetchMe(accessToken: string): Promise<{ id: string; displayName: string }> {
  const me = await spotifyGet(accessToken, `${API_BASE}/me`);
  if (!me?.id) throw new Error('Spotify profile response was missing id.');
  return { id: me.id, displayName: typeof me.display_name === 'string' ? me.display_name : me.id };
}

async function fetchAllLibraryPlaylists(accessToken: string): Promise<SpotifyPlaylistSummary[]> {
  const playlists: SpotifyPlaylistSummary[] = [];
  let next: string | null = `${API_BASE}/me/playlists?limit=50&offset=0`;
  for (let page = 0; next && page < MAX_PLAYLIST_PAGES; page += 1) {
    const payload = await spotifyGet(accessToken, next);
    for (const raw of payload?.items ?? []) {
      const summary = toPlaylistSummary(raw);
      if (summary) playlists.push(summary);
    }
    next = typeof payload?.next === 'string' ? payload.next : null;
  }
  return playlists;
}

async function fetchPlaylistTracksFrom(
  accessToken: string,
  playlistId: string,
  resource: 'items' | 'tracks',
): Promise<SpotifyTrackAdd[]> {
  const tracks: SpotifyTrackAdd[] = [];
  // Feb 2026 shape: /items with items[].item. Legacy: /tracks, items[].track.
  const inner = resource === 'items' ? 'item' : 'track';
  const fields = `items(added_at,${inner}(name,artists(name))),next,total`;
  let next: string | null =
    `${API_BASE}/playlists/${encodeURIComponent(playlistId)}/${resource}?limit=100&offset=0&fields=${encodeURIComponent(fields)}`;
  while (next && tracks.length < MAX_TRACKS_PER_PLAYLIST) {
    const payload = await spotifyGet(accessToken, next);
    for (const raw of payload?.items ?? []) {
      const track = toTrackAdd(raw);
      if (track) tracks.push(track);
    }
    next = typeof payload?.next === 'string' ? payload.next : null;
  }
  return tracks.slice(0, MAX_TRACKS_PER_PLAYLIST);
}

function shortSpotifyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = /Spotify (?:API failed|rate limit hit)[^.]*/.exec(message);
  return (status?.[0] ?? message).slice(0, 200);
}

/**
 * Track list with graceful degradation: current /items endpoint first,
 * legacy /tracks second, and if Spotify refuses both (dev-mode/Personal
 * tier restrictions, 403s) the caller still gets a metadata-only preview
 * with an honest warning instead of a silent failure.
 */
async function fetchPlaylistTracksOrWarning(
  accessToken: string,
  playlistId: string,
): Promise<{ tracks: SpotifyTrackAdd[]; warning: string | null }> {
  try {
    return { tracks: await fetchPlaylistTracksFrom(accessToken, playlistId, 'items'), warning: null };
  } catch (itemsError) {
    try {
      return { tracks: await fetchPlaylistTracksFrom(accessToken, playlistId, 'tracks'), warning: null };
    } catch {
      const warning =
        `Spotify would not return the track list (${shortSpotifyError(itemsError)}). ` +
        'Previewing from playlist metadata only — date range unavailable.';
      logger.warn({ playlistId, warning }, 'Spotify playlist track fetch failed; metadata-only preview');
      return { tracks: [], warning };
    }
  }
}

class SpotifyConnectionService {
  async status(userId: string) {
    if (!spotifyConfigured()) {
      return {
        configured: false,
        connected: false,
        provider: PROVIDER,
        username: null,
        providerUserId: null,
        scopes: [] as string[],
        lastSyncAt: null,
        status: 'not_configured',
        setupHint:
          'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET on the server (docs/integrations/spotify-own-playlists.md).',
      };
    }
    const row = await getConnection(userId);
    return {
      configured: true,
      connected: Boolean(row && row.status === 'connected'),
      provider: PROVIDER,
      username: row?.provider_username ?? null,
      providerUserId: row?.provider_user_id ?? null,
      scopes: row?.scopes ?? [],
      lastSyncAt: row?.last_sync_at ?? null,
      status: row?.status ?? 'disconnected',
    };
  }

  begin(userId: string, req: Request, returnTo = '/settings/integrations') {
    if (!spotifyConfigured()) throw new SpotifyNotConfiguredError();
    const codeVerifier = base64url(crypto.randomBytes(48));
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const state = signedState({
      userId,
      codeVerifier,
      returnTo,
      exp: Date.now() + STATE_TTL_MS,
      nonce: base64url(crypto.randomBytes(16)),
    });
    const params = new URLSearchParams({
      client_id: config.spotifyClientId ?? '',
      response_type: 'code',
      redirect_uri: spotifyRedirectUri(req),
      scope: SPOTIFY_SCOPES.join(' '),
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    return { authorizeUrl: `${AUTHORIZE_URL}?${params.toString()}` };
  }

  async complete(code: string, state: string, req: Request): Promise<{ redirectTo: string }> {
    if (!spotifyConfigured()) throw new SpotifyNotConfiguredError();
    const payload = verifySignedState(state);
    const token = await tokenRequest(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: spotifyRedirectUri(req),
        code_verifier: payload.codeVerifier,
      }),
    );
    const me = await fetchMe(token.access_token);
    await saveConnection({
      userId: payload.userId,
      spotifyUserId: me.id,
      displayName: me.displayName,
      token,
    });
    logger.info({ userId: payload.userId }, 'Spotify connected (own playlists only)');
    return { redirectTo: `${webReturnUrl(payload.returnTo)}?spotify=connected` };
  }

  async disconnect(userId: string) {
    const { error } = await supabaseAdmin
      .from('external_account_connections')
      .delete()
      .eq('user_id', userId)
      .eq('provider', PROVIDER);
    if (error) throw error;
    return { connected: false };
  }

  /** Own playlists only, in the user's saved order; excluded are counted, never returned. */
  async listOwnPlaylists(userId: string) {
    const { row, accessToken } = await getValidAccessToken(userId);
    const library = await fetchAllLibraryPlaylists(accessToken);
    const { own, excludedCount } = filterOwnPlaylists(library, row.provider_user_id!);
    const savedOrder = Array.isArray(row.metadata?.playlist_order)
      ? (row.metadata.playlist_order as string[])
      : null;
    return {
      playlists: applySavedOrder(own, savedOrder),
      excludedCount,
      libraryTotal: library.length,
    };
  }

  /** Preview selected own playlists with added_at date ranges. Nothing is imported. */
  async preview(userId: string, playlistIds: string[]): Promise<{ previews: PlaylistPreview[] }> {
    if (playlistIds.length === 0 || playlistIds.length > MAX_PREVIEW_PLAYLISTS) {
      throw new Error(`Select 1-${MAX_PREVIEW_PLAYLISTS} playlists to preview.`);
    }
    const { row, accessToken } = await getValidAccessToken(userId);
    const { own } = filterOwnPlaylists(
      await fetchAllLibraryPlaylists(accessToken),
      row.provider_user_id!,
    );
    const ownById = new Map(own.map((p) => [p.id, p]));
    const previews: PlaylistPreview[] = [];
    for (const id of playlistIds) {
      const playlist = ownById.get(id);
      if (!playlist) {
        throw new Error(`Playlist ${id} is not one of your own playlists — followed/editorial playlists are excluded.`);
      }
      const { tracks, warning } = await fetchPlaylistTracksOrWarning(accessToken, id);
      previews.push(
        buildPlaylistPreview(playlist, tracks, warning ? { trackFetchWarning: warning } : undefined),
      );
    }
    // Chronological preview; undated last.
    previews.sort((a, b) => (a.start ?? '9999').localeCompare(b.start ?? '9999'));
    return { previews };
  }

  /** Persist the user's playlist order (must be a permutation of own ids). */
  async reorder(userId: string, orderedIds: unknown) {
    const { playlists } = await this.listOwnPlaylists(userId);
    const order = validateReorder(
      playlists.map((p) => p.id),
      orderedIds,
    );
    await patchMetadata(userId, { playlist_order: order });
    return { playlists: applySavedOrder(playlists, order) };
  }

  /**
   * Import user-approved own playlists as dated lore chapters.
   * Ownership is re-verified against a fresh library fetch — client-sent
   * ids alone are never trusted. Duplicates merge in the import pipeline.
   */
  async importApproved(
    userId: string,
    items: Array<{ playlistId: string; correctedTitle?: string }>,
  ) {
    if (items.length === 0 || items.length > MAX_PREVIEW_PLAYLISTS) {
      throw new Error(`Approve 1-${MAX_PREVIEW_PLAYLISTS} playlists to import.`);
    }
    const { row, accessToken } = await getValidAccessToken(userId);
    const { own } = filterOwnPlaylists(
      await fetchAllLibraryPlaylists(accessToken),
      row.provider_user_id!,
    );
    const ownById = new Map(own.map((p) => [p.id, p]));
    const entries = [];
    for (const item of items) {
      const playlist = ownById.get(item.playlistId);
      if (!playlist || !isOwnPlaylist(playlist, row.provider_user_id!)) {
        throw new Error(
          `Playlist ${item.playlistId} is not one of your own playlists — followed/editorial playlists are excluded.`,
        );
      }
      const { tracks, warning } = await fetchPlaylistTracksOrWarning(accessToken, item.playlistId);
      const preview = buildPlaylistPreview(playlist, tracks, {
        correctedTitle: item.correctedTitle,
        ...(warning ? { trackFetchWarning: warning } : {}),
      });
      entries.push({
        text: preview.entryText,
        occurredAt: preview.occurredAt,
        source: 'spotify-playlist',
      });
    }
    const result = await importLoreEntries(userId, entries);
    await patchMetadata(userId, { last_import_at: new Date().toISOString() }).catch(() => undefined);
    return result;
  }
}

export const spotifyConnectionService = new SpotifyConnectionService();
