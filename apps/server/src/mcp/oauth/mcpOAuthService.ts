import { logger } from '../../logger';
import { supabaseAdmin } from '../../services/supabaseClient';

import { parseScopeString, scopesToString, type McpOAuthScope } from './mcpOAuthConstants';
import {
  generateOpaqueToken,
  hashToken,
  signMcpAccessToken,
  signPendingAuthorize,
  verifyMcpAccessToken,
  verifyPkceS256,
  verifyPendingAuthorize,
} from './mcpOAuthJwt';

export type OAuthClient = {
  clientId: string;
  clientName: string;
  clientType: 'public' | 'confidential';
  redirectUris: string[];
  allowedScopes: string[];
  clientSecret?: string;
};

export type AuthorizeRequest = {
  clientId: string;
  redirectUri: string;
  scope: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: string;
};

export type TokenResponse = {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token?: string;
  scope: string;
};

const CODE_TTL_SEC = 600;

type PostgrestErrorLike = {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
};

/**
 * Log the real PostgREST error behind a failed MCP OAuth store write.
 *
 * The OAuth tables sit behind RLS with zero policies, so the production
 * failure modes (key without service-role access vs. table missing from
 * the schema cache) are only distinguishable by the PostgREST error code.
 * Discarding the error makes registration/token failures undiagnosable
 * from logs. Only error fields are logged — never row payloads, which can
 * carry client secrets.
 */
function logOAuthStoreError(
  operation: string,
  error: PostgrestErrorLike,
  context: Record<string, unknown> = {}
): void {
  logger.error(
    {
      ...context,
      operation,
      postgrestCode: error.code ?? null,
      postgrestMessage: error.message ?? null,
      postgrestDetails: error.details ?? null,
      postgrestHint: error.hint ?? null,
    },
    'MCP OAuth store write failed'
  );
}

function oauthStoreErrorCode(error: PostgrestErrorLike): string {
  return typeof error.code === 'string' && error.code.length > 0 ? error.code : 'unknown';
}

function normalizeRedirectUri(uri: string): string {
  return uri.trim();
}

export async function getOAuthClient(clientId: string): Promise<OAuthClient | null> {
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_clients')
    .select('client_id, client_name, client_type, redirect_uris, allowed_scopes, metadata, revoked_at')
    .eq('client_id', clientId)
    .maybeSingle();

  if (error || !data || data.revoked_at) return null;

  const metadata = (data.metadata ?? {}) as Record<string, unknown>;
  return {
    clientId: data.client_id,
    clientName: data.client_name,
    clientType: data.client_type as 'public' | 'confidential',
    redirectUris: data.redirect_uris ?? [],
    allowedScopes: data.allowed_scopes ?? ['memory:read'],
    clientSecret: typeof metadata.client_secret === 'string' ? metadata.client_secret : undefined,
  };
}

function intersectScopes(requested: McpOAuthScope[], allowed: string[]): McpOAuthScope[] {
  const allowedSet = new Set(allowed);
  const granted = requested.filter((s) => allowedSet.has(s));
  return granted.length > 0 ? granted : (['memory:read'] as McpOAuthScope[]);
}

export function validateAuthorizeRequest(
  client: OAuthClient,
  params: AuthorizeRequest
): { ok: true; scopes: McpOAuthScope[] } | { ok: false; error: string } {
  if (!client.redirectUris.includes(normalizeRedirectUri(params.redirectUri))) {
    return { ok: false, error: 'invalid_redirect_uri' };
  }
  if (params.codeChallengeMethod !== 'S256') {
    return { ok: false, error: 'invalid_code_challenge_method' };
  }
  if (!params.codeChallenge || params.codeChallenge.length < 10) {
    return { ok: false, error: 'invalid_code_challenge' };
  }

  const requested = parseScopeString(params.scope);
  const scopes = intersectScopes(requested, client.allowedScopes);
  return { ok: true, scopes };
}

export function createPendingAuthorizeToken(params: AuthorizeRequest & { scopes: string[] }): string {
  return signPendingAuthorize({
    client_id: params.clientId,
    redirect_uri: normalizeRedirectUri(params.redirectUri),
    scope: scopesToString(params.scopes),
    state: params.state ?? null,
    code_challenge: params.codeChallenge,
    code_challenge_method: params.codeChallengeMethod,
  });
}

