import { Router } from 'express';

import { config } from '../config';
import { logger } from '../logger';
import { authMiddleware } from '../middleware/auth';
import type { AuthenticatedRequest } from '../middleware/auth';
import { mcpOAuthLimit } from '../middleware/apiProtection';
import { asyncHandler } from '../utils/asyncHandler';

import {
  approvePendingAuthorization,
  createPendingAuthorizeToken,
  exchangeAuthorizationCode,
  exchangeRefreshToken,
  getOAuthClient,
  listConnectedApps,
  listMcpAuditLog,
  parsePendingAuthorizeToken,
  registerOAuthClient,
  revokeConnectedApp,
  revokeOAuthToken,
  validateAuthorizeRequest,
} from '../mcp/oauth/mcpOAuthService';
import {
  buildOAuthAuthorizationServerMetadata,
  buildOpenIdConfigurationMetadata,
  mcpPublicOrigin,
  mcpResourceMetadataPath,
} from '../mcp/oauth/mcpOAuthMetadata';
import {
  getOAuthStatus,
  oauthErrorBody,
  recordOAuthEvent,
  type OAuthStep,
} from '../mcp/oauth/mcpOAuthObservability';
import { parseScopeString, scopesToString } from '../mcp/oauth/mcpOAuthConstants';

export const mcpOAuthRouter = Router();

/**
 * Serialize a value for safe embedding inside an inline <script>. JSON.stringify
 * alone does not escape `</script>` or U+2028/2029, so reflected input could
 * break out of the script context (XSS). Escape the dangerous characters.
 */
