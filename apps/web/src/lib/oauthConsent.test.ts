import { describe, expect, it } from 'vitest';
import { consentReturnPathFromReturnTo, decodePendingConsent } from './oauthConsent';

function encode(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The exact shape the server issues (signPendingAuthorize in
 * apps/server/src/mcp/oauth/mcpOAuthJwt.ts): two parts,
 * `<base64url(payload)>.<base64url(hmac)>`, no JWT header. Fabricating a
 * three-part JWT here is what let the consent page ship rejecting every
 * real connection link as "missing or invalid".
 */
function pendingToken(payload: Record<string, unknown>): string {
  return `${encode(payload)}.c2lnbmF0dXJl`;
}

describe('decodePendingConsent', () => {
  it('decodes scopes and client for display', () => {
    const token = pendingToken({
      client_id: 'mcp_abc',
      scope: 'memory:read memory:write entity:write',
      redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback',
      state: 'xyz',
      exp: 1797493000,
    });
    expect(decodePendingConsent(token)).toEqual({
      clientId: 'mcp_abc',
      scopes: ['memory:read', 'memory:write', 'entity:write'],
      redirectUri: 'https://agent.meta.ai/api/hatch/oauth/callback',
      state: 'xyz',
      expiresAt: 1797493000000,
    });
  });

  it('rejects malformed tokens', () => {
    expect(decodePendingConsent('nope')).toBeNull();
    expect(decodePendingConsent('a.b')).toBeNull();
    expect(decodePendingConsent('a.b.c')).toBeNull();
    expect(decodePendingConsent('a.b.c.d')).toBeNull();
  });

  it('still decodes a three-part token with the payload in the middle', () => {
    const token = `${encode({ alg: 'HS256' })}.${encode({
      client_id: 'mcp_abc',
      scope: 'memory:read',
      redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback',
    })}.signature`;
    expect(decodePendingConsent(token)?.scopes).toEqual(['memory:read']);
  });
});

describe('consentReturnPathFromReturnTo', () => {
  it('rewrites the legacy API-origin consent URL to the web consent route', () => {
    expect(
      consentReturnPathFromReturnTo(
        'https://lore-book-production.up.railway.app/oauth/consent?pending=tok123'
      )
    ).toBe('/oauth/consent?pending=tok123');
  });

  it('accepts same-origin paths', () => {
    expect(consentReturnPathFromReturnTo('/oauth/consent?pending=tok123')).toBe(
      '/oauth/consent?pending=tok123'
    );
  });

  it('rejects external and protocol-relative URLs (open-redirect guard)', () => {
    expect(consentReturnPathFromReturnTo('https://evil.example/phish')).toBeNull();
    expect(consentReturnPathFromReturnTo('//evil.example/phish')).toBeNull();
    expect(consentReturnPathFromReturnTo(null)).toBeNull();
    expect(consentReturnPathFromReturnTo('not a url')).toBeNull();
  });
});