export function parsePendingAuthorizeToken(token: string): (AuthorizeRequest & { scopes: string[] }) | null {
  const payload = verifyPendingAuthorize(token);
  if (!payload) return null;

  return {
    clientId: String(payload.client_id ?? ''),
    redirectUri: String(payload.redirect_uri ?? ''),
    scope: String(payload.scope ?? 'memory:read'),
    state: payload.state ? String(payload.state) : undefined,
    codeChallenge: String(payload.code_challenge ?? ''),
    codeChallengeMethod: String(payload.code_challenge_method ?? 'S256'),
    scopes: parseScopeString(String(payload.scope ?? 'memory:read')),
  };
}

export async function issueAuthorizationCode(params: {
  userId: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge: string;
  codeChallengeMethod: string;
}): Promise<string> {
  const code = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + CODE_TTL_SEC * 1000).toISOString();

  const { error } = await supabaseAdmin.from('mcp_oauth_authorization_codes').insert({
    code_hash: hashToken(code),
    user_id: params.userId,
    client_id: params.clientId,
    redirect_uri: normalizeRedirectUri(params.redirectUri),
    scopes: params.scopes,
    code_challenge: params.codeChallenge,
    code_challenge_method: params.codeChallengeMethod,
    expires_at: expiresAt,
  });

  if (error) {
    logOAuthStoreError('store_authorization_code', error, { clientId: params.clientId });
    throw new Error(`authorization_code_store_failed:${oauthStoreErrorCode(error)}`);
  }

  return code;
}

export function buildAuthorizationRedirect(
  redirectUri: string,
  code: string,
  state?: string
): string {
  const url = new URL(redirectUri);
  url.searchParams.set('code', code);
  if (state) url.searchParams.set('state', state);
  return url.toString();
}

