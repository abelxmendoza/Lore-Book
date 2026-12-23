import { describe, expect, it } from 'vitest';
import { authErrorCopy, authErrorCopyFromUrl } from './authErrorCopy';

describe('authErrorCopy', () => {
  it('maps the raw rate-limit string to guidance with a resend cooldown', () => {
    const copy = authErrorCopy(new Error('email rate limit exceeded'));
    expect(copy.message).not.toContain('rate limit exceeded');
    expect(copy.message).toMatch(/about an hour/);
    expect(copy.message).toMatch(/spam/);
    expect(copy.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('maps Supabase rate-limit codes', () => {
    expect(authErrorCopy({ code: 'over_email_send_rate_limit' }).message).toMatch(/paused/);
  });

  it('maps expired-link errors to a fresh-link prompt', () => {
    for (const raw of ['otp_expired', 'Email link is invalid or has expired', 'access_denied']) {
      expect(authErrorCopy(raw).message).toMatch(/expired/);
      expect(authErrorCopy(raw).message).toMatch(/fresh one/);
    }
  });

  it('never echoes unknown backend strings', () => {
    const copy = authErrorCopy(new Error('pq: relation "auth.users" does not exist (42P01)'));
    expect(copy.message).not.toContain('42P01');
    expect(copy.message).not.toContain('relation');
    expect(copy.message.length).toBeGreaterThan(20);
  });

  it('handles null/undefined/empty without crashing', () => {
    expect(authErrorCopy(null).message).toBeTruthy();
    expect(authErrorCopy(undefined).message).toBeTruthy();
    expect(authErrorCopy('').message).toBeTruthy();
  });

  it('maps invalid email and network failures', () => {
    expect(authErrorCopy('Invalid email address').message).toMatch(/valid/);
    expect(authErrorCopy(new TypeError('Failed to fetch')).message).toMatch(/connection/);
  });

  it('maps invalid password credentials to human copy, never the raw string', () => {
    for (const raw of [
      new Error('Invalid login credentials'),
      { message: 'Invalid login credentials', code: 'invalid_credentials' },
      { code: 'invalid_credentials' },
    ]) {
      const copy = authErrorCopy(raw, 'password');
      expect(copy.message).not.toContain('Invalid login credentials');
      expect(copy.message).toMatch(/do not match/);
      expect(copy.message).toMatch(/password set/);
      expect(copy.retryAfterSeconds).toBeUndefined();
    }
  });

  it('maps unconfirmed-email password failures to the magic-link path', () => {
    const copy = authErrorCopy(
      { message: 'Email not confirmed', code: 'email_not_confirmed' },
      'password'
    );
    expect(copy.message).not.toContain('Email not confirmed');
    expect(copy.message).toMatch(/magic link/);
  });

  it('password-context rate limits do not talk about sign-in links', () => {
    const copy = authErrorCopy(new Error('Too many requests'), 'password');
    expect(copy.message).toMatch(/password sign-in is paused/);
    expect(copy.message).not.toMatch(/links have been sent/);
    expect(copy.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('password-context generic errors do not claim a link was being sent', () => {
    const copy = authErrorCopy(new Error('pq: relation "auth.users" does not exist (42P01)'), 'password');
    expect(copy.message).not.toContain('42P01');
    expect(copy.message).not.toMatch(/sending your sign-in link/);
    expect(copy.message).toMatch(/password/);
  });
});

describe('authErrorCopyFromUrl', () => {
  it('reads otp_expired from query and hash params', () => {
    const search = '?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    expect(authErrorCopyFromUrl(search)?.message).toMatch(/expired/);
    expect(authErrorCopyFromUrl('', '#error=access_denied&error_code=otp_expired')?.message).toMatch(/expired/);
  });

  it('returns null when no auth error is present', () => {
    expect(authErrorCopyFromUrl('')).toBeNull();
    expect(authErrorCopyFromUrl('?next=/home')).toBeNull();
  });
});
