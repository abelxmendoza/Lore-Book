import { fetchJson } from '../lib/api';

export type ConnectedApp = {
  clientId: string;
  clientName: string;
  scopes: string[];
  grantedAt: string;
  lastGrantedAt: string;
  /** Newest MCP tool call by this client; null if it has never called one. */
  lastUsedAt: string | null;
  activeSessions: number;
};

/** Agent clients (Muse, ChatGPT, …) holding a live MCP OAuth grant. */
export async function fetchConnectedApps(): Promise<ConnectedApp[]> {
  const data = await fetchJson<{ apps: ConnectedApp[] }>('/api/mcp/oauth/connected-apps', undefined, {
    cache: false,
  });
  return data.apps ?? [];
}

/** Revoke a client's whole grant: refresh tokens die, access tokens denylisted. */
export async function revokeConnectedApp(
  clientId: string
): Promise<{ revokedSessions: number }> {
  return fetchJson<{ revokedSessions: number }>(
    `/api/mcp/oauth/connected-apps/${encodeURIComponent(clientId)}/revoke`,
    { method: 'POST' },
    { cache: false }
  );
}

/** Approve an AI's pending connection request for the signed-in account. */
export async function approveConnection(pending: string): Promise<{ redirectUrl: string }> {
  return fetchJson<{ redirectUrl: string }>(
    '/api/mcp/oauth/approve',
    { method: 'POST', body: JSON.stringify({ pending }) },
    { cache: false }
  );
}

export type McpAuditEntry = {
  clientId: string;
  clientName: string;
  toolName: string;
  status: string;
  createdAt: string;
};

/** Newest MCP tool calls by connected AIs for this account (audit log). */
export async function fetchMcpAuditLog(limit = 30): Promise<McpAuditEntry[]> {
  const data = await fetchJson<{ entries: McpAuditEntry[] }>(
    `/api/mcp/oauth/audit-log?limit=${encodeURIComponent(String(limit))}`,
    undefined,
    { cache: false }
  );
  return data.entries ?? [];
}
