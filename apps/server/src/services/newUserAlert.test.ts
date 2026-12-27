import { describe, expect, it, vi } from 'vitest';

import {
  buildNewUserAlertEmail,
  parseNewUserWebhook,
  sendNewUserAlert,
  verifyWebhookSecret,
} from './newUserAlert';

const payload = {
  type: 'INSERT',
  table: 'users',
  schema: 'auth',
  record: {
    id: 'user-123',
    email: 'new@example.com',
    created_at: '2026-12-26T18:14:00Z',
    raw_app_meta_data: { provider: 'google' },
  },
  old_record: null,
};

describe('parseNewUserWebhook', () => {
  it('parses an auth.users INSERT', () => {
    expect(parseNewUserWebhook(payload)).toEqual({
      id: 'user-123',
      email: 'new@example.com',
      createdAt: '2026-12-26T18:14:00Z',
      provider: 'google',
    });
  });
  it('ignores updates, other tables, and junk', () => {
    expect(parseNewUserWebhook({ ...payload, type: 'UPDATE' })).toBeNull();
    expect(parseNewUserWebhook({ ...payload, table: 'profiles' })).toBeNull();
    expect(parseNewUserWebhook(null)).toBeNull();
    expect(parseNewUserWebhook({ ...payload, record: {} })).toBeNull();
  });
});

describe('verifyWebhookSecret', () => {
  it('accepts only the exact secret', () => {
    expect(verifyWebhookSecret('s3cret', 's3cret')).toBe(true);
    expect(verifyWebhookSecret('wrong', 's3cret')).toBe(false);
    expect(verifyWebhookSecret(undefined, 's3cret')).toBe(false);
  });
});

describe('sendNewUserAlert', () => {
  it('posts to Resend with a per-user idempotency key', async () => {
    const fetchFn = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    const user = parseNewUserWebhook(payload)!;
    await sendNewUserAlert(
      user,
      { resendApiKey: 're_test', alertEmail: 'founder@example.com' },
      fetchFn as never,
    );
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(
      'lorebook-new-user-user-123',
    );
    const body = JSON.parse(init.body as string);
    expect(body.to).toEqual(['founder@example.com']);
    expect(body.subject).toContain('new@example.com');
  });
  it('throws on a Resend error so the webhook can retry', async () => {
    const fetchFn = vi.fn(async () => ({ ok: false, status: 500 }) as Response);
    await expect(
      sendNewUserAlert(
        parseNewUserWebhook(payload)!,
        { resendApiKey: 're_test', alertEmail: 'founder@example.com' },
        fetchFn as never,
      ),
    ).rejects.toThrow('HTTP 500');
  });
});

describe('buildNewUserAlertEmail', () => {
  it('handles accounts without an email', () => {
    const email = buildNewUserAlertEmail(
      { id: 'u1', email: null, createdAt: null, provider: null },
      'LoreBook <noreply@lorebookai.com>',
      'founder@example.com',
    );
    expect(email.subject).toContain('(no email on account)');
    expect(email.text).toContain('User ID: u1');
  });
});
