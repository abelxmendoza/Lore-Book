import { fetchJson } from '../lib/api';

export type ConnectedApp = {
  clientId: string;
  clientName: string;
  scopes: string[];
  grantedAt: string;
  lastGrantedAt: string;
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
