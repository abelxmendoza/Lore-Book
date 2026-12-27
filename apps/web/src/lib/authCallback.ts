export type AuthCallbackState =
  | { kind: 'signed-in'; email: string | null; name: string | null }
  | { kind: 'expired' }
  | { kind: 'error'; message: string };

export function authCallbackError(search: string, hash: string): AuthCallbackState | null {
  const q = new URLSearchParams(search);
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const code = q.get('error_code') ?? h.get('error_code') ?? '';
  const error = q.get('error') ?? h.get('error');
  const desc = q.get('error_description') ?? h.get('error_description') ?? '';
  if (!error && !code) return null;
  if (/otp_expired|expired|invalid.*link|link.*invalid/i.test(`${code} ${error} ${desc}`)) return { kind: 'expired' };
  return { kind: 'error', message: desc || error || 'Authentication failed. Please request a new sign-in link.' };
}
export function signedInIdentity(user: { email?: string | null; user_metadata?: Record<string, unknown> } | null | undefined) {
  const meta = user?.user_metadata ?? {};
  const name = [meta.full_name, meta.name, meta.display_name].find(v => typeof v === 'string' && v.trim()) as string | undefined;
  return { email: user?.email ?? null, name: name?.trim() ?? null };
}
