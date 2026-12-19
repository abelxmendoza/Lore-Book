import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
vi.mock('../../lib/api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../hooks/useShouldUseMockData', () => ({ useShouldUseMockData: () => false }));

import { X_SYNC_TIMEOUT_MS, XConnectionPanel } from './XConnectionPanel';

const status = (lastSyncAt: string | null) => ({
  connected: true,
  username: 'marcus',
  providerUserId: '1',
  scopes: ['tweet.read'],
  expiresAt: null,
  lastSyncAt,
  status: 'connected',
});

let lastSyncAt: string | null = null;

beforeEach(() => {
  lastSyncAt = null;
  fetchJson.mockReset();
  fetchJson.mockImplementation(async (url: string) => {
    if (url === '/api/integrations/x/status') return status(lastSyncAt);
    if (url.startsWith('/api/entries')) return { entries: [] };
    if (url === '/api/integrations/x/callback-url') return { redirectUri: 'https://api.test/cb' };
    if (url === '/api/integrations/x/sync') {
      lastSyncAt = '2026-12-19T08:03:41.000Z';
      throw new Error('Request timed out');
    }
    return {};
  });
});

describe('XConnectionPanel sync', () => {
  it('waits minutes, not the default 30s, for a sync', async () => {
    render(<XConnectionPanel />);
    await userEvent.click(await screen.findByRole('button', { name: /sync latest posts/i }));
    await waitFor(() =>
      expect(fetchJson).toHaveBeenCalledWith(
        '/api/integrations/x/sync',
        expect.objectContaining({ method: 'POST' }),
        { timeoutMs: X_SYNC_TIMEOUT_MS }
      )
    );
    expect(X_SYNC_TIMEOUT_MS).toBeGreaterThanOrEqual(3 * 60_000);
  });

  it('refreshes the card after a failed request, so a sync that finished anyway shows up', async () => {
    render(<XConnectionPanel />);
    await userEvent.click(await screen.findByRole('button', { name: /sync latest posts/i }));
    await waitFor(() => expect(screen.queryByText('Never')).not.toBeInTheDocument());
    const statusCalls = fetchJson.mock.calls.filter(([u]) => u === '/api/integrations/x/status');
    expect(statusCalls.length).toBeGreaterThanOrEqual(2);
  });
});
