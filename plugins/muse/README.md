# LoreBook plugin for Muse

Connect [Muse](https://muse.ai) to your [LoreBook](https://lorebookai.com) — one shared memory of your life story that every AI you connect can read and write, so you stop re-explaining yourself to each new assistant.

This is the Muse counterpart of the Claude plugin in `plugins/lorebook/`. It has two parts:

- **A skill** (`skill/`) that teaches your Muse when and how to use LoreBook: search your lore before answering about your life, file notable events as they come up, transfer existing lore in bulk, and hand sessions off between AIs.
- **A connector** (`connector/`) that gives Muse the actual connection to LoreBook's hosted MCP server, with a small helper your Muse runs to call it.

Your lore belongs to your LoreBook account. Only AIs you connect and approve can read or write it, and you can disconnect any of them at any time.

## Install

You do not need to be technical. The easiest way: download this `plugins/muse/` folder, hand it to your Muse, and say:

> Install the LoreBook plugin from this folder and connect my LoreBook.

Your Muse will do the rest. If you prefer to see the steps, here is what it does:

1. Copies `skill/` into your Muse custom skills as `lorebook`.
2. Copies `connector/` into your Muse custom connectors as `custom.lorebook`.
3. Starts the connect flow. Muse shows you a secure link; you sign in to LoreBook and approve access on LoreBook's consent page. Muse never sees your password.
4. Verifies the connection by searching your LoreBook and showing you a piece of your own lore it found. If the lore it finds is not yours, stop — the connection is bound to the wrong account and nothing should be written until it is fixed.

You need a LoreBook account first. Create one at [lorebookai.com](https://lorebookai.com) if you do not have one yet.

## What you get

Once connected, your Muse can:

- **Search your lore** by meaning — memories, people, places, projects, your timeline, and how they connect.
- **File new lore** as story text, one life event at a time, with duplicates merged instead of repeated.
- **Auto-file notable events** (optional): turn on "Auto-file notable events" in LoreBook under Discovery → Living Memory, and your Muse files notable life events as they come up in conversation, without asking each time. It is off by default; turn it off anytime and Muse goes back to asking first. The setting lives in your LoreBook account, so it applies to every AI you connect, and it takes effect on an AI's next connection.
- **Import existing lore in bulk** — for example memories another AI holds about you — in batches of up to 200 entries. You can also paste or upload lore yourself in LoreBook under Discovery → Import Your Lore.
- **Hand sessions off between AIs** with saved session summaries, so work started with one assistant can be picked up by another.

## Disconnect or revoke

- In LoreBook, under Settings → Integrations, revoke Muse's access. That stops this connection immediately and does not affect your other AIs.
- In Muse, remove the `custom.lorebook` connector and the `lorebook` skill if you no longer want them installed.

## Troubleshooting

- **Connect fails or loops:** check `https://lore-book-production.up.railway.app/oauth/status` — it shows the last successful register, authorize, approve, and token events plus error counts, with no secrets. The consent page itself is `https://lorebookai.com/oauth/consent`; make sure you are signed in to the LoreBook account you mean to connect.
- **Search returns nothing:** a brand-new LoreBook account starts empty. File a first story, or import existing lore, then search again. If search returns lore you do not recognize, the connection is bound to the wrong account — revoke it in LoreBook and reconnect.
- **Calls feel slow:** LoreBook does semantic work per call, so a search or filing can take tens of seconds. That is normal; do not retry a slow write, since the first one may still land.
- **Auto-file is not happening:** confirm the toggle is on in Discovery → Living Memory, then start a fresh connection or chat so Muse picks up the setting.

## For developers

- MCP endpoint: `https://lore-book-production.up.railway.app/mcp` (Streamable HTTP, OAuth 2.0 authorization code flow with dynamic client registration; scopes `memory:read memory:write entity:write`).
- The helper is `connector/bin/client.py`, a dependency-free Python 3 client with `list-tools` and `call-tool` commands. It only calls tools on its reviewed allowlist.
- Plugin icon: `plugins/lorebook/.claude-plugin/icon.png` in this repo.
- Privacy policy: https://lorebookai.com/privacy · Terms: https://lorebookai.com/terms
