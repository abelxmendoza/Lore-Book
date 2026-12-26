# Spotify own-playlists connect — plan + setup

## What it does

Connect Spotify (OAuth 2.0 Authorization Code + PKCE, read-only scopes
`playlist-read-private` + `playlist-read-collaborative`) and turn **only
playlists the user created** into dated lore chapters:

- **Own-only, server-enforced:** a playlist is listed/previewed/imported
  only when `owner.id === currentUser.id`. Followed playlists,
  collaborative playlists owned by someone else, and Spotify editorial
  playlists (owner `spotify` — Discover Weekly, Wrapped, RED BERYL-type
  followed lists) are excluded and only counted in the UI. Ownership is
  re-verified against a fresh library fetch at preview and import time;
  client-sent ids are never trusted alone.
- **Date ranges from `added_at`:** each selected playlist's tracks are
  fetched and the earliest/latest track `added_at` becomes the chapter
  range; the earliest is the import `occurredAt`, so chapters land on
  their real dates in the timeline (same dated-import path as #645).
  Epoch placeholder dates (1970) are treated as unknown.
- **Preview / review / reorder:** select own playlists, reorder with
  up/down (persisted in connection metadata, validated as an exact
  permutation of own ids), preview chronological chapters, rename or
  uncheck in review, then import only approved ones via
  `importLoreEntries` with provenance `import:spotify-playlist`.
  Duplicates merge; the Memory Review Queue guards canon. Nothing is
  imported without explicit approval, and nothing writes to Spotify.

Code: `apps/server/src/integrations/spotify/` (pure logic in
`spotifyPlaylists.ts` + tests, OAuth/tokens in
`spotifyConnection.service.ts`, routes in `spotify.router.ts`),
UI in `apps/web/src/features/integrations/SpotifyConnectionPanel.tsx`
(Settings → Integrations stack). Tokens are encrypted in
`external_account_connections` (provider `spotify`), same as X.

## Blocker / setup (needs the Spotify account owner)

The feature ships **inert** until Spotify developer credentials exist —
there is no way to complete a real OAuth connect without them, and no
password is ever asked for. One-time setup by the account owner:

1. Go to <https://developer.spotify.com/dashboard>, create an app
   (any name, e.g. "LoreBook"). Note the **Client ID** and
   **Client secret**.
2. In the app settings, add this exact Redirect URI:
   `https://lore-book-production.up.railway.app/api/integrations/spotify/callback`
   (for local dev also add `http://127.0.0.1:4000/api/integrations/spotify/callback`).
   Spotify rejects `localhost` redirect URIs for new apps; use `127.0.0.1`.
3. Set on the Railway server service (never as `VITE_*`):
   - `SPOTIFY_CLIENT_ID=<client id>`
   - `SPOTIFY_CLIENT_SECRET=<client secret>`
   - `SPOTIFY_REDIRECT_URI=https://lore-book-production.up.railway.app/api/integrations/spotify/callback`
     (optional but recommended so the URI never drifts)
4. Redeploy/restart the server, open LoreBook → Settings →
   Integrations → **Connect Spotify**, approve on Spotify's site.
5. Development-mode note: a new Spotify app starts in development mode,
   which only allows up to 25 allowlisted Spotify accounts (add yours
   under the app's "User Management"). That is fine for personal use;
   public launch would need Spotify's quota-extension review.

Until step 3, `GET /api/integrations/spotify/status` returns
`configured: false` and the panel shows a "not set up yet" state —
that is the expected live behavior of this scaffold.

## Limits

- Library scan caps at 1,000 playlists; tracks cap at 2,000 per
  playlist; preview/import cap at 50 playlists per request.
- Spotify 429s surface as a clear retry message; nothing retries blindly.
- Liked Songs is not a playlist in the API and is not imported.
