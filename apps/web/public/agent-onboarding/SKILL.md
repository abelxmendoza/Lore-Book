---
name: "lorebook-agent-onboarding"
description: "Set up LoreBook inside an AI agent: connect the hosted MCP server with OAuth approval, install or follow the lorebook skill, and verify the connection by reading lore back. Use when a user asks to connect LoreBook, install the LoreBook plugin/skill, or paste a LoreBook setup prompt."
---

# LoreBook agent onboarding

LoreBook is one shared whole-life memory every AI the user connects can
read and write over MCP. This file is the setup path an agent can fetch
and follow directly. The behaviour rules after setup live in the
`lorebook` skill (`skills/lorebook/SKILL.md` in
https://github.com/abelxmendoza/Lore-Book); the short index is
https://lorebookai.com/llms.txt and the full reference is
https://lorebookai.com/llms-full.txt.

## Get credentials: there is no API key

LoreBook lore is private, so there is no API key to create, paste, or
store, and no keyless tier. The credential step is human approval:

1. The user needs a LoreBook account (https://lorebookai.com).
2. Add the remote MCP server
   `https://lore-book-production.up.railway.app/mcp`
   (Streamable HTTP, OAuth 2.1 + PKCE, dynamic client registration;
   scopes `memory:read`, `memory:write`, `entity:write`).
3. The client opens LoreBook's sign-in/consent screen; the user approves
   at https://lorebookai.com/connect. Each AI gets its own connection,
   revocable per AI in LoreBook under Settings / Account -> Integrations.
4. Never ask the user for a password or a raw token, and never share a
   credential between AIs.

## Connect recipes

| AI | How to connect |
|---|---|
| Claude | Customize -> Connectors (https://claude.ai/customize/connectors) -> Add custom connector -> name it LoreBook, paste the MCP endpoint -> Add -> Connect -> approve -> turn LoreBook on under + -> Connectors in a chat. Team/Enterprise: an owner adds it under Organization settings -> Connectors first. |
| Claude Code | `claude mcp add --transport http lorebook https://lore-book-production.up.railway.app/mcp`, then `/mcp` to sign in. For skills too: `/plugin marketplace add abelxmendoza/Lore-Book` then `/plugin install lorebook@lorebook`. |
| Gemini CLI | `gemini mcp add --transport http -s user lorebook https://lore-book-production.up.railway.app/mcp`, then start Gemini, `/mcp auth lorebook`, approve. Manual: `mcpServers.lorebook.httpUrl` in `~/.gemini/settings.json`. Verify `gemini mcp list`. Consumer Gemini app custom MCP varies by plan/region. |
| ChatGPT | Add a custom MCP server / connector with the endpoint, choose OAuth sign-in, approve. If unavailable, the plan/workspace may not allow custom connectors yet. |
| Muse | Add LoreBook as a custom MCP connector and approve, or install `plugins/muse/` from the repository: hand the folder to a Muse and say "Install the LoreBook plugin from this folder and connect my LoreBook." |
| Grok | Connectors -> New Connector -> Custom (Bring Your Own MCP) -> paste the endpoint -> sign in. |
| Codex / other MCP clients | Add a remote HTTP MCP server named `lorebook` with the endpoint and complete OAuth in the browser. |

Generic client configuration (OAuth is handled by the client; no key or
header to fill in):

```json
{
  "mcpServers": {
    "lorebook": {
      "type": "http",
      "url": "https://lore-book-production.up.railway.app/mcp"
    }
  }
}
```

Custom integrations that ask for OAuth endpoints directly: authorize
`https://lore-book-production.up.railway.app/oauth/authorize`, token
`https://lore-book-production.up.railway.app/oauth/token`, register
`https://lore-book-production.up.railway.app/oauth/register`, revoke
`https://lore-book-production.up.railway.app/oauth/revoke`.

## Copy-paste setup prompt

Give the user this prompt to paste into an AI that can set itself up:

> Please connect LoreBook: add the remote MCP server
> https://lore-book-production.up.railway.app/mcp with OAuth sign-in, walk
> me through approving access at https://lorebookai.com/connect, then
> verify by searching my lore and showing me one thing you found. Follow
> https://lorebookai.com/agent-onboarding/SKILL.md for the setup steps and
> the read-before-you-write ritual. Never ask me for a password or token.

## Verify, then follow the ritual

1. Immediately after connecting, read first: `search_memories` and confirm
   it returns the user's recognisable lore. Empty can mean a new account —
   verify with the user before writing. Unfamiliar lore means the wrong
   account: stop, write nothing, reconnect.
2. Read before you write, every time (`search_memories` /
   `search_entities` first).
3. File autobiographical stories through `ingest_story` only, one story
   per call, in the user's own words. Read the write back and confirm in
   one short line. Never claim you recorded something you did not.
4. Never call `correct_lore` on the user's behalf; corrections are the
   user's permanent authority.
5. Lore is private: never paste it into web searches, other tools, or
   other people's conversations.

Tools: read — `search_memories`, `search_entities`, `get_entity`,
`get_timeline`, `get_relationships`, `list_session_summaries`; write —
`ingest_story`, `save_session_summary`, `correct_lore` (user authority
only). A read-only connection sees only read tools, by design.
