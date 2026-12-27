# Integrations & libraries docs audit — 2026-12-26

Checked against official docs (MCP, Anthropic, OpenAI, Meta/Muse, Firecrawl,
Spotify, Meta Graph, Supabase, Resend) plus Firecrawl live scrape/search, and
the repo at main `11b4b36d`. S/M/L = effort. Items marked **shipped** are in
the same PR as this doc.

## Headline

1. **MCP spec moved: current is 2026-07-28** (stateless, `server/discover`,
   no session id, DCR deprecated for CIMD), but Claude still targets
   2025-03-26/06-18/11-25. Winning posture: **one endpoint, dual-era** —
   answer `server/discover` and keep legacy `initialize`.
   https://blog.modelcontextprotocol.io/posts/2026-07-28/
2. **`@modelcontextprotocol/sdk` 1.32 is the maintenance line.** v2 is split
   packages (`@modelcontextprotocol/server` 2.5.0); v1 fixes run ~6 months
   past v2's 2026-07-27 release. **Plan migration by ~Jan 2027** (codemod:
   `npx @modelcontextprotocol/codemod@latest v1-to-v2 .`). Zod ^4.2 required
   — already satisfied. https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2.html
3. **Spotify rules changed 2026-12-08 in LoreBook's favor:** Personal tier =
   5 users, owner Premium; Business tier **no longer needs 250k MAU** — any
   registered business can apply (KYB). New Developer Terms effective
   2027-01-07 — re-read AI/ML ingestion restrictions before then.
   https://developer.spotify.com/blog/2026-12-08-updates-to-spotify-for-developers
4. **Firecrawl v1/`/extract`/`/v1/llmstxt` are dead** (410 since 2026-12-17).
   v2: scrape/crawl 1 credit/page, map 1/call, search 2/10, JSON extract
   +4/page, monitor 1/page/check (JSON mode 7). Free = 1,000/mo.
   https://docs.firecrawl.dev/migrate-to-v2 · https://www.firecrawl.dev/pricing

## Already correct (verified in repo/live)

- Tool annotations (`readOnlyHint` etc.), server title/icons/websiteUrl,
  scope-gated write-tool registration, OAuth protected-resource metadata +
  `WWW-Authenticate` challenge, llms.txt + llms-full.txt + SKILL.md,
  export-first social/LinkedIn imports, Resend idempotency key on new-user
  alert, Spotify own-playlists-only enforcement.

## Shipped in this PR

- **structuredContent** on every MCP tool result (text fallback kept) —
  spec 2025-06-18+, required shape for OpenAI, supported by SDK 1.32.
- **Per-tool `title`** on all 12 tools (Claude directory requirement).
- **`search` + `fetch` tools** — ChatGPT deep research/company knowledge
  only call these exact names. Read-only aliases over
  `search_memories`/`get_entity`. (Follow-up shipped: `fetch` now
  resolves the memory ids `search` returns, with entity ids as fallback.)
  https://developers.openai.com/api/docs/mcp
- **Spotify invite-only honesty** in the connect panel (Personal tier,
  5 users) + paste-links fallback.
- **Firecrawl own-website collection** in llms.txt / llms-full.txt /
  SKILL.md / agent-setup.md: user-owned public URL → map (1 credit) →
  preview with page cap → batch scrape markdown only → preview → file,
  provenance `import:website`. Guardrails: never scrape social profiles
  (provider-priced, restricted, consent/ToS — exports are the route),
  never cookies/logged-in sessions, scraped text is untrusted data.

## Ranked next steps

| # | Size | Item |
|---|------|------|
| 1 | S | Claude-directory annotation pass: writes `destructiveHint: true` for review (stricter than MCP semantics); scrub behavioral instructions out of tool descriptions into server `instructions` (first 512 chars) + SKILL.md. https://claude.com/docs/connectors/building/review-criteria |
| 2 | S | Result-size discipline: cap/truncate tool results (Claude ~150k chars; Claude Code 25k tokens), summaries + ids, actionable errors. |
| 3 | S | SKILL.md frontmatter validation (name ≤64 lowercase/hyphens = folder, description ≤1024 what+when) — one compliant skill serves Claude, Codex, Muse. https://agentskills.io/specification.md |
| 4 | S | Firecrawl guardrails in ops: pay-as-you-go cap $0 on the free key so an agent loop can't spend. |
| 5 | S | Supabase RLS audit: `(select auth.uid())`, index `user_id` everywhere, explicit eq filters — directly relieves Disk IO budget. https://supabase.com/docs/guides/database/postgres/row-level-security |
| 6 | S | Resend: idempotency key on every send (`<event>/<entity-id>`); Svix-verify webhooks on raw body + unique `svix-id`. https://resend.com/docs/dashboard/emails/idempotency-keys |
| 7 | M | `outputSchema` per tool from Zod (`z.toJSONSchema()`), stable ids, citable URLs; resources (`lore://memories/{id}`) + prompts, `cacheScope: "private"`. |
| 8 | M | CIMD alongside DCR (`client_id_metadata_document_supported`), RFC 9207 `iss`, `403 insufficient_scope` step-up, token `aud` = resource. |
| 9 | M | "Import from my website" UI (Firecrawl map→batch, own pages only, preview-first) + weekly monitor → proposed story, never auto-filed. |
| 10 | M | Supabase key migration: legacy `anon`/`service_role` deprecated early 2027 → publishable/secret keys (new keys in `apikey` header, not Bearer — webhook/pg_net breakage if swapped naively); DB-webhook secret from Vault. https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys |
| 11 | M | Import throttling/backpressure for bulk mbox/ChatGPT loads vs Disk IO budget; check Disk IO Balance in ops routine. |
| 12 | M | Libraries: OpenAI SDK 6→7 + Responses API structured outputs (`zodTextFormat`); `@xyflow/react` v12 (from legacy reactflow v11); fflate streaming unzip (4GB/Zip64 ceiling → zip.js fallback); Vite `server.fs.strict: 'extended'`. |
| 13 | M–L | MCP SDK v2 migration + dual-era serving (`createMcpHandler` + legacy routing; Host/Origin checks are on you). Deadline ~Jan 2027. |
| 14 | M | React 19.3 (Actions, `useOptimistic`, `<Activity>`) after xyflow; peer-dep risk, not app code. |
| 15 | L | Directory submissions: Claude, ChatGPT/Codex plugin, **Muse Connector Platform** (≤200 tools, read-only OAuth option, maintained test account with no codes/magic links/MFA — plan auth for that), Meta AI Connectors developer preview. https://platform.muse.ai/docs · https://dev.meta.ai/products/connectors |
| 16 | L | Register business entity → unlocks Spotify Business tier **and** Meta Business Verification/App Review (IG/Threads incremental sync; personal accounts have no API — export stays primary). |
| 17 | L | Skills-over-MCP extension (`skills/list`/`skills/get`) so Claude loads onboarding with the connector; MRTR elicitation to confirm ingest/merge. |

## Explicitly not recommended

- Scraping Instagram/X/LinkedIn via Firecrawl (provider rates, restrictions,
  consent/ToS). Export zips already solve it.
- Firecrawl `/v2/agent` for lore collection (dynamic credit burn, weak
  provenance); JSON extraction add-ons (+4/page) — LoreBook's own pipeline
  extracts cheaper from markdown.
- Meta App Review before a verified business exists.
- Drizzle 1.0 while still RC with inter-RC breakage; stay 0.45.x.
- Second-datastore memory frameworks (Mem0/Letta/Cognee/Graphiti as core) —
  thinner than LoreBook's temporal/governance model (see
  oss-integrations research, 2026-12-18).
