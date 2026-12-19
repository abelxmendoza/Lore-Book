import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory PostgREST-ish fake: tables of row objects, chainable
// select/insert/update with eq/is/gt/order filters. Enough to exercise
// revocation + connected-apps logic without a database.
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {
  mcp_oauth_clients: [],
  mcp_oauth_refresh_tokens: [],
  mcp_oauth_token_revocations: [],
  mcp_tool_audit_log: [],
};
let revocationsTableMissing = false;

function makeQuery(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  let mode: 'select' | 'insert' | 'update' = 'select';
  let payload: Row = {};
  let orderBy: string | null = null;
  let orderAscending = true;
  let limitCount: number | null = null;

  const run = () => {
    if (table === 'mcp_oauth_token_revocations' && revocationsTableMissing) {
      return { data: null, error: { code: 'PGRST205', message: 'table missing' } };
    }
    const rows = tables[table] ?? (tables[table] = []);
    if (mode === 'insert') {
      if (
        payload.token_hash &&
        rows.some((r) => r.token_hash === payload.token_hash)
      ) {
        return { data: null, error: { code: '23505', message: 'duplicate' } };
      }
      rows.push({ id: `row-${rows.length + 1}`, ...payload });
      return { data: null, error: null };
    }
    const matched = rows.filter((r) => filters.every((f) => f(r)));
    if (mode === 'update') {
      for (const row of matched) Object.assign(row, payload);
      return { data: matched, error: null };
    }
    const sorted = orderBy
      ? [...matched].sort((a, b) =>
          orderAscending
            ? String(a[orderBy!]).localeCompare(String(b[orderBy!]))
            : String(b[orderBy!]).localeCompare(String(a[orderBy!]))
        )
      : matched;
    return { data: limitCount === null ? sorted : sorted.slice(0, limitCount), error: null };
  };

  const query: Record<string, unknown> = {
    select: () => query,
    insert: (row: Row) => {
      mode = 'insert';
      payload = row;
      return query;
    },
    update: (row: Row) => {
      mode = 'update';
      payload = row;
      return query;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return query;
    },
    is: (col: string, val: unknown) => {
      filters.push((r) => (r[col] ?? null) === val);
      return query;
    },
    gt: (col: string, val: string) => {
      filters.push((r) => String(r[col]) > val);
      return query;
    },
    order: (col: string, opts?: { ascending?: boolean }) => {
      orderBy = col;
      orderAscending = opts?.ascending ?? true;
      return query;
    },
    limit: (count: number) => {
      limitCount = count;
      return query;
    },
    maybeSingle: async () => {
      const { data, error } = run();
      return { data: Array.isArray(data) ? (data[0] ?? null) : data, error };
    },
    then: (resolve: (v: unknown) => void) => resolve(run()),
  };
  return query;
}

vi.mock('../../src/services/supabaseClient', () => ({
  supabaseAdmin: { from: (table: string) => makeQuery(table) },
  isSupabaseConfigured: false,
}));

vi.mock('../../src/config', () => ({
  config: {
    mcpOAuthIssuer: 'https://api.lorebook.test',
    mcpResourceAudience: 'mcp.lorebookai.com',
    mcpOAuthJwtSecret: 'test-oauth-secret-32-chars-minimum!!',
    mcpOAuthAccessTokenTtlSec: 900,
  },
}));

import { hashToken, signMcpAccessToken } from '../../src/mcp/oauth/mcpOAuthJwt';
import {
  isAccessTokenRevoked,
  listConnectedApps,
  revokeConnectedApp,
  revokeOAuthToken,
} from '../../src/mcp/oauth/mcpOAuthService';

const USER = '11111111-1111-1111-1111-111111111111';
const CLIENT = 'mcp_testclient';

function seedRefreshToken(overrides: Row = {}): string {
  const raw = `refresh-${Math.random().toString(36).slice(2)}`;
  tables.mcp_oauth_refresh_tokens.push({
    id: `rt-${tables.mcp_oauth_refresh_tokens.length + 1}`,
    token_hash: hashToken(raw),
    user_id: USER,
    client_id: CLIENT,
    scopes: ['memory:read', 'memory:write'],
    expires_at: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
    revoked_at: null,
    created_at: new Date().toISOString(),
    ...overrides,
  });
  return raw;
}

function seedClient() {
  tables.mcp_oauth_clients.push({
    client_id: CLIENT,
    client_name: 'Test Agent',
    client_type: 'public',
    redirect_uris: ['https://example.com/callback'],
    allowed_scopes: ['memory:read', 'memory:write'],
    metadata: {},
    revoked_at: null,
  });
}

