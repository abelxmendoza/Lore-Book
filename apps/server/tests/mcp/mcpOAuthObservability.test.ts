import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { logger } from '../../src/logger';
import {
  getOAuthStatus,
  oauthErrorBody,
  recordOAuthEvent,
  resetOAuthObservabilityForTests,
} from '../../src/mcp/oauth/mcpOAuthObservability';

describe('mcpOAuthObservability', () => {
  beforeEach(() => {
    resetOAuthObservabilityForTests();
    vi.clearAllMocks();
  });

  it('records last success per step for the status surface', () => {
    recordOAuthEvent({ step: 'register', outcome: 'success', clientId: 'mcp_abc' });
    recordOAuthEvent({ step: 'authorize', outcome: 'success', clientId: 'mcp_abc' });

    const status = getOAuthStatus();
    expect(status.status).toBe('ok');
    expect(status.lastSuccess.register).toMatchObject({
      step: 'register',
      outcome: 'success',
      clientId: 'mcp_abc',
      errorCode: null,
    });
    expect(status.lastSuccess.authorize?.clientId).toBe('mcp_abc');
    expect(status.lastSuccess.token).toBeNull();
    expect(status.errorCounts).toEqual({});
  });

  it('counts errors by code and keeps recent events newest-first', () => {
    recordOAuthEvent({
      step: 'authorize',
      outcome: 'error',
      clientId: 'mcp_abc',
      errorCode: 'invalid_client',
    });
    recordOAuthEvent({
      step: 'approve',
      outcome: 'error',
      clientId: 'mcp_abc',
      errorCode: 'invalid_pending_token',
    });
    recordOAuthEvent({
      step: 'authorize',
      outcome: 'error',
      clientId: 'mcp_xyz',
      errorCode: 'invalid_client',
    });

    const status = getOAuthStatus();
    expect(status.errorCounts).toEqual({ invalid_client: 2, invalid_pending_token: 1 });
    expect(status.recentEvents[0]).toMatchObject({ step: 'authorize', clientId: 'mcp_xyz' });
    expect(status.lastSuccess.authorize).toBeNull();
  });

  it('logs structured allowlisted fields and nothing else', () => {
    recordOAuthEvent({
      step: 'token',
      outcome: 'success',
      clientId: 'mcp_abc',
      grantType: 'authorization_code',
      scopes: ['memory:read'],
    });

    expect(logger.info).toHaveBeenCalledTimes(1);
    const [fields] = (logger.info as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(fields).toMatchObject({
      oauthEvent: true,
      step: 'token',
      outcome: 'success',
      clientId: 'mcp_abc',
      grantType: 'authorization_code',
      scopes: ['memory:read'],
    });
    // No credential-shaped fields ever reach the log line.
    for (const key of Object.keys(fields)) {
      expect(key).not.toMatch(/token(?!$)|secret|code(?!$)|password|pending/i);
    }
    expect(fields).not.toHaveProperty('access_token');
    expect(fields).not.toHaveProperty('refresh_token');
    expect(fields).not.toHaveProperty('code');
  });

  it('bounds client ids and tolerates missing ones', () => {
    const long = 'x'.repeat(500);
    const record = recordOAuthEvent({ step: 'revoke', outcome: 'success', clientId: long });
    expect(record.clientId).toHaveLength(128);

    const anon = recordOAuthEvent({
      step: 'register',
      outcome: 'error',
      errorCode: 'invalid_redirect_uri',
    });
    expect(anon.clientId).toBeNull();
  });

  it('builds uniform error bodies with human descriptions', () => {
    expect(oauthErrorBody('invalid_grant')).toEqual({
      error: 'invalid_grant',
      error_description: expect.stringContaining('invalid, expired, or already used'),
    });
    expect(oauthErrorBody('invalid_request', 'token parameter required')).toEqual({
      error: 'invalid_request',
      error_description: 'token parameter required',
    });
    expect(oauthErrorBody('some_new_code')).toEqual({
      error: 'some_new_code',
      error_description: 'some_new_code',
    });
  });
});
