/**
 * Helpers for the MCP OAuth consent flow.
 *
 * The consent screen must live on the web origin (lorebookai.com): the
 * Supabase session lives in that origin's localStorage, so a consent page
 * served from the API origin can never read it (cross-origin storage).
 * The authorize endpoint therefore redirects to /oauth/consent here, and
 * approval posts the signed `pending` token to the API with the session
 * bearer token attached by fetchJson.
 */

export interface PendingConsentDisplay {
  clientId: string;
  scopes: string[];
  redirectUri: string;
  state: string | null;
  expiresAt: number | null;
}

export const CONSENT_SCOPE_DESCRIPTIONS: Record<string, string> = {
  'memory:read': 'Read your lore — characters, journal entries, relationships, and timeline',
  'memory:write': 'Write new lore — store stories and memories to your graph',
  'entity:write': 'Correct your lore — apply renames, classifications, and date fixes',
  'memory:admin': 'Administrative access to your memory graph',
  'hivemind:read': 'Read your Hivemind — where your AI agents left off, shared agent memories, milestones',
  'hivemind:write': 'Write to your Hivemind — save checkpoints, agent memories, and milestones',
};

/**
 * Decode the pending-authorize payload for DISPLAY ONLY. The signature
 * is verified server-side on approve; nothing here is trusted for the grant.
 *
 * The server's pending token is NOT a JWT: signPendingAuthorize issues
 * `<base64url(payload)>.<base64url(hmac)>` — two parts, payload first.
 * (Assuming the three-part JWT shape here made every real consent link
 * render "missing or invalid" while fabricated three-part test tokens
 * passed.) A three-part token is still accepted, payload in the middle,
 * matching readPendingConnection in mcpConnect.ts.
 */
export function decodePendingConsent(pending: string): PendingConsentDisplay | null {
  const parts = pending.split('.');
  if (parts.length !== 2 && parts.length !== 3) return null;
  const encoded = parts.length === 3 ? parts[1] : parts[0];
  try {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    const scope = typeof payload.scope === 'string' ? payload.scope : '';
    return {
      clientId: typeof payload.client_id === 'string' ? payload.client_id : '',
      scopes: scope.split(/\s+/).filter(Boolean),
      redirectUri: typeof payload.redirect_uri === 'string' ? payload.redirect_uri : '',
      state: typeof payload.state === 'string' ? payload.state : null,
      expiresAt: typeof payload.exp === 'number' ? payload.exp * 1000 : null,
    };
  } catch {
    return null;
  }
}

/**
 * Map a legacy /login?returnTo=... value to an in-app path. The authorize
 * endpoint used to send users to /login?returnTo=<api-origin>/oauth/consent
 * and Login ignored the parameter entirely, dropping the consent flow on
 * /home. Accept only same-origin paths and our own consent URL (rewritten
 * to the web consent route); anything else returns null (open-redirect guard).
 */
export function consentReturnPathFromReturnTo(returnTo: string | null): string | null {
  if (!returnTo) return null;
  if (returnTo.startsWith('/') && !returnTo.startsWith('//')) return returnTo;
  try {
    const url = new URL(returnTo);
    if (url.pathname === '/oauth/consent') {
      const pending = url.searchParams.get('pending');
      if (pending) return `/oauth/consent?pending=${encodeURIComponent(pending)}`;
    }
  } catch {
    return null;
  }
  return null;
}
