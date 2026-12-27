import { timingSafeEqual } from 'node:crypto';

/**
 * New-user email alert: Supabase Database Webhook on auth.users INSERT ->
 * Resend email to the founder. See docs/new-user-alert.md.
 * Inert until SUPABASE_NEW_USER_WEBHOOK_SECRET, RESEND_API_KEY and
 * NEW_USER_ALERT_EMAIL are set in the server environment.
 */

export interface NewUserRecord {
  id: string;
  email: string | null;
  createdAt: string | null;
  provider: string | null;
}

export interface NewUserAlertConfig {
  webhookSecret?: string;
  resendApiKey?: string;
  alertEmail?: string;
  alertFrom?: string;
}

type FetchFn = typeof fetch;

export function isNewUserAlertConfigured(cfg: NewUserAlertConfig): boolean {
  return Boolean(cfg.webhookSecret && cfg.resendApiKey && cfg.alertEmail);
}

export function verifyWebhookSecret(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Parse a Supabase Database Webhook payload; null unless auth.users INSERT. */
export function parseNewUserWebhook(payload: unknown): NewUserRecord | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  if (p.type !== 'INSERT' || p.table !== 'users' || p.schema !== 'auth') return null;
  const record = p.record as Record<string, unknown> | null;
  if (!record || typeof record.id !== 'string' || !record.id) return null;
  const appMeta = (record.raw_app_meta_data ?? {}) as Record<string, unknown>;
  return {
    id: record.id,
    email: typeof record.email === 'string' && record.email ? record.email : null,
    createdAt: typeof record.created_at === 'string' ? record.created_at : null,
    provider: typeof appMeta.provider === 'string' ? appMeta.provider : null,
  };
}

export function buildNewUserAlertEmail(user: NewUserRecord, from: string, to: string) {
  const who = user.email ?? '(no email on account)';
  const lines = [
    'A new user just signed up for LoreBook.',
    '',
    `Email: ${who}`,
    `User ID: ${user.id}`,
    user.provider ? `Provider: ${user.provider}` : null,
    user.createdAt ? `Signed up: ${user.createdAt}` : null,
  ].filter((l): l is string => l !== null);
  return {
    from,
    to: [to],
    subject: `New LoreBook user: ${who}`,
    text: lines.join('\n'),
  };
}

/** Send via Resend. Idempotency-Key is per user id, so webhook retries dedupe. */
export async function sendNewUserAlert(
  user: NewUserRecord,
  cfg: NewUserAlertConfig,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  const from = cfg.alertFrom || 'LoreBook <noreply@lorebookai.com>';
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.resendApiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `lorebook-new-user-${user.id}`,
    },
    body: JSON.stringify(buildNewUserAlertEmail(user, from, cfg.alertEmail!)),
  });
  if (!res.ok) {
    throw new Error(`Resend new-user alert failed: HTTP ${res.status}`);
  }
}
