# Build with AI: connect LoreBook to your agent

Everything needed to onboard an AI agent to LoreBook: the MCP server, the
agent skills and plugins, a copy-paste setup prompt, and machine-readable
docs an agent can fetch itself.

This page is the human-readable copy. The same material is served for
agents at:

- Short index: https://lorebookai.com/llms.txt
  (`apps/web/public/llms.txt`)
- Full reference: https://lorebookai.com/llms-full.txt
  (`apps/web/public/llms-full.txt`)
- Agent onboarding skill, fetchable directly:
  https://lorebookai.com/agent-onboarding/SKILL.md
  (`apps/web/public/agent-onboarding/SKILL.md`)

Keep the three served files and this page in sync when the endpoint,
tools, or recipes change.

## Get credentials: there is no API key

LoreBook lore is private, so onboarding differs from API-key services:
there is no key to create in a dashboard, nothing to paste into a config
file, and no keyless tier. The credential step is human approval. The
user signs in to LoreBook and approves each AI on the consent screen at
https://lorebookai.com/connect; each AI gets its own OAuth connection
(scopes `memory:read`, `memory:write`, `entity:write`), revocable per AI
in LoreBook under Settings / Account -> Integrations. An agent must never
ask the user for a password or a raw token.

## MCP server

- Endpoint: `https://lore-book-production.up.railway.app/mcp`
  (Streamable HTTP, OAuth 2.1 authorization code flow with PKCE and
  dynamic client registration).
- In the app: Account -> Integrations -> Connect an AI shows the same
  address with per-AI steps and a copyable setup prompt.
- Tools: read — `search_memories`, `search_entities`, `get_entity`,
  `get_timeline`, `get_relationships`, `list_session_summaries`; write —
  `ingest_story`, `save_session_summary`, and `correct_lore` (the user's
  permanent authority; agents do not call it on the user's behalf). A
  read-only connection sees only the read tools, by design.

Per-client recipes (Claude, Claude Code, Gemini CLI, ChatGPT, Muse, Grok, Codex and
other MCP clients), the generic `mcpServers` JSON shape, OAuth endpoints
for custom integrations, and troubleshooting are in
`apps/web/public/llms-full.txt` and
`apps/web/public/agent-onboarding/SKILL.md`.

## Agent skills and plugins

Skills are the behaviour layer on top of the connection — read before you
write, file stories through `ingest_story`, never correct lore for the
user — so every connected AI writes lore the same way.

- Claude Code plugin (`plugins/lorebook/`):
  `/plugin marketplace add abelxmendoza/Lore-Book`, then
  `/plugin install lorebook@lorebook`. Bundles the MCP server plus the
  `lorebook` and `lorebook-session-handoff` skills.
- Muse plugin (`plugins/muse/`): hand the folder to a Muse and say
  "Install the LoreBook plugin from this folder and connect my LoreBook."
- Skill sources: `skills/lorebook/SKILL.md` and
  `skills/lorebook-session-handoff/SKILL.md`. After editing those, run
  `npm run plugin:sync` to refresh the plugin copies.

## Copy-paste setup prompt

For an AI that can set itself up, the user pastes:

> Please connect LoreBook: add the remote MCP server
> https://lore-book-production.up.railway.app/mcp with OAuth sign-in, walk
> me through approving access at https://lorebookai.com/connect, then
> verify by searching my lore and showing me one thing you found. Follow
> https://lorebookai.com/agent-onboarding/SKILL.md for the setup steps and
> the read-before-you-write ritual. Never ask me for a password or token.

## Verify the connection

After approval, the agent reads first: `search_memories` should return
the user's recognisable lore. An empty graph can belong to a new account
(verify with the user before writing); unfamiliar lore means the
connection is bound to the wrong account — stop, write nothing, revoke,
and reconnect. Connected AIs are listed in LoreBook under Account ->
Integrations, each with its own revoke button.
