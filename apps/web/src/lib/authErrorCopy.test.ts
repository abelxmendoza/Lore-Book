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
