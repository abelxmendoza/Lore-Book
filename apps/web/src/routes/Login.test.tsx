import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from './Login';

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string },
  signInWithOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  signInWithPassword: vi.fn(),
  startGuestSession: vi.fn(),
  setUseMockData: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      signInWithOtp: mocks.signInWithOtp,
      signInWithOAuth: mocks.signInWithOAuth,
      signInWithPassword: mocks.signInWithPassword,
    },
  },
  useAuth: () => ({ user: mocks.user }),
}));

vi.mock('../contexts/GuestContext', () => ({
  useGuest: () => ({ startGuestSession: mocks.startGuestSession }),
}));

vi.mock('../contexts/MockDataContext', () => ({
  useMockData: () => ({ setUseMockData: mocks.setUseMockData }),
}));

function loginTree() {
  return (
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/home" element={<div>Home page</div>} />
        <Route path="/timeline" element={<div>Timeline page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function switchToPasswordMode() {
  fireEvent.click(screen.getByRole('button', { name: 'Password' }));
}

describe('Login email modes', () => {
  beforeEach(() => {
    mocks.user = null;
    window.sessionStorage.clear();
    mocks.signInWithOtp.mockResolvedValue({ data: {}, error: null });
    mocks.signInWithOAuth.mockResolvedValue({ data: {}, error: null });
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: { user: { id: 'jamie' } }, user: { id: 'jamie' } },
      error: null,
    });
  });

  it('defaults to magic link, with Google and Demo/Guest intact and no password field', () => {
    render(loginTree());

    expect(screen.getByRole('button', { name: 'Magic link' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole('button', { name: /Continue with email/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Demo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Guest (blank)' })).toBeTruthy();
  });

  it('magic link sign-in still sends a link and shows the sent state', async () => {
    render(loginTree());

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jamie@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Continue with email/ }));

    await waitFor(() => expect(screen.getByText('Check your inbox')).toBeTruthy());
    expect(mocks.signInWithOtp).toHaveBeenCalledWith({
      email: 'jamie@example.com',
      options: { emailRedirectTo: `${window.location.origin}/` },
    });
    expect(mocks.signInWithPassword).not.toHaveBeenCalled();
  });

  it('password mode shows the password field with honest copy and keeps the other doors', () => {
    render(loginTree());
    switchToPasswordMode();

    expect(screen.getByRole('button', { name: 'Password' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Password')).toHaveAttribute(
      'autocomplete',
      'current-password'
    );
    expect(screen.getByText(/accounts with a password set/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Continue with email/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Demo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Guest (blank)' })).toBeTruthy();

    // Sign in stays disabled until both fields are filled.
    const signIn = screen.getByRole('button', { name: /Sign in/ });
    expect(signIn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jamie@example.com' },
    });
    expect(signIn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'hunter2' },
    });
    expect(signIn).not.toBeDisabled();

    // Switching back restores the magic-link form and drops the password.
    fireEvent.click(screen.getByRole('button', { name: 'Magic link' }));
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole('button', { name: /Continue with email/ })).toBeTruthy();
  });

  it('password sign-in calls signInWithPassword exactly and routes via the auth user', async () => {
    window.sessionStorage.setItem('lk_auth_return', '/timeline');
    const { rerender } = render(loginTree());
    switchToPasswordMode();

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jamie@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: ' hunter2 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/ }));

    await waitFor(() =>
      expect(mocks.signInWithPassword).toHaveBeenCalledWith({
        email: 'jamie@example.com',
        // The password is sent exactly as typed, spaces included.
        password: ' hunter2 ',
      })
    );
    // Still on the login page in its loading state until the session sync
    // sets the user — the same trigger magic-link/Google sign-in routes on.
    expect(screen.getByText(/Signing in/)).toBeTruthy();

    mocks.user = { id: 'jamie' };
    rerender(loginTree());
    await waitFor(() => expect(screen.getByText('Timeline page')).toBeTruthy());
  });

  it('invalid credentials show human copy, never the raw backend string', async () => {
    mocks.signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: Object.assign(new Error('Invalid login credentials'), {
        code: 'invalid_credentials',
      }),
    });
    render(loginTree());
    switchToPasswordMode();

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jamie@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'wrong-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/ }));

    await waitFor(() => expect(screen.getByText(/do not match an account/)).toBeTruthy());
    expect(screen.queryByText(/Invalid login credentials/)).toBeNull();
    // The form is usable again after the failure.
    expect(screen.getByRole('button', { name: /Sign in/ })).not.toBeDisabled();
  });

  it('a magic-link rate-limit cooldown does not block password sign-in', async () => {
    mocks.signInWithOtp.mockResolvedValue({
      data: {},
      error: new Error('email rate limit exceeded'),
    });
    render(loginTree());

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'jamie@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Continue with email/ }));

    await waitFor(() => expect(screen.getByText(/Try again in/)).toBeTruthy());
    expect(screen.queryByText(/email rate limit exceeded/)).toBeNull();

    switchToPasswordMode();
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'hunter2' },
    });
    expect(screen.getByRole('button', { name: /Sign in/ })).not.toBeDisabled();
  });

  it('Google sign-in remains available from password mode', async () => {
    render(loginTree());
    switchToPasswordMode();

    fireEvent.click(screen.getByRole('button', { name: /Continue with Google/ }));

    await waitFor(() =>
      expect(mocks.signInWithOAuth).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'google' })
      )
    );
  });
});
