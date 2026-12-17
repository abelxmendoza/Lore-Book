import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock('../lib/api', () => ({ fetchJson }));
vi.mock('../lib/supabase', () => ({
  useAuth: () => ({ user: { email: 'jamie@example.com' }, loading: false }),
}));

import OAuthConsent from './OAuthConsent';

const pending = `h.${btoa(JSON.stringify({ client_id: 'c', scope: 'memory:read', redirect_uri: 'http://localhost:5000/callback' }))}.s`;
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
});
