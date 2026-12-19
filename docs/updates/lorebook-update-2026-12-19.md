# LoreBook update: Dec 16–19, 2026

LoreBook ([lorebookai.com](https://lorebookai.com)) is a life-memory system. It keeps track of the people, places, events, eras and stories in a person's life, and records where every fact came from. You can use it in the web app, or from any AI assistant that speaks MCP.

## Highlights

- **Any AI can connect.** Claude, Claude Code and Muse are connected over MCP with one-click approval.
- **Claude Code plugin.** LoreBook is now a plugin, and it has been submitted to Anthropic's plugin directory.
- **X posts feed your lore.** X posts sync in and are dated honestly: when a post was said, not when something happened.
- **Chatbot imports.** ChatGPT, Claude, Muse and other chat exports can be imported as reviewable lore, in chronological order.
- **Production is in sync.** Six migrations were applied, and the repo's migration history now matches production exactly.

## Connect an AI

- **Server URL:** `https://lore-book-production.up.railway.app/mcp`. It uses OAuth 2.1 with dynamic client registration, so any client that supports custom connectors can add it.
- **Approval:** you approve each connection on LoreBook's `/connect` page. It works when you're already signed in, and also for desktop and command-line clients.
- **Guide:** Account → Integrations → *Connect an AI* gives step-by-step instructions for each AI, with a copy button. Claude is listed first.
- **Control:** Settings → Integrations lists your connected apps. *Revoke* cuts an app off on the server immediately.
- **Debugging:** OAuth logs each step, has an `/oauth/status` endpoint, and returns clear error messages.

### Tools a connected AI gets

| Tool | What it does |
| --- | --- |
| `search_memories` | Finds journal entries, including ones added seconds ago |
| `search_entities`, `get_entity`, `get_relationships` | People, places and organizations, and how they connect |
| `get_timeline` | A date range of your life in order. Dated events are marked `date_basis: "resolved"`. Undated posts and notes appear at the time they were said, marked `"recorded"` |
| `ingest_story` / `correct_lore` | Adds new lore / fixes a fact |
| `save_session_summary` / `list_session_summaries` | Lets one AI hand work to another |
| Hivemind tools | Shared workspace for working across agents |

## Claude Code plugin

- The plugin bundles the LoreBook MCP server and two skills, `lorebook` and `lorebook-session-handoff`, with the LoreBook logo as its icon.
- To install it now:
  ```
  /plugin marketplace add abelxmendoza/Lore-Book
  /plugin install lorebook@lorebook
  ```
- It was submitted to Anthropic's plugin directory on Dec 19 and passed validation with no blocking issues. v1.0.0 is in the security scan. Anthropic review comes next, then it goes live. The directory checks `main` for new versions about every 6 hours.

## X (Twitter)

- The connection is read-only (`tweet.read`, `users.read`, `offline.access`). The first sync brought in 26 new posts, for 87 in total.
- **A post's time is when it was said.** It is never treated as when something happened, unless the text itself dates the event. Posts about the past, the future, or nothing datable stay undated. They show in the timeline's unresolved tray at their post time.
- Phrases like "next year" or "2028" no longer push a post into the future.
- Sync no longer times out at 30 seconds.
- X API calls are pay-per-use, so each sync can spend credits.

## Memory, search and timeline

- New entries are searchable right away. This uses a keyword fallback, a tuned semantic threshold and a verified embedding write.
- Journal entries can have no date. An entry without a known occurrence date stays undated instead of taking the time it was written.
- "Exact date & time" no longer invents a timestamp.
- Duplicate moments are detected and can be reviewed and merged.
- Life-arc swimlanes fill in from your lore and from chat imports.
- Each chat thread has a story-beats bar.
- Batch approval in the Memory Review Queue handles errors one item at a time.
- The chatbot can set character card titles, and rename or re-date life arcs. You can edit or remove facts on any character.
- Source chips no longer reload the page.

## Chatbot lore import

- Imports ChatGPT exports (ZIP or `conversations.json`), Claude and Muse JSON, and other chatbots' JSON or labeled transcripts.
- Messages keep their original timestamps, so memories sort by when the conversation happened.
- Only your own messages can propose lore. Every claim goes through Memory Review with full provenance. Sensitive claims are left out unless you opt in.
- Details: [docs/chatbot-lore-import.md](../chatbot-lore-import.md).

## Infrastructure

- Supabase uses its standard project address instead of a custom domain, which avoids the Pro plan. Railway and Vercel were updated to match.
- Six migrations were reviewed and applied to production: character relationship history, nullable journal dates, document and resume search indexes, Saga projection keys, MCP token revocations, and the `timeline_events` table with `entry_ir.canon`.
- The repo's migration folder now matches production exactly. Automatic "Deploy to production" from GitHub stays off on purpose.
- Security updates were merged: cross-spawn, minimatch, dompurify, ws, and the server minor/patch group. Quality Baseline is green.
- The alpha welcome screen is simpler, the landing page is refreshed, and the login session check is fixed.

## Still open

- **ChatGPT:** it never finished connecting. To connect it, remove the LoreBook connector in ChatGPT, add it again with the URL above, and approve it on LoreBook.
- **Plugin review:** wait for Anthropic's scan and review, and answer any questions they send.
- **Plugin polish (optional):** add a support link. Register the LoreBook server as a connector so installers don't see an "unregistered server" warning.
- **Branches:** review old GitHub branches. Two have unmerged work: `feat/agent-propose-lore` (propose-only MCP tools) and `cursor/omega1-robot-companion`.
- **Major upgrades:** openai 7, React 19, eslint 10, stripe 23 and others. Each needs its own test pass.
