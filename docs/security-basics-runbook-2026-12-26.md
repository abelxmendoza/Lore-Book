# Security basics runbook — audit snapshot 2026-12-26

Scope: stranger-test / directory / paid-launch readiness (startup plan
suggestions 1, 5, 11). Verified against main `8ea220ed` in code; live
dashboard state (Supabase, Railway, Vercel, Stripe) is **not** verified here
and is marked as such. No secrets in this document.

## Already in place (verified in code)

- **API security headers** on the Express API (`middleware/secureHeaders.ts`):
  CSP with nonce, HSTS preload, nosniff, frame DENY, referrer policy,
  permissions policy. The web frontend had none in `vercel.json` — fixed in
  the same PR as this doc (HSTS, nosniff, referrer, SAMEORIGIN framing,
  permissions policy). A frontend CSP is deliberately *not* added blind:
  it must be tested against Stripe/Supabase/fonts/trailer first.
- **Rate limits:** tiered API limits (anonymous 100/15min, authenticated
  read 1200/15min, write 300/15min) plus MCP per-user/client RPM with
  `x-ratelimit-*` headers and 429 + `Retry-After`.
- **MCP scope enforcement:** write tools are not registered for read-only
  tokens; handlers re-check scopes. Session JWTs are read-only over MCP.
- **Revocation:** disconnect revokes refresh tokens and rejects access
  tokens issued before revocation; tests in
  `apps/server/tests/mcp/mcpOAuthRevocation.test.ts`.
- **Audit log:** MCP reads/writes insert into `mcp_tool_audit_log`
  (client, tool, time, status, input hash — not raw input). Insert failure
  is logged and skipped, never blocks the tool call; treat the log as
  best-effort until that changes.
- **RLS:** baseline migration enables row level security on 193 tables,
  439 policies, ~297 `user_id` indexes.
- **Health:** `/api/health` reports status + build commit; verified live
  matching main on 2026-12-26.

## Gaps, in priority order

1. **Export completeness.** UI export (`/api/user/export`, 7 tables) omits
   chapters, eras, people_places, character_relationships, handles,
   session summaries and the audit log. `/api/account/export` (10 tables)
   still omits eras/handles/audit; `?summary=true` archives an empty
   payload; `format=csv` returns JSON mislabeled as CSV. Unify into one
   export, download-test it, and only then claim "export everything".
2. **Delete honesty.** `/api/user/delete` (7 tables + auth user) reports
   success even when table deletes fail. `/api/account/delete` (10 tables,
   no auth-user delete) has a `scope:'sessions'` branch that returns 202
   "will be revoked" without revoking anything. Unify, fail loudly, state
   backup/log retention in the UI and privacy policy.
3. **ChatGPT `fetch` defect.** `search` returns memory ids; `fetch` only
   resolves entity ids, so memory ids return "No entry found". Fix before
   any ChatGPT directory submission. Also add `title` to the 6 hivemind
   tools and consider `destructiveHint: true` on write tools for Claude
   directory review.
4. **RLS policy performance.** 0 of 439 policies use `(select auth.uid())`;
   bare `auth.uid()` re-evaluates per row and feeds the Disk IO budget.
   Rewrite policies in a migration, verify with `EXPLAIN` on hot tables,
   and keep explicit `user_id` eq filters in server queries.
5. **Supabase key migration.** Legacy `anon`/`service_role` keys are still
   primary (`SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY`); publishable/
   secret keys are read in `supabase/serverContext.ts` with legacy fallback,
   and `.env.example` documents both. Legacy keys deprecate early 2027.
   Migration checklist: create publishable/secret keys in dashboard → set
   `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_SECRET_KEY` (and web
   `VITE_*` equivalent) in Railway/Vercel → deploy → verify auth, realtime,
   storage, webhooks (new keys go in the `apikey` header, not Bearer —
   check pg_net/DB webhooks) → only then disable legacy keys. Dashboard
   steps are Abel's; never paste key values into chat or docs.
6. **Abuse basics.** No CAPTCHA/Turnstile found in web or server code.
   Before public directory traffic: confirm Supabase Auth email
   confirmation + rate limits in dashboard (unverified), consider Turnstile
   on signup, and set an alert on new-user volume (new-user email alerts
   already exist).
7. **Backup / restore.** No runbook existed before this doc; Supabase
   backup tier and PITR status are unverified. To close: record plan tier,
   daily-backup retention, and PITR window from the dashboard; run one
   restore drill into a scratch project; record time-to-restore and the
   exact click path here. Until then, make no recovery claims publicly.
   Railway/Vercel rollback = redeploy previous known-good commit; verify
   `/api/health` commit after every deploy and rollback.
8. **Claims discipline.** "End-to-end encrypted" was removed from
   `upgrade.tsx` in this PR (server-processed product; claim was false).
   SOC 2 / ISO wording in the privacy policy describes Supabase, not
   LoreBook — keep attribution explicit. No SOC 2, HIPAA, E2EE, or
   training-guarantee claims without code/policy proof.

## Incident basics

- Suspected key leak: rotate in Supabase dashboard first, update
  Railway/Vercel env, redeploy, verify `/api/health`, then revoke old keys.
- Suspected account compromise: revoke that user's MCP grants
  (Settings → Integrations path / grant revocation), force password reset
  via Supabase Auth, check `mcp_tool_audit_log` for the user/client.
- Bad deploy: roll back to previous commit, verify health commit matches,
  note the incident and window in this file's changelog below.

## Changelog

- 2026-12-26: initial audit snapshot (main `8ea220ed`); frontend security
  headers added; false E2EE claim removed.
