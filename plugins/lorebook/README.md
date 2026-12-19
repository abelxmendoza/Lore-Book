# LoreBook plugin for Claude Code

Connects Claude Code to your [LoreBook](https://lorebookai.com) and teaches it how to use it well.

## Install

```
/plugin marketplace add abelxmendoza/Lore-Book
/plugin install lorebook@lorebook
```

The first time a LoreBook tool runs, Claude Code opens a browser so you can sign in to LoreBook and approve access. You can revoke it any time in LoreBook under Settings → Integrations.

## What you get

- **LoreBook MCP server** (`https://lore-book-production.up.railway.app/mcp`), with these tools:
  - `search_memories`, `search_entities`, `get_entity`, `get_relationships`
  - `get_timeline`: items you only posted about are marked `date_basis: "recorded"`
  - `ingest_story`, `correct_lore`
  - `save_session_summary`, `list_session_summaries`
- **`lorebook` skill**: read before you write, send stories through `ingest_story`, and never correct lore for you.
- **`lorebook-session-handoff` skill**: save and fetch handoff summaries between AIs.

## Keeping skills in sync

The skills here are copies of `skills/` at the repo root. After editing those, run `npm run plugin:sync`.