async function consumeAuthorizationCode(params: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<{ userId: string; scopes: string[]; clientId: string } | null> {
  const codeHash = hashToken(params.code);
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_authorization_codes')
    .select('*')
    .eq('code_hash', codeHash)
    .is('consumed_at', null)
    .maybeSingle();

  if (error || !data) return null;
  if (data.client_id !== params.clientId) return null;
  if (data.redirect_uri !== normalizeRedirectUri(params.redirectUri)) return null;
  if (new Date(data.expires_at).getTime() <= Date.now()) return null;
  if (!verifyPkceS256(params.codeVerifier, data.code_challenge)) return null;

  await supabaseAdmin
    .from('mcp_oauth_authorization_codes')
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', data.id);

  return {
    userId: data.user_id,
    scopes: data.scopes ?? ['memory:read'],
    clientId: data.client_id,
  };
}

async function issueRefreshToken(params: {
  userId: string;
  clientId: string;
  scopes: string[];
}): Promise<string> {
  const refreshToken = generateOpaqueToken(48);
  const expiresAt = new Date(
    Date.now() + 30 * 24 * 60 * 60 * 1000
  ).toISOString();

  const { error } = await supabaseAdmin.from('mcp_oauth_refresh_tokens').insert({
    token_hash: hashToken(refreshToken),
    user_id: params.userId,
    client_id: params.clientId,
    scopes: params.scopes,
    expires_at: expiresAt,
  });

  if (error) {
    logOAuthStoreError('store_refresh_token', error, { clientId: params.clientId });
    throw new Error(`refresh_token_store_failed:${oauthStoreErrorCode(error)}`);
  }
  return refreshToken;
}

export async function exchangeAuthorizationCode(params: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<TokenResponse | null> {
  const consumed = await consumeAuthorizationCode(params);
  if (!consumed) return null;

  const { token, expiresIn } = signMcpAccessToken({
    sub: consumed.userId,
    clientId: consumed.clientId,
    scopes: consumed.scopes,
  });

  const refreshToken = await issueRefreshToken({
    userId: consumed.userId,
    clientId: consumed.clientId,
    scopes: consumed.scopes,
  });

  return {
    access_token: token,
    token_type: 'Bearer',
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope: scopesToString(consumed.scopes),
  };
}

export async function exchangeRefreshToken(params: {
  refreshToken: string;
  clientId: string;
}): Promise<TokenResponse | null> {
  const tokenHash = hashToken(params.refreshToken);
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_refresh_tokens')
    .select('*')
    .eq('token_hash', tokenHash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error || !data) return null;
  if (data.client_id !== params.clientId) return null;
  if (new Date(data.expires_at).getTime() <= Date.now()) return null;

  const { token, expiresIn } = signMcpAccessToken({
    sub: data.user_id,
    clientId: data.client_id,
    scopes: data.scopes ?? ['memory:read'],
  });

  return {
    access_token: token,
    token_type: 'Bearer',
    expires_in: expiresIn,
    scope: scopesToString(data.scopes ?? ['memory:read']),
  };
}

export async function registerOAuthClient(params: {
  clientName: string;
  redirectUris: string[];
  clientType?: 'public' | 'confidential';
}): Promise<{ client_id: string; client_secret?: string; client_id_issued_at: number }> {
  const clientId = `mcp_${generateOpaqueToken(12)}`;
  const clientSecret = params.clientType === 'confidential' ? generateOpaqueToken(24) : undefined;

  const { error } = await supabaseAdmin.from('mcp_oauth_clients').insert({
    client_id: clientId,
    client_name: params.clientName,
    client_type: params.clientType ?? 'public',
    redirect_uris: params.redirectUris,
    allowed_scopes: ['memory:read', 'memory:write', 'entity:write', 'hivemind:read', 'hivemind:write'],
    metadata: clientSecret ? { client_secret: clientSecret } : {},
  });

  if (error) {
    logOAuthStoreError('register_oauth_client', error, { clientName: params.clientName });
    throw new Error(`client_registration_failed:${oauthStoreErrorCode(error)}`);
  }

  return {
    client_id: clientId,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
  };
}

export async function approvePendingAuthorization(params: {
  pendingToken: string;
  userId: string;
}): Promise<{ redirectUrl: string } | { error: string }> {
  const pending = parsePendingAuthorizeToken(params.pendingToken);
  if (!pending) return { error: 'invalid_pending_token' };

  const client = await getOAuthClient(pending.clientId);
  if (!client) return { error: 'invalid_client' };

  const validation = validateAuthorizeRequest(client, pending);
  if (!validation.ok) return { error: validation.error };

  const code = await issueAuthorizationCode({
    userId: params.userId,
    clientId: pending.clientId,
    redirectUri: pending.redirectUri,
    scopes: validation.scopes,
    codeChallenge: pending.codeChallenge,
    codeChallengeMethod: pending.codeChallengeMethod,
  });

  return {
    redirectUrl: buildAuthorizationRedirect(pending.redirectUri, code, pending.state),
  };
}

// ── Revocation (RFC 7009) + Connected Apps (audit P1-4 / P2-1) ─────────────
//
// Refresh tokens are rows, so revoking one is an UPDATE. Access tokens are
// stateless JWTs, so revoking one writes a denylist row in
// mcp_oauth_token_revocations that the MCP auth path checks:
//   * token_hash row  -> that exact access token is dead.
//   * token_hash null -> grant revocation: access tokens for
//     (user_id, client_id) issued at or before revoked_before are dead.
// Grant revocation also revokes every live refresh token for the grant, so
// the client cannot mint fresh access tokens afterwards. Re-authorizing
// afterwards works: new tokens are issued after revoked_before.

const REVOCATIONS_TABLE = 'mcp_oauth_token_revocations';
/** Grant-revocation rows must outlive every access token they cover. */
const GRANT_REVOCATION_RETENTION_MS = 24 * 60 * 60 * 1000;

function isMissingTableError(error: PostgrestErrorLike | null | undefined): boolean {
  // PGRST205 = table absent from PostgREST schema cache; 42P01 = undefined_table.
  return error?.code === 'PGRST205' || error?.code === '42P01';
}

async function insertRevocationRow(row: {
  userId: string;
  clientId: string;
  tokenHash: string | null;
  expiresAt: Date;
}): Promise<void> {
  const { error } = await supabaseAdmin.from(REVOCATIONS_TABLE).insert({
    user_id: row.userId,
    client_id: row.clientId,
    token_hash: row.tokenHash,
    revoked_before: new Date().toISOString(),
    expires_at: row.expiresAt.toISOString(),
  });
  // Duplicate token_hash = already revoked; RFC 7009 wants success either way.
  if (error && error.code !== '23505') {
    logOAuthStoreError('insert_token_revocation', error, { clientId: row.clientId });
    throw new Error(`token_revocation_failed:${oauthStoreErrorCode(error)}`);
  }
}

/**
 * RFC 7009 token revocation. Unknown/invalid tokens are a silent success
 * (the RFC forbids leaking whether a token existed). `clientId`, when
 * supplied, must match the token's grant — a client cannot revoke another
 * client's tokens.
 */
export async function revokeOAuthToken(params: {
  token: string;
  tokenTypeHint?: string;
  clientId?: string;
}): Promise<void> {
  const token = params.token.trim();
  if (!token) return;

  const tryAccessToken = async (): Promise<boolean> => {
    const verified = verifyMcpAccessToken(token);
    if (!verified) return false;
    if (params.clientId && params.clientId !== verified.clientId) return true;
    await insertRevocationRow({
      userId: verified.sub,
      clientId: verified.clientId,
      tokenHash: hashToken(token),
      expiresAt: new Date(verified.exp * 1000),
    });
    return true;
  };

  const tryRefreshToken = async (): Promise<boolean> => {
    const { data, error } = await supabaseAdmin
      .from('mcp_oauth_refresh_tokens')
      .select('id, user_id, client_id, revoked_at')
      .eq('token_hash', hashToken(token))
      .maybeSingle();
    if (error || !data) return false;
    if (params.clientId && params.clientId !== data.client_id) return true;
    if (!data.revoked_at) {
      const { error: updateError } = await supabaseAdmin
        .from('mcp_oauth_refresh_tokens')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', data.id);
      if (updateError) {
        logOAuthStoreError('revoke_refresh_token', updateError, { clientId: data.client_id });
        throw new Error(`token_revocation_failed:${oauthStoreErrorCode(updateError)}`);
      }
    }
    return true;
  };

  // token_type_hint is advisory (RFC 7009 §2.1): try the hinted kind first,
  // then the other.
  const order =
    params.tokenTypeHint === 'refresh_token'
      ? [tryRefreshToken, tryAccessToken]
      : [tryAccessToken, tryRefreshToken];
  for (const attempt of order) {
    if (await attempt()) return;
  }
}

/**
 * Denylist check for the MCP auth path. Fails closed on store errors —
 * except a missing revocations table (migration not yet applied), which
 * logs loudly and lets the token through so deploying code before the
 * migration cannot lock out every connected agent.
 */
export async function isAccessTokenRevoked(params: {
  token: string;
  userId: string;
  clientId: string;
  issuedAtSec: number | null;
}): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from(REVOCATIONS_TABLE)
    .select('token_hash, revoked_before')
    .eq('user_id', params.userId)
    .eq('client_id', params.clientId)
    .gt('expires_at', new Date().toISOString());

  if (error) {
    if (isMissingTableError(error)) {
      logger.warn(
        { postgrestCode: error.code },
        'MCP revocations table missing — apply migration 20261219192430; access-token revocation not enforced'
      );
      return false;
    }
    logOAuthStoreError('check_token_revocation', error, { clientId: params.clientId });
    return true;
  }

  const tokenHash = hashToken(params.token);
  for (const row of data ?? []) {
    if (row.token_hash) {
      if (row.token_hash === tokenHash) return true;
    } else if (params.issuedAtSec !== null) {
      // Grant revocation covers tokens issued at or before the instant.
      if (params.issuedAtSec * 1000 <= new Date(row.revoked_before).getTime()) return true;
    } else {
      // No iat to compare: a grant revocation must still win.
      return true;
    }
  }
  return false;
}

export type ConnectedApp = {
  clientId: string;
  clientName: string;
  scopes: string[];
  /** Earliest live grant (refresh token) creation for this client. */
  grantedAt: string;
  /** Latest live grant activity we can see (newest refresh token). */
  lastGrantedAt: string;
  /**
   * Most recent MCP tool call by this client for this user, from
   * mcp_tool_audit_log. Null when the client has never called a tool
   * (or the audit log is unavailable — last-used is best-effort and
   * must never break the connected-apps list).
   */
  lastUsedAt: string | null;
  activeSessions: number;
};

/**
 * Connected Apps list for a user: one entry per client with a live
 * (unrevoked, unexpired) refresh-token grant. This is the surface that
 * confirms an agent connection actually landed.
 */
export async function listConnectedApps(userId: string): Promise<ConnectedApp[]> {
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_refresh_tokens')
    .select('client_id, scopes, created_at, expires_at')
    .eq('user_id', userId)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });

  if (error) {
    logOAuthStoreError('list_connected_apps', error, {});
    throw new Error(`connected_apps_failed:${oauthStoreErrorCode(error)}`);
  }

  const byClient = new Map<string, ConnectedApp>();
  for (const row of data ?? []) {
    const existing = byClient.get(row.client_id);
    if (existing) {
      existing.activeSessions += 1;
      existing.lastGrantedAt = row.created_at;
      for (const scope of row.scopes ?? []) {
        if (!existing.scopes.includes(scope)) existing.scopes.push(scope);
      }
    } else {
      byClient.set(row.client_id, {
        clientId: row.client_id,
        clientName: row.client_id,
        scopes: [...(row.scopes ?? [])],
        grantedAt: row.created_at,
        lastGrantedAt: row.created_at,
        lastUsedAt: null,
        activeSessions: 1,
      });
    }
  }

  // Resolve display names; a deleted/revoked client row keeps its id.
  // Last-used comes from the MCP tool audit log (one row per tool call);
  // it is best-effort, so any failure leaves lastUsedAt null.
  await Promise.all(
    [...byClient.values()].map(async (app) => {
      const client = await getOAuthClient(app.clientId).catch(() => null);
      if (client?.clientName) app.clientName = client.clientName;

      try {
        const { data: auditRows, error: auditError } = await supabaseAdmin
          .from('mcp_tool_audit_log')
          .select('created_at')
          .eq('user_id', userId)
          .eq('client_id', app.clientId)
          .order('created_at', { ascending: false })
          .limit(1);
        if (!auditError && auditRows?.[0]?.created_at) {
          app.lastUsedAt = auditRows[0].created_at;
        }
      } catch {
        // Audit log missing/unreachable: connected list still renders.
      }
    })
  );

  return [...byClient.values()].sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
}

