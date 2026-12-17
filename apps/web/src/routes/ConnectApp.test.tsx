import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { consumeAuthReturnPath } from '../lib/authReturnPath';
import ConnectApp from './ConnectApp';

const auth = vi.hoisted(() => ({ user: null as { email: string } | null, loading: false }));
const approveConnection = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ useAuth: () => auth }));
vi.mock('../api/connectedApps', () => ({ approveConnection }));

const token = (over: Record<string, unknown> = {}) =>
  `h.${btoa(JSON.stringify({
    redirect_uri: 'http://localhost:5000/callback',
    scope: 'memory:read memory:write',
    state: 'xyz',
    exp: Date.now() / 1000 + 600,
    ...over,
  }))}.s`;

const leaveTo = vi.fn();
function open(pending: string) {
  render(
    <MemoryRouter initialEntries={[`/connect?pending=${encodeURIComponent(pending)}`]}>
      <Routes>
        <Route path="/connect" element={<ConnectApp leaveTo={leaveTo} />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ConnectApp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    auth.user = { email: 'jamie@example.test' };
    auth.loading = false;
  });

  it('shows the destination, account, and access, then approves', async () => {
    approveConnection.mockResolvedValue({ redirectUrl: 'http://localhost:5000/callback?code=c' });
    const pending = token();
    open(pending);
    expect(screen.getByText('An app on this computer')).toBeInTheDocument();
    expect(screen.getByText('jamie@example.test')).toBeInTheDocument();
    expect(screen.getByText(/Add new stories/)).toBeInTheDocument();
    expect(approveConnection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledWith('http://localhost:5000/callback?code=c'));
    expect(approveConnection).toHaveBeenCalledWith(pending);
  });

  it('cancels without granting access', () => {
    open(token());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(approveConnection).not.toHaveBeenCalled();
    expect(leaveTo).toHaveBeenCalledWith('http://localhost:5000/callback?error=access_denied&state=xyz');
  });

  it('never follows an unsafe redirect from the API', async () => {
    approveConnection.mockResolvedValue({ redirectUrl: 'javascript:alert(1)' });
    open(token());
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(leaveTo).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', token({ exp: 1 })],
    ['script redirect', token({ redirect_uri: 'javascript:alert(1)' })],
    ['garbage', 'nope'],
  ])('refuses a request that is %s', (_name, pending) => {
    open(pending);
    expect(screen.getByRole('heading', { name: /expired/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('sends signed-out people to login and remembers the request', () => {
    auth.user = null;
    const pending = token();
    open(pending);
    expect(screen.getByText('login page')).toBeInTheDocument();
    expect(consumeAuthReturnPath()).toBe(`/connect?pending=${encodeURIComponent(pending)}`);
  });
});
