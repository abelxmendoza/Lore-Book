import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock('../lib/api', () => ({ fetchJson }));
vi.mock('../lib/supabase', () => ({
  useAuth: () => ({ user: { email: 'jamie@example.com' }, loading: false }),
}));

import OAuthConsent from './OAuthConsent';

// Server-issued shape: `<base64url(payload)>.<base64url(hmac)>`, two parts.
const pending = `${btoa(JSON.stringify({ client_id: 'c', scope: 'memory:read', redirect_uri: 'http://localhost:5000/callback' })).replace(/=+$/, '')}.c2ln`;
const assign = vi.fn();

async function approve(redirectUrl: string) {
  fetchJson.mockResolvedValue({ redirectUrl });
  render(
    <MemoryRouter initialEntries={[`/oauth/consent?pending=${pending}`]}>
      <OAuthConsent />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Approve connection' }));
  await waitFor(() => expect(fetchJson).toHaveBeenCalled());
}

describe('OAuthConsent', () => {
  beforeEach(() => vi.stubGlobal('location', { ...window.location, assign }));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['http://localhost:5000/callback?code=x', 'https://app.example.com/callback?code=x'])(
    'returns to %s after approval',
    async (url) => {
      await approve(url);
      await waitFor(() => expect(assign).toHaveBeenCalledWith(url));
    }
  );

  it.each(['javascript:alert(1)', 'http://evil.example.com/callback'])('refuses %s', async (url) => {
    await approve(url);
    expect(await screen.findByText('Approval returned an invalid redirect.')).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('surfaces approval failures visibly instead of silently doing nothing', async () => {
    fetchJson.mockRejectedValue(
      new Error('This connection link is invalid or has expired. Start the connection again.')
    );
    render(
      <MemoryRouter initialEntries={[`/oauth/consent?pending=${pending}`]}>
        <OAuthConsent />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve connection' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired');
    expect(assign).not.toHaveBeenCalled();
    // Button re-enables so the user can retry.
    expect(screen.getByRole('button', { name: 'Approve connection' })).toBeEnabled();
  });
});
