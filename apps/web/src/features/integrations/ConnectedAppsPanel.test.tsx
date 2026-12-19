import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConnectedApp } from '../../api/connectedApps';

const fetchConnectedApps = vi.fn<() => Promise<ConnectedApp[]>>();
const revokeConnectedApp = vi.fn<(clientId: string) => Promise<{ revokedSessions: number }>>();

vi.mock('../../api/connectedApps', () => ({
  fetchConnectedApps: () => fetchConnectedApps(),
  revokeConnectedApp: (clientId: string) => revokeConnectedApp(clientId),
}));

import { ConnectedAppsPanel } from './ConnectedAppsPanel';

// Same shape GET /api/mcp/oauth/connected-apps returns (listConnectedApps
// in apps/server/src/mcp/oauth/mcpOAuthService.ts).
const APP: ConnectedApp = {
  clientId: 'mcp_testclient',
  clientName: 'Test Agent',
  scopes: ['memory:read', 'memory:write', 'entity:write'],
  grantedAt: '2026-12-18T06:12:06.000Z',
  lastGrantedAt: '2026-12-18T06:12:06.000Z',
  lastUsedAt: '2026-12-18T06:20:00.000Z',
  activeSessions: 1,
};

beforeEach(() => {
  fetchConnectedApps.mockReset();
  revokeConnectedApp.mockReset();
});

describe('ConnectedAppsPanel', () => {
  it('lists a connected app with scopes, connected date, and last used', async () => {
    fetchConnectedApps.mockResolvedValue([APP]);
    render(<ConnectedAppsPanel />);

    expect(await screen.findByText('Test Agent')).toBeInTheDocument();
    expect(screen.getByText('Read lore')).toBeInTheDocument();
    expect(screen.getByText('Write lore')).toBeInTheDocument();
    expect(screen.getByText('Correct lore')).toBeInTheDocument();
    expect(screen.getByText(/Connected Dec 1[78], 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Last used Dec 1[78], 2026/)).toBeInTheDocument();
  });

  it('says "Not used yet" when the client has never called a tool', async () => {
    fetchConnectedApps.mockResolvedValue([{ ...APP, lastUsedAt: null }]);
    render(<ConnectedAppsPanel />);

    expect(await screen.findByText(/Not used yet/)).toBeInTheDocument();
  });

  it('revokes only after confirmation and removes the app', async () => {
    fetchConnectedApps.mockResolvedValue([APP]);
    revokeConnectedApp.mockResolvedValue({ revokedSessions: 1 });
    const user = userEvent.setup();
    render(<ConnectedAppsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    expect(revokeConnectedApp).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Confirm revoke/ }));
    await waitFor(() => expect(screen.queryByText('Test Agent')).not.toBeInTheDocument());
    expect(revokeConnectedApp).toHaveBeenCalledWith('mcp_testclient');
  });

  it('explains the empty state', async () => {
    fetchConnectedApps.mockResolvedValue([]);
    render(<ConnectedAppsPanel />);

    expect(await screen.findByText(/No AI apps connected yet/)).toBeInTheDocument();
  });
});
