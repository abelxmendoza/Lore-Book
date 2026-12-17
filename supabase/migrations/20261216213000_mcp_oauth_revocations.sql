-- MCP OAuth revocation (audit P1-4 / P2-1).
--
-- Access tokens are stateless HS256 JWTs (15 min TTL), so revoking one
-- requires a denylist the auth path can check. Two row shapes:
--   * token_hash set      -> that exact access token is revoked
--                            (POST /oauth/revoke with an access token).
--   * token_hash null     -> grant revocation: every access token for
--                            (user_id, client_id) issued at or before
--                            revoked_before is revoked (Connected Apps
--                            "Revoke" button). Refresh tokens for the
--                            grant are revoked in mcp_oauth_refresh_tokens
--                            at the same time.
-- expires_at bounds cleanup: rows are useless once every token they
-- cover has expired.
CREATE TABLE IF NOT EXISTS public.mcp_oauth_token_revocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  revoked_before TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_oauth_revocations_user_client_idx
  ON public.mcp_oauth_token_revocations (user_id, client_id, revoked_before DESC);
CREATE INDEX IF NOT EXISTS mcp_oauth_revocations_expires_idx
  ON public.mcp_oauth_token_revocations (expires_at);

-- Service-role only, same posture as mcp_oauth_authorization_codes /
-- mcp_oauth_refresh_tokens: RLS on, zero user-facing policies.
ALTER TABLE public.mcp_oauth_token_revocations ENABLE ROW LEVEL SECURITY;
