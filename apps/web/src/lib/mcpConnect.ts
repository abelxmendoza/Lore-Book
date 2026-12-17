/**
 * Connecting an outside AI over OAuth. The API sends people to
 * `/login?returnTo=<api>/oauth/consent?pending=<signed request>`. The signed-in
 * session only exists on this origin, so approval happens on `/connect` here.
 */
export const CONNECT_PATH = '/connect';

export type PendingConnection = {
  redirectUri: string;
  scopes: string[];
  state?: string;
  expiresAt?: number;
};

/**
 * Turn a login `returnTo` into our own approval page. Only the pending token is
 * carried over, never the URL, so this cannot be used as an open redirect.
 */
export function connectPathFromLoginSearch(search: string): string | null {
  const returnTo = new URLSearchParams(search).get('returnTo');
  if (!returnTo) return null;
  try {
    const url = new URL(returnTo);
    const pending = url.searchParams.get('pending');
    if (!url.pathname.endsWith('/oauth/consent') || !pending) return null;
    return `${CONNECT_PATH}?pending=${encodeURIComponent(pending)}`;
  } catch {
    return null;
  }
}

/**
 * Read the request for display. The signature is checked by the API when the
 * same token is approved, so an altered token can never be granted.
 */
export function readPendingConnection(token: string): PendingConnection | null {
  try {
    const parts = token.split('.');
    const part = parts.length === 3 ? parts[1] : parts[0];
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof payload.redirect_uri !== 'string') return null;
    return {
      redirectUri: payload.redirect_uri,
      scopes: String(payload.scope ?? '').split(/\s+/).filter(Boolean),
      state: typeof payload.state === 'string' ? payload.state : undefined,
      expiresAt: typeof payload.exp === 'number' ? payload.exp * 1000 : undefined,
    };
  } catch {
    return null;
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const UNSAFE_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'file:', 'about:']);

/** Apps register their own redirect address, so never navigate to a script URL. */
export function isSafeAppRedirect(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname);
    return !UNSAFE_SCHEMES.has(url.protocol);
  } catch {
    return false;
  }
}

/** Where access is going, in words. App-supplied names can lie; this cannot. */
export function describeAppDestination(redirectUri: string): string {
  const url = new URL(redirectUri);
  if (LOOPBACK_HOSTS.has(url.hostname)) return 'An app on this computer';
  return url.protocol === 'https:' ? url.hostname : `The ${url.protocol.slice(0, -1)} app`;
}

/** Standard OAuth "the person said no" redirect. */
export function denyRedirectUrl({ redirectUri, state }: PendingConnection): string {
  const url = new URL(redirectUri);
  url.searchParams.set('error', 'access_denied');
  if (state) url.searchParams.set('state', state);
  return url.toString();
}
