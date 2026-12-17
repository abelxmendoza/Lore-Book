import { describe, expect, it } from 'vitest';
import {
  connectPathFromLoginSearch,
  denyRedirectUrl,
  describeAppDestination,
  isSafeAppRedirect,
  readPendingConnection,
} from './mcpConnect';

const consent = 'https://api.example.test/oauth/consent?pending=a.b.c';

describe('mcpConnect', () => {
  it('keeps only the pending token from returnTo', () => {
    expect(connectPathFromLoginSearch(`?returnTo=${encodeURIComponent(consent)}`)).toBe('/connect?pending=a.b.c');
  });

  it.each(['', '?returnTo=nope', '?returnTo=https%3A%2F%2Fevil.test%2Fhome'])('ignores %s', (search) => {
    expect(connectPathFromLoginSearch(search)).toBeNull();
  });

  it.each([
    ['https://claude.ai/api/callback', true],
    ['http://localhost:52198/callback', true],
    ['cursor://oauth/callback', true],
    ['http://evil.test/callback', false],
    ['javascript:alert(1)', false],
    ['data:text/html,x', false],
    ['nope', false],
  ])('checks redirect %s', (url, safe) => {
    expect(isSafeAppRedirect(url)).toBe(safe);
  });

  it('names the real destination', () => {
    expect(describeAppDestination('https://claude.ai/cb')).toBe('claude.ai');
    expect(describeAppDestination('http://127.0.0.1:9/cb')).toBe('An app on this computer');
    expect(describeAppDestination('cursor://cb')).toBe('The cursor app');
  });

  it('returns null for an unreadable token and passes state back on cancel', () => {
    expect(readPendingConnection('garbage')).toBeNull();
    expect(denyRedirectUrl({ redirectUri: 'https://claude.ai/cb', scopes: [], state: 's' })).toBe(
      'https://claude.ai/cb?error=access_denied&state=s',
    );
  });
});
