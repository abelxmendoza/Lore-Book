# New-user email alert

Every new LoreBook signup emails the founder. Flow:

Supabase Auth signup → row inserted into `auth.users` → Supabase Database
Webhook → `POST /api/webhooks/supabase/new-user` on the Railway server →
Resend email to `NEW_USER_ALERT_EMAIL`.

The endpoint is inert (503) until all three env vars below are set. Webhook
retries are deduped by a per-user Resend `Idempotency-Key`, so one signup
sends at most one email.

## One-time setup

1. **Railway (Lore-Book service, production)** — set variables:
   - `SUPABASE_NEW_USER_WEBHOOK_SECRET` — any long random string you invent.
   - `RESEND_API_KEY` — a Resend API key for the lorebookai.com domain
     (the same Resend account already used for Supabase SMTP; create a
     separate key named e.g. `lorebook-new-user-alert`).
   - `NEW_USER_ALERT_EMAIL` — the inbox that should get the alert.
   - Optional `NEW_USER_ALERT_FROM` — defaults to
     `LoreBook <noreply@lorebookai.com>`.
   Redeploy after setting them.

2. **Supabase dashboard (production project `lorekeeper`)** —
   Database → Webhooks → Create a new hook:
   - Name: `new-user-alert`
   - Table: `auth.users` (schema `auth`, table `users`)
   - Events: **Insert** only
   - Type: HTTP Request, method `POST`
   - URL: `https://lore-book-production.up.railway.app/api/webhooks/supabase/new-user`
   - HTTP Headers: add `x-lorebook-webhook-secret` with the same value as
     `SUPABASE_NEW_USER_WEBHOOK_SECRET`, and `Content-Type: application/json`.

3. **Verify** — sign up with a throwaway account (or use the webhook's
   test payload). Expect an email: "New LoreBook user: <email>" with user
   ID, provider, and signup time. A 401 means the header secret does not
   match Railway; a 503 means one of the three env vars is missing.

## Notes

- The alert contains only the new user's email, ID, auth provider, and
  signup timestamp — no lore content.
- To stop alerts, delete/disable the Supabase webhook or unset
  `NEW_USER_ALERT_EMAIL` in Railway.