/**
 * Revoke a whole grant (Connected Apps button): every live refresh token
 * for (user, client) dies, and already-issued access tokens are denylisted
 * via a grant-revocation row. Returns how many refresh tokens were revoked.
 */
export async function revokeConnectedApp(params: {
  userId: string;
  clientId: string;
}): Promise<{ revokedSessions: number }> {
  const now = new Date();
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_refresh_tokens')
    .update({ revoked_at: now.toISOString() })
    .eq('user_id', params.userId)
    .eq('client_id', params.clientId)
    .is('revoked_at', null)
    .select('id');

  if (error) {
    logOAuthStoreError('revoke_connected_app', error, { clientId: params.clientId });
    throw new Error(`connected_app_revoke_failed:${oauthStoreErrorCode(error)}`);
  }

  await insertRevocationRow({
    userId: params.userId,
    clientId: params.clientId,
    tokenHash: null,
    expiresAt: new Date(now.getTime() + GRANT_REVOCATION_RETENTION_MS),
  });

  return { revokedSessions: data?.length ?? 0 };
}

export type McpAuditEntry = {
  clientId: string;
  clientName: string;
  toolName: string;
  status: string;
  createdAt: string;
};

/**
 * Audit log for the signed-in user: newest MCP tool calls by connected
 * AIs, so "which AI read/wrote my lore, and when" is visible in the UI.
 * Best-effort like lastUsedAt — a missing/unreachable audit table returns
 * an empty list instead of breaking the privacy panel. Input contents are
 * never returned (only a hash is stored); this is who/what/when only.
 */
export async function listMcpAuditLog(userId: string, limit = 30): Promise<McpAuditEntry[]> {
  const capped = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100);
  try {
    const { data, error } = await supabaseAdmin
      .from('mcp_tool_audit_log')
      .select('client_id, tool_name, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(capped);
    if (error || !data) return [];

    const names = new Map<string, string>();
    await Promise.all(
      [...new Set(data.map((row) => row.client_id))].map(async (clientId) => {
        const client = await getOAuthClient(clientId).catch(() => null);
        names.set(clientId, client?.clientName ?? clientId);
      })
    );

    return data.map((row) => ({
      clientId: row.client_id,
      clientName: names.get(row.client_id) ?? row.client_id,
      toolName: row.tool_name,
      status: row.status,
      createdAt: row.created_at,
    }));
  } catch {
    return [];
  }
}