function jsonForScript(value: unknown): string {
  return JSON.stringify(value ?? '')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Human-readable description per OAuth scope, for the consent page.
 *  The page must name the access actually being granted — it previously
 *  said "read access" while the grant could include both write scopes. */
const SCOPE_DESCRIPTIONS: Record<string, string> = {
  'memory:read': 'Read your lore — characters, journal entries, relationships, and timeline',
  'memory:write': 'Write new lore — store stories and memories to your graph',
  'entity:write': 'Correct your lore — apply renames, classifications, and date fixes',
  'memory:admin': 'Administrative access to your memory graph',
  'hivemind:read': 'Read your Hivemind — where your AI agents left off, shared agent memories, milestones',
  'hivemind:write': 'Write to your Hivemind — save checkpoints, agent memories, and milestones',
};

function consentScopeListHtml(scopes: string[] | null): string {
  if (!scopes || scopes.length === 0) {
    return '<p>This app is requesting access to your personal memory graph (characters, journal entries, relationships). Depending on the permissions it asked for, that can include reading your lore, writing new lore, and applying corrections — only approve if you trust this app with that access.</p>';
  }
  const items = scopes
    .map((scope) => `<li><strong>${escapeHtml(scope)}</strong> — ${escapeHtml(SCOPE_DESCRIPTIONS[scope] ?? 'Access to your personal memory graph')}</li>`)
    .join('');
  return `<p>This app is requesting the following access to your personal memory graph:</p><ul>${items}</ul>`;
}

function requestBaseUrl(req: import('express').Request): string {
  if (config.mcpOAuthIssuer) return config.mcpOAuthIssuer.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost';
  return `${proto}://${host}`;
}

function oauthError(res: import('express').Response, error: string, description?: string, status = 400) {
  res.status(status).json(oauthErrorBody(error, description));
}

/**
 * Record the failed step, then send the uniform error body. Every OAuth
 * failure goes through here so /oauth/status and the logs can answer
 * "where did that connect attempt stop?" — the 2026-12-18 failure left
 * no trace because only server_error paths were logged.
 */
function oauthFail(
  res: import('express').Response,
  step: OAuthStep,
  clientId: string | null | undefined,
  error: string,
  status = 400,
  description?: string
) {
  recordOAuthEvent({ step, outcome: 'error', clientId, errorCode: error });
  oauthError(res, error, description, status);
}

mcpOAuthRouter.get('/.well-known/oauth-authorization-server', mcpOAuthLimit, (req, res) => {
  res.json(buildOAuthAuthorizationServerMetadata(requestBaseUrl(req)));
});

mcpOAuthRouter.get(
  [mcpResourceMetadataPath(), '/.well-known/oauth-protected-resource'],
  mcpOAuthLimit,
  (req, res) => {
    const baseUrl = requestBaseUrl(req);
    res.json({
      resource: `${mcpPublicOrigin(baseUrl)}/mcp`,
      authorization_servers: [buildOAuthAuthorizationServerMetadata(baseUrl).issuer],
      scopes_supported: ['memory:read', 'memory:write', 'entity:write'],
      bearer_methods_supported: ['header'],
    });
  }
);

mcpOAuthRouter.get('/.well-known/openid-configuration', mcpOAuthLimit, (req, res) => {
  res.json(buildOpenIdConfigurationMetadata(requestBaseUrl(req)));
});

mcpOAuthRouter.get('/oauth/jwks', mcpOAuthLimit, (_req, res) => {
  res.json({ keys: [] });
});

/**
 * OAuth flow status: last successful event per step, error counts by
 * code, recent step outcomes. Counts/timestamps/client ids only — no
 * personal data, no credentials. Exists so a failed connect attempt is
 * diagnosable after the fact instead of leaving no trace.
 */
mcpOAuthRouter.get('/oauth/status', mcpOAuthLimit, (_req, res) => {
  res.json(getOAuthStatus());
});

mcpOAuthRouter.get('/oauth/authorize', mcpOAuthLimit, async (req, res) => {
  try {
    const clientId = String(req.query.client_id ?? '');
    const redirectUri = String(req.query.redirect_uri ?? '');
    const responseType = String(req.query.response_type ?? 'code');
    const scope = String(req.query.scope ?? 'memory:read');
    const state = req.query.state ? String(req.query.state) : undefined;
    const codeChallenge = String(req.query.code_challenge ?? '');
    const codeChallengeMethod = String(req.query.code_challenge_method ?? 'S256');

    if (responseType !== 'code') {
      oauthFail(res, 'authorize', clientId, 'unsupported_response_type');
      return;
    }

    const client = await getOAuthClient(clientId);
    if (!client) {
      oauthFail(res, 'authorize', clientId, 'invalid_client', 401);
      return;
    }

    const validation = validateAuthorizeRequest(client, {
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod,
    });

    if (!validation.ok) {
      oauthFail(res, 'authorize', clientId, validation.error);
      return;
    }

    const pending = createPendingAuthorizeToken({
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod,
      scopes: validation.scopes,
    });

    // Consent must happen on the WEB origin: the Supabase session lives in
    // that origin's localStorage, so a consent page on this API origin can
    // never read it (cross-origin storage) and approval always failed
    // "Not signed in". The web /oauth/consent route handles sign-in itself
    // and returns here via the pending token. (The old flow redirected to
    // /login?returnTo=<api>/oauth/consent, and Login ignored returnTo, so
    // users landed on /home and the connection silently never happened.)
    const consentUrl = config.mcpWebAppUrl
      ? `${config.mcpWebAppUrl.replace(/\/$/, '')}/oauth/consent?pending=${encodeURIComponent(pending)}`
      : `${requestBaseUrl(req)}/oauth/consent?pending=${encodeURIComponent(pending)}`;

    recordOAuthEvent({
      step: 'authorize',
      outcome: 'success',
      clientId,
      scopes: validation.scopes,
    });
    res.redirect(302, consentUrl);
  } catch (error) {
    logger.error({ error }, 'OAuth authorize failed');
    oauthFail(
      res,
      'authorize',
      String(req.query.client_id ?? ''),
      'server_error',
      500
    );
  }
});

mcpOAuthRouter.get('/oauth/consent', mcpOAuthLimit, async (req, res) => {
  const pending = String(req.query.pending ?? '');
  // Legacy/bookmarked API-origin consent links: hand off to the web-origin
  // consent screen, the only place the signed-in session is readable.
  if (config.mcpWebAppUrl && pending) {
    res.redirect(
      302,
      `${config.mcpWebAppUrl.replace(/\/$/, '')}/oauth/consent?pending=${encodeURIComponent(pending)}`
    );
    return;
  }
  const webApproveUrl = `${requestBaseUrl(req)}/api/mcp/oauth/approve`;

  // The pending token is signed and carries the exact scopes that will be
  // granted, so the consent page can name them instead of understating
  // the grant as "read access".
  const parsedPending = pending ? parsePendingAuthorizeToken(pending) : null;
  const scopeListHtml = consentScopeListHtml(parsedPending ? parsedPending.scopes : null);
  let clientNameHtml = '';
  if (parsedPending?.clientId) {
    const client = await getOAuthClient(parsedPending.clientId).catch(() => null);
    const displayName = client?.clientName || parsedPending.clientId;
    clientNameHtml = `<p>App: <strong>${escapeHtml(displayName)}</strong></p>`;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Authorize LoreBook MCP</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1rem; }
    button { background: #111; color: #fff; border: 0; padding: 0.75rem 1.25rem; border-radius: 8px; cursor: pointer; }
    p { color: #444; line-height: 1.5; }
  </style>
</head>
<body>
  <h1>Connect LoreBook to this app</h1>
  ${clientNameHtml}
  ${scopeListHtml}
  <p>Sign in to LoreBook, then approve the connection.</p>
  <button id="approve">Approve connection</button>
  <p id="status"></p>
  <script>
    const pending = ${jsonForScript(pending)};
    const approveUrl = ${jsonForScript(webApproveUrl)};
    document.getElementById('approve').onclick = async () => {
      const status = document.getElementById('status');
      status.textContent = 'Waiting for LoreBook session…';
      const token = localStorage.getItem('sb-access-token') || sessionStorage.getItem('supabase.auth.token');
      let accessToken = null;
      try {
        if (token) {
          const parsed = JSON.parse(token);
          accessToken = parsed?.access_token || parsed?.currentSession?.access_token;
        }
      } catch (_) {}
      if (!accessToken) {
        status.textContent = 'Not signed in. Complete login in LoreBook, then return here and try again.';
        return;
      }
      const resp = await fetch(approveUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify({ pending }),
      });
      const body = await resp.json();
      if (!resp.ok) {
        status.textContent =
          body.error_description || body.error || 'Approval failed. Please try again.';
        return;
      }
      status.textContent = 'Approved — returning to the app…';
      window.location.href = body.redirectUrl;
    };
  </script>
</body>
</html>`);
});

mcpOAuthRouter.post('/oauth/token', mcpOAuthLimit, async (req, res) => {
  try {
    const grantType = String(req.body?.grant_type ?? '');
    const clientId = String(req.body?.client_id ?? '');

    if (grantType === 'authorization_code') {
      const result = await exchangeAuthorizationCode({
        code: String(req.body?.code ?? ''),
        clientId,
        redirectUri: String(req.body?.redirect_uri ?? ''),
        codeVerifier: String(req.body?.code_verifier ?? ''),
      });
      if (!result) {
        oauthFail(res, 'token', clientId, 'invalid_grant');
        return;
      }
      recordOAuthEvent({ step: 'token', outcome: 'success', clientId, grantType });
      res.json(result);
      return;
    }

    if (grantType === 'refresh_token') {
      const result = await exchangeRefreshToken({
        refreshToken: String(req.body?.refresh_token ?? ''),
        clientId,
      });
      if (!result) {
        oauthFail(res, 'token', clientId, 'invalid_grant');
        return;
      }
      recordOAuthEvent({ step: 'token', outcome: 'success', clientId, grantType });
      res.json(result);
      return;
    }

    oauthFail(res, 'token', clientId, 'unsupported_grant_type');
  } catch (error) {
    // Store-write failures from the service layer carry the PostgREST
    // error code in the thrown message; log it verbatim (see /oauth/register).
    logger.error(
      { error, errorMessage: error instanceof Error ? error.message : String(error) },
      'OAuth token exchange failed'
    );
    oauthFail(res, 'token', String(req.body?.client_id ?? ''), 'server_error', 500);
  }
});

mcpOAuthRouter.post('/oauth/register', mcpOAuthLimit, async (req, res) => {
  try {
    const clientName = String(req.body?.client_name ?? 'MCP Client');
    const redirectUris = Array.isArray(req.body?.redirect_uris)
      ? req.body.redirect_uris.map(String)
      : [];
    if (!redirectUris.length) {
      oauthFail(res, 'register', null, 'invalid_redirect_uri');
      return;
    }

    const registered = await registerOAuthClient({
      clientName,
      redirectUris,
      clientType: req.body?.token_endpoint_auth_method === 'client_secret_post' ? 'confidential' : 'public',
    });

    // RFC 7591: echo the granted scope in the registration response.
    const grantedScope = scopesToString(
      parseScopeString(typeof req.body?.scope === 'string' ? req.body.scope : undefined)
    );
    recordOAuthEvent({
      step: 'register',
      outcome: 'success',
      clientId: registered.client_id,
      scopes: grantedScope ? grantedScope.split(' ') : null,
    });
    res.status(201).json({
      ...registered,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: registered.client_secret ? 'client_secret_post' : 'none',
      scope: grantedScope,
    });
  } catch (error) {
    // The service layer embeds the PostgREST error code in the thrown
    // message (e.g. client_registration_failed:PGRST205); log the message
    // verbatim so the failure is diagnosable from server logs. The HTTP
    // response stays a generic server_error — no internals leak to clients.
    logger.error(
      { error, errorMessage: error instanceof Error ? error.message : String(error) },
      'OAuth client registration failed'
    );
    oauthFail(res, 'register', null, 'server_error', 500);
  }
});

/**
 * RFC 7009 token revocation. Advertised in the authorization-server
 * metadata since launch; implemented now (audit P1-4). Always 200 for a
 * well-formed request — including unknown tokens — so the endpoint does
 * not leak whether a token existed.
 */
mcpOAuthRouter.post('/oauth/revoke', mcpOAuthLimit, async (req, res) => {
  try {
    const token = String(req.body?.token ?? '');
    if (!token) {
      oauthFail(
        res,
        'revoke',
        req.body?.client_id ? String(req.body.client_id) : null,
        'invalid_request',
        400,
        'token parameter required'
      );
      return;
    }
    await revokeOAuthToken({
      token,
      tokenTypeHint: req.body?.token_type_hint ? String(req.body.token_type_hint) : undefined,
      clientId: req.body?.client_id ? String(req.body.client_id) : undefined,
    });
    recordOAuthEvent({
      step: 'revoke',
      outcome: 'success',
      clientId: req.body?.client_id ? String(req.body.client_id) : null,
    });
    res.status(200).json({});
  } catch (error) {
    logger.error(
      { error, errorMessage: error instanceof Error ? error.message : String(error) },
      'OAuth token revocation failed'
    );
    oauthFail(
      res,
      'revoke',
      req.body?.client_id ? String(req.body.client_id) : null,
      'server_error',
      500
    );
  }
});

export const mcpOAuthApproveRouter = Router();

mcpOAuthApproveRouter.post(
  '/approve',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pending = String(req.body?.pending ?? '');
    if (!pending) {
      oauthFail(res, 'approve', null, 'invalid_request', 400, 'pending token required');
      return;
    }

    const result = await approvePendingAuthorization({
      pendingToken: pending,
      userId: req.user!.id,
    });

    if ('error' in result) {
      const parsed = parsePendingAuthorizeToken(pending);
      oauthFail(res, 'approve', parsed?.clientId ?? null, result.error);
      return;
    }

    const parsed = parsePendingAuthorizeToken(pending);
    recordOAuthEvent({
      step: 'approve',
      outcome: 'success',
      clientId: parsed?.clientId ?? null,
      scopes: parsed?.scopes ?? null,
    });
    res.json({ redirectUrl: result.redirectUrl });
  })
);

/**
 * Connected Apps (audit P2-1): the signed-in user's view of which agent
 * clients hold a live grant, with what scopes, since when — and the
 * revoke button. Mounted under /api/mcp/oauth alongside /approve, behind
 * the same Supabase-session auth.
 */
mcpOAuthApproveRouter.get(
  '/connected-apps',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const apps = await listConnectedApps(req.user!.id);
    res.json({ apps });
  })
);

mcpOAuthApproveRouter.post(
  '/connected-apps/:clientId/revoke',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const clientId = String(req.params.clientId ?? '');
    if (!clientId) {
      res.status(400).json({ error: 'clientId required' });
      return;
    }
    const result = await revokeConnectedApp({ userId: req.user!.id, clientId });
    res.json({ revoked: true, clientId, revokedSessions: result.revokedSessions });
  })
);

/**
 * Audit log: which connected AI read/wrote this user's lore, and when.
 * Same auth and mount as /connected-apps; who/what/when only, never the
 * lore content itself.
 */
mcpOAuthApproveRouter.get(
  '/audit-log',
  authMiddleware,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const limit = Number(req.query.limit ?? 30);
    const entries = await listMcpAuditLog(req.user!.id, Number.isFinite(limit) ? limit : 30);
    res.json({ entries });
  })
);
