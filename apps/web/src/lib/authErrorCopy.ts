// Human copy for auth errors. Raw backend strings (Supabase messages, error
// codes) must never reach the login UI — they read as dead ends with no
// recovery path (observed 2026-12-22: "email rate limit exceeded").

export interface AuthErrorCopy {
  message: string;
  /** Seconds to disable resend, when retrying immediately cannot help. */
  retryAfterSeconds?: number;
}

const RATE_LIMIT: AuthErrorCopy = {
  message:
    'Too many sign-in links have been sent recently, so new ones are paused for about an hour. ' +
    'Check your inbox and spam folder for an earlier link — the most recent one may still work. ' +
    'If none does, wait a bit and request a fresh link, or continue with Google.',
  retryAfterSeconds: 300,
};

const EXPIRED_LINK: AuthErrorCopy = {
  message:
    'That sign-in link has expired or was already used. Links are short-lived for your security — ' +
    'enter your email below to get a fresh one.',
};

const INVALID_EMAIL: AuthErrorCopy = {
  message: 'That email address does not look valid. Check it and try again.',
};

const NETWORK: AuthErrorCopy = {
  message:
    'We could not reach the sign-in service. Check your connection and try again in a moment.',
  retryAfterSeconds: 15,
};

const GENERIC: AuthErrorCopy = {
  message:
    'Something went wrong sending your sign-in link. Wait a moment and try again, ' +
    'or continue with Google.',
  retryAfterSeconds: 15,
};

/** Which sign-in method failed — copy must name the right recovery path. */
export type AuthErrorContext = 'magic-link' | 'password';

const PASSWORD_RATE_LIMIT: AuthErrorCopy = {
  message:
    'Too many sign-in attempts, so password sign-in is paused for a bit. ' +
    'Wait a few minutes and try again, or continue with a magic link or Google.',
  retryAfterSeconds: 300,
};

const INVALID_CREDENTIALS: AuthErrorCopy = {
  message:
    'That email and password do not match an account. Check both and try again. ' +
    'Password sign-in only works for accounts with a password set — if you usually ' +
    'use a magic link or Google, switch back to one of those.',
};

const EMAIL_NOT_CONFIRMED: AuthErrorCopy = {
  message:
    'That account has not confirmed its email address yet, so password sign-in ' +
    'cannot finish. Use a magic link to sign in instead.',
};

const GENERIC_PASSWORD: AuthErrorCopy = {
  message:
    'Something went wrong signing you in with your password. Wait a moment and ' +
    'try again, or continue with a magic link or Google.',
  retryAfterSeconds: 15,
};

/** Map any auth error (message, code, or thrown value) to human copy. */
export function authErrorCopy(
  error: unknown,
  context: AuthErrorContext = 'magic-link'
): AuthErrorCopy {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ((error as { message?: string; code?: string } | null)?.message ??
          (error as { code?: string } | null)?.code ??
          '');
  // Supabase errors carry both a message and a code; check both so a
  // generic message cannot hide a specific code (e.g. invalid_credentials).
  const code = (error as { code?: string } | null)?.code ?? '';
  const text = `${raw} ${code}`.toLowerCase();

  if (
    text.includes('invalid login credentials') ||
    text.includes('invalid_credentials')
  ) {
    return INVALID_CREDENTIALS;
  }
  if (text.includes('email not confirmed') || text.includes('email_not_confirmed')) {
    return EMAIL_NOT_CONFIRMED;
  }
  if (
    text.includes('rate limit') ||
    text.includes('too many requests') ||
    text.includes('over_email_send_rate_limit') ||
    text.includes('over_request_rate_limit')
  ) {
    return context === 'password' ? PASSWORD_RATE_LIMIT : RATE_LIMIT;
  }
  if (
    text.includes('otp_expired') ||
    text.includes('expired') ||
    text.includes('invalid or has expired') ||
    text.includes('access_denied')
  ) {
    return EXPIRED_LINK;
  }
  if (text.includes('invalid email') || text.includes('unable to validate email')) {
    return INVALID_EMAIL;
  }
  if (
    text.includes('fetch') ||
    text.includes('network') ||
    text.includes('failed to fetch')
  ) {
    return NETWORK;
  }
  if (text.includes('provider is not enabled') || text.includes('unsupported provider')) {
    return { message: 'Google sign-in is not available right now. Use your email instead.' };
  }
  return context === 'password' ? GENERIC_PASSWORD : GENERIC;
}

/**
 * Copy for auth error params Supabase appends to the redirect URL
 * (?error=access_denied&error_code=otp_expired&...), or null when absent.
 */
export function authErrorCopyFromUrl(search: string, hash = ''): AuthErrorCopy | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const code = params.get('error_code') ?? hashParams.get('error_code');
  const error = params.get('error') ?? hashParams.get('error');
  if (!code && !error) return null;
  return authErrorCopy(code ?? error ?? '');
}