function seedAuditRow(createdAt: string, overrides: Row = {}) {
  // Same shape auditMcpToolCall inserts into mcp_tool_audit_log.
  tables.mcp_tool_audit_log.push({
    id: `audit-${tables.mcp_tool_audit_log.length + 1}`,
    user_id: USER,
    client_id: CLIENT,
    tool_name: 'search_memories',
    tool_version: '1',
    request_id: `req-${tables.mcp_tool_audit_log.length + 1}`,
    input_hash: 'a'.repeat(64),
    output_artifact_ids: [],
    status: 'ok',
    error_code: null,
    latency_ms: 42,
    ip_hash: null,
    created_at: createdAt,
    ...overrides,
  });
}

beforeEach(() => {
  for (const key of Object.keys(tables)) tables[key] = [];
  revocationsTableMissing = false;
});

describe('revokeOAuthToken (RFC 7009)', () => {
  it('revokes a refresh token by value', async () => {
    const raw = seedRefreshToken();
    await revokeOAuthToken({ token: raw, tokenTypeHint: 'refresh_token', clientId: CLIENT });
    expect(tables.mcp_oauth_refresh_tokens[0].revoked_at).toBeTruthy();
  });

  it('revokes an access token via the denylist', async () => {
    const { token } = signMcpAccessToken({ sub: USER, clientId: CLIENT, scopes: ['memory:read'] });
    await revokeOAuthToken({ token, clientId: CLIENT });
    expect(tables.mcp_oauth_token_revocations).toHaveLength(1);
    await expect(
      isAccessTokenRevoked({ token, userId: USER, clientId: CLIENT, issuedAtSec: null })
    ).resolves.toBe(true);
  });

  it('is a silent success for unknown tokens', async () => {
    await expect(revokeOAuthToken({ token: 'not-a-real-token' })).resolves.toBeUndefined();
    expect(tables.mcp_oauth_token_revocations).toHaveLength(0);
  });

  it('does not let one client revoke another client\'s refresh token', async () => {
    const raw = seedRefreshToken();
    await revokeOAuthToken({ token: raw, clientId: 'mcp_someone_else' });
    expect(tables.mcp_oauth_refresh_tokens[0].revoked_at).toBeNull();
  });
});

describe('connected apps', () => {
  it('lists live grants grouped by client with display name and scopes', async () => {
    seedClient();
    seedRefreshToken();
    seedRefreshToken({ scopes: ['memory:read', 'entity:write'] });
    seedRefreshToken({ revoked_at: new Date().toISOString() });

    const apps = await listConnectedApps(USER);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      clientId: CLIENT,
      clientName: 'Test Agent',
      activeSessions: 2,
    });
    expect(apps[0].scopes.sort()).toEqual(['entity:write', 'memory:read', 'memory:write']);
    expect(apps[0].lastUsedAt).toBeNull();
  });

  it('reports last-used from the newest MCP tool audit row for that client', async () => {
    seedClient();
    seedRefreshToken();
    seedAuditRow('2026-12-17T10:00:00.000Z');
    seedAuditRow('2026-12-18T22:15:00.000Z');
    // Newer rows for another client / another user must not leak in.
    seedAuditRow('2026-12-18T23:00:00.000Z', { client_id: 'mcp_someone_else' });
    seedAuditRow('2026-12-18T23:30:00.000Z', {
      user_id: '22222222-2222-2222-2222-222222222222',
    });

    const apps = await listConnectedApps(USER);
    expect(apps).toHaveLength(1);
    expect(apps[0].lastUsedAt).toBe('2026-12-18T22:15:00.000Z');
  });

  it('revoking a grant kills refresh tokens and already-issued access tokens', async () => {
    seedClient();
    seedRefreshToken();
    seedRefreshToken();
    const { token } = signMcpAccessToken({ sub: USER, clientId: CLIENT, scopes: ['memory:read'] });
    const issuedAtSec = Math.floor(Date.now() / 1000) - 60;

    const result = await revokeConnectedApp({ userId: USER, clientId: CLIENT });
    expect(result.revokedSessions).toBe(2);
    expect(tables.mcp_oauth_refresh_tokens.every((r) => r.revoked_at)).toBe(true);
    await expect(listConnectedApps(USER)).resolves.toEqual([]);
    await expect(
      isAccessTokenRevoked({ token, userId: USER, clientId: CLIENT, issuedAtSec })
    ).resolves.toBe(true);
  });

  it('access tokens issued after a grant revocation (reconnect) are not revoked', async () => {
    await revokeConnectedApp({ userId: USER, clientId: CLIENT });
    const futureIat = Math.floor(Date.now() / 1000) + 3600;
    await expect(
      isAccessTokenRevoked({
        token: 'whatever',
        userId: USER,
        clientId: CLIENT,
        issuedAtSec: futureIat,
      })
    ).resolves.toBe(false);
  });

  it('missing revocations table does not lock out access tokens (pre-migration deploy)', async () => {
    revocationsTableMissing = true;
    await expect(
      isAccessTokenRevoked({ token: 'x', userId: USER, clientId: CLIENT, issuedAtSec: 1 })
    ).resolves.toBe(false);
  });
});
