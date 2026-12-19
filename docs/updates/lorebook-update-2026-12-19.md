# LoreBook update, Dec 16–19, 2026

LoreBook (lorebookai.com) is a life-memory system. It keeps track of a person's people, places, events, eras and stories, and records where each fact came from. You can use it in the web app or from AI assistants over MCP.

## Connecting an AI (MCP + OAuth)

- MCP server URL: `https://lore-book-production.up.railway.app/mcp`. It uses OAuth 2.1 with dynamic client registration, so any MCP client that supports custom connectors can add it.
- You approve the connection on the LoreBook web app (the /connect page). This works even if you're already signed in, and desktop and command-line clients can finish approval there too.
- A "Connect an AI" guide (Account → Integrations) has a copy button and step-by-step instructions for each AI. Claude is listed first.
- Settings → Integrations shows your connected AI apps. "Revoke" cuts an app's access on the server right away.
- OAuth has step-by-step logs, an `/oauth/status` endpoint and clear error messages, so a failed connection is easy to debug.
- **ChatGPT status:** ChatGPT never finished connecting. It has no approval and has never made a call. To connect it, remove the LoreBook connector in ChatGPT, add it again with the URL above, and approve it on LoreBook.

## What a connected AI can do

- `search_memories`: finds journal entries, including ones added a moment ago.
- `search_entities`, `get_entity`, `get_relationships`: people, places, organizations and how they connect.
- `get_timeline`: a date range of your life in order, built from the stitched chronology. It now includes X posts and chat notes that have no known "when it happened" date. Those show at their post time, marked `date_basis: "recorded"`. Dated events are marked `"resolved"`.
- `ingest_story`: adds new lore. `correct_lore`: fixes a fact.
- `save_session_summary` and `list_session_summaries`: let AIs hand work off to each other.
- Hivemind workspace tools for working across agents.

## Memory, search and timeline

- New entries are searchable right away. This uses a keyword fallback, a tuned semantic threshold and a checked embedding write.
- Each chat thread has a story beats bar.
- Moments duplicate review: LoreBook finds duplicate moments and lets you review and merge them.
- Life-arc swimlanes fill in from lore and from ChatGPT imports.
- Batch approval in the Memory Review Queue handles errors item by item.
- "Exact date & time" no longer invents a timestamp, and source chips no longer reload the page.
- The chatbot can set character card titles, and rename or re-date life arcs. You can edit or remove facts on any character.
- Journal entries can now have no date. An entry with no known occurrence date stays undated instead of getting the time it was written.

## X (Twitter)

- Connected (read-only: tweet.read, users.read, offline.access). The first sync pulled 26 new posts, for 87 total.
- A post's time means when it was said, not when something happened, unless the text itself dates the event. Posts about the past, the future, or nothing datable stay undated and show in the timeline's unresolved tray by post time.
- Posts are dated by their own post time. Phrases like "next year" or "2028" no longer push a post into the future.
- Sync no longer times out at 30 seconds.
- X API calls are pay-per-use, so each sync can spend credits.

## Claude Code plugin

- LoreBook is now a Claude Code plugin. It bundles the LoreBook MCP server and both skills (`lorebook` and `lorebook-session-handoff`) and uses the LoreBook logo as its icon.
- Install it today with `/plugin marketplace add abelxmendoza/Lore-Book`, then `/plugin install lorebook@lorebook`.
- It was submitted to Anthropic's plugin directory on Dec 19 and passed validation with no blocking issues. v1.0.0 is in the security scan, then Anthropic review, then it goes live. The directory checks main for new versions about every 6 hours.

## Database and infrastructure

- Supabase now uses the standard project address instead of a custom domain, which avoids the Pro plan cost. Railway and Vercel were updated to match.
- Six pending database migrations were reviewed and applied to production:
  - character relationship history
  - nullable journal dates
  - document and resume search indexes
  - Saga projection keys
  - MCP token revocations
  - the timeline_events table and entry_ir.canon
- The repo's migration folder now matches production exactly, so the Supabase Preview check can pass. Automatic "Deploy to production" from GitHub stays off.
- Security updates merged: cross-spawn, minimatch, dompurify, ws, and the server minor/patch group. The Quality Baseline check is green.
- New simpler alpha welcome screen, an updated landing page, and a fix for login session checks.

## Cleanup

- All of this week's work is on main and live.

## Still open

- Major dependency upgrades (openai 7, React 19, eslint 10, stripe 23, and others) each need their own test pass.
- Old branches on GitHub need a keep-or-delete review. The ones with unmerged work are feat/agent-propose-lore (propose-only MCP tools) and cursor/omega1-robot-companion (robot companions like Omega1).
- Reconnect ChatGPT, using the steps above.
- Optional for the plugin: add a support link, and register the LoreBook server as a connector so users don't see an "unregistered server" warning at install.
- Wait for Anthropic's plugin scan and review, and answer any questions it raises.
