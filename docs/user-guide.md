# 👻 LoreBook User Guide

> One shared whole-life memory that every AI you connect can read from and
> write to — collect your lore, weave it into chapters, print your
> biography, and carry yourself into every AI.
>
> Live: https://lorebookai.com · Features: https://lorebookai.com/features ·
> In-app guide (signed in): https://lorebookai.com/guide ·
> Agent reference: https://lorebookai.com/llms.txt
>
> Last refreshed against `main` on 2026-12-26. Status labels in this guide
> are literal: **Built** = on `main` today, **Building** = on a branch/PR,
> not merged yet, **Planned** = roadmap only, does not exist. Where a
> frontend deploy lags `main`, this guide says so instead of pretending the
> live bundle already shows it.

## The idea in one minute

1. **Collect** — talk to Lorekeeper (the conversational system inside
   LoreBook; Wisp 👻 is its ghost mascot), or import the records your life
   already left: chat exports, email headers, your own social posts,
   playlists, places, career history.
2. **Weave** — stories, people, places, and playlists are organized into
   named **eras and chapters** on one timeline, with provenance (where each
   entry came from) and a confidence level on every entry.
3. **Print** — compiled chapters become **biography versions** you edit,
   approve, and download as Markdown or PDF.
4. **Carry** — connect Claude, ChatGPT, Gemini, Muse, or any MCP client
   once, approve access in the browser, and that AI can search your lore
   and file new life events. Each AI gets its own revocable connection.

Ask any connected AI: *"What chapters of my life do you know?"*

## Getting started

1. Create an account at https://lorebookai.com and talk naturally — no
   tags, templates, or forms. People, events, decisions, and recurring
   scenes are extracted behind the scenes.
2. Open **Import Lore** (`/discovery/import-lore`) and drop in one rich
   export as-is (see the importer table below). Importers parse in your
   browser, preview dated stories/eras/characters first, and file only
   what you approve. Duplicates merge.
3. Connect one AI (see [Connect your AIs](#connect-your-ais-agent--mcp-setup))
   and ask it what chapters of your life it knows.
4. Review what needs your call in the Memory Review Queue —
   contradictions are kept on both sides for your decision, never silently
   overwritten. Your correction outranks every import and every agent.

## Importers — what you can bring in

Every importer follows the same rules: **your own content only, preview
before anything is filed, provenance on every story, secrets/codes dropped,
and you export and log in yourself — LoreBook never asks for a password.**
"New, untested" means the importer is built and unit-tested but has not yet
been run against a real export from that service, so preview carefully.

### Built (on `main`)

| Source | How | What becomes lore | Status |
| --- | --- | --- | --- |
| ChatGPT | Settings → Data controls → Export data (.zip), drop as-is even at multi-GB | Your own messages only, clustered by year+theme; media skipped unread | Built |
| Claude | Settings → Privacy → Export data (.zip) | Your own (human) messages only, clustered by year+theme; projects/media skipped unread | Built, new — untested against a real Claude export |
| Gmail / Yahoo | Google Takeout (Mail only, .zip) or .mbox via Thunderbird/Apple Mail | Headers only (From/Date/Subject), streamed in-browser even at several GB — never unzip/split/recompress; bodies and attachments are never decoded or uploaded | Built |
| Instagram / Facebook / Threads | Platform data download | Your own dated posts only; DMs, comments, follower lists, precise locations dropped | Built |
| X (own posts) | Settings → Download an archive of your data (.zip) | Your own tweets/threads, clustered by year+theme; retweets, DMs, followers, precise locations dropped | Built, new — untested against a real export |
| TikTok (own videos) | Settings → Download your data (.json/.zip) | Your own videos/captions only; liked videos, followers, DMs, comments never read | Built, new — untested against a real export |
| YouTube (own channel) | Google Takeout (YouTube) videos.csv / channel export, captions | Your own uploads: titles, descriptions, dates, captions where present. Watch/search history is a separate source (below), never read here | Built, new — untested against a real export |
| LinkedIn | Settings & Privacy → Data privacy → Get a copy of your data (.zip), or a single .csv | Your own profile: positions, education, projects, certifications, honors, volunteering, organizations, publications, own posts become dated career stories. Connections, messages, invitations, and contact/birth-date/license fields are never read | Built |

**LinkedIn golden path (new users):** onboarding and Import Lore deep-link LinkedIn's official export page (Settings & Privacy → Data privacy → Get a copy of your data), then walk request → connect an AI while it brews → drop the .zip as-is → preview dated career stories → approve. A copyable agent prompt runs the same workflow with your connected AI. Honest limit: LinkedIn has no consumer API/OAuth for reading your own profile history into LoreBook, so there is no one-click sync and profiles are never scraped; you sign in yourself and LoreBook never sees your password.
| Spotify | Connect Spotify in LoreBook (OAuth; invite-only Personal tier, 5 users) or paste your own playlist links | Playlists **you created** become dated era chapters; followed/editorial playlists excluded | Built |
| Google Maps Timeline | Takeout Location History / Timeline.json (opt-in) | Places attached to eras by year. Places only — never live tracking; Home visits and coordinates always dropped | Built |
| Mem / Markdown notes | Export from Mem before it shuts down Jan 15, 2027 (.zip of .md files or a single note); any Markdown-notes export works | Each note becomes a dated story; title/date preserved, undated notes stay undated | Built |
| Your own website/blog | Paste a public URL you own; your agent maps it, previews the page list with a hard cap, you confirm | Dated posts/pages become stories with source-URL + date provenance | Built (agent-run) |
| Apple Health / Health Connect | Apple Health "Export All Health Data" or Health Connect export | Aggregate eras only: one story per year with workout counts by broad activity and days with recorded activity. Weight, heart rate, blood pressure, glucose, sleep, labs, medication, and all raw measurements are never imported | Built, new — untested against a real export |
| WhatsApp / Discord / Messenger / iMessage | Chat/data export files; you type your exact name/handle as it appears | **Your own messages only**, clustered by year+theme; other people's messages are never quoted and their names never enter lore; codes/passwords/card numbers/addresses drop the message | Built, new — untested against real exports |
| YouTube watch history / Apple Music / Last.fm / SoundCloud / Bandcamp | Takeout watch-history, or service exports (.csv/.json, iTunes Library.xml) | Taste chapters by year naming defining channels/artists with example titles. YouTube search history never imported; Bandcamp price/payment never read | Built, new — untested against real exports |
| TripIt / Airbnb / airline receipts | Paste a receipt/itinerary or drop an export (.txt/.csv/.json) | Trips as dated chapters: destination + dates + broad kind only. Confirmation codes, ticket numbers, seats, prices, payment data, passenger/host names, and exact street addresses are never read; future trips are planned, never attended | Built, new — receipt formats vary, preview carefully |
| Event platforms (Ticketmaster/Live Nation, Eventbrite, Meetup, DICE, Partiful, Posh, Plots, Luma) | Confirmation email, ICS feed, paste/drop your event list (.csv/.json/.txt), or a guided read of your own signed-in account (credentials never asked, typed, stored, or filed) | Past events become attended dated stories, upcoming tickets/RSVPs become plans; order numbers, barcodes, seats, prices, payment details, and guest lists never become lore. No platform offers a fan my-tickets API except Luma/Partiful calendar feeds — Ticketmaster Discovery is enrichment only, Eventbrite/Meetup APIs are organizer/Pro — so this is honest fallback, never fake native sync. Detail: [guides/event-integrations.md](guides/event-integrations.md) | Built (#692); daily Luma iCal + Partiful ICS snapshot sync still building |
| Any connected AI chat | Nothing to export | Notable life events you share are filed as story text the same session | Built |

### Also built, new — untested against real exports (preview carefully)

Calendar (.ics/Takeout, attendees/links/passcodes dropped), Photos metadata (metadata only, no face recognition, coordinates dropped), Notes/Docs (Markdown/text export), GitHub (export/pasted list, never a token), and Movie tickets (Fandango first, then AMC/Regal/Cinemark/Atom — confirmation-email/paste, attended only when confirmed, no consumer my-tickets API claimed) are built on `main` (#694, #699). The landing page and /features show the full grouped catalog with why/how/status per integration.

### Building (not available today)

| Source | What it will do | Status |
| --- | --- | --- |

### Planned (roadmap only)

- Direct OAuth connectors beyond Spotify (most platforms above stay
  export-based on purpose: your export, your login, no stored credentials).
- A digital twin (see below) — consent-first, future, does not exist today.

## Eras and chapters

Stories, people, places, playlists, and career chapters weave into named
**eras** (life chapters with date ranges) on one timeline. Spotify
playlists you created, Maps places, LinkedIn roles, health aggregates,
travel, and taste chapters all attach to the era they belong to, so a
connected AI can answer *"What chapters of my life do you know?"* from
your record instead of guessing. Eras are reviewable: rename, correct, and
reorder them — your version outranks the import. Contradictions between
sources are preserved on both sides and flagged for the Memory Review
Queue; review is fast and optional, and nothing is auto-overwritten.

## References 👻

Every entity card — person, place, organization, event — has a **References**
panel: every story and memory that mentions or is attached to it, oldest
first, with the date it happened (never the day you imported it) and where
it came from (`import:chatgpt`, `import:email`, journal, uploaded document…)
plus a citation id back to the original entry. You also see the mention
count, first/last mention, related entities (relationship labels only when
recorded — co-mention is labeled co-mentioned, never guessed), aliases and
handles, and identity warnings that only ever ask you to confirm; nothing
auto-merges. No mentions yet? The panel says "No references yet" and how
references get created. Archived cards keep their references visible to you
in-app so you can restore them, but connected AIs never see archived
references. Connected AIs can call `get_entity_references` (read-only,
audited) and must cite the citation id + provenance.

## Character confirm queue 👻

Wisp sweeps your character graph and proposes fixes as tap/swipe cards:
an employer typed as a person, the same name duplicated as place +
organization, junk entities extraction invented, relationship signals
(blocked / one-night / ended — known lore that stays in your record but
out of people-who-matter), and placeholder subtitles rewritten from
references. Every card shows why, with evidence. Approve, reject, or edit
— nothing changes until you tap, every decision is recorded, and undo
restores the card exactly as it was. Archiving is never deleting.

When Wisp finds a lot, the queue groups them: **structural fixes**
(mechanical wrong-type, duplicate, and fragment-junk cards) can be
approved in one tap as a batch, with batch undo. **Truth judgments** —
relationship/importance, subtitles, employer evidence — are never
bulk-applied; Wisp doesn't know your life well enough for that. Those
stay grouped by kind with evidence so you can confirm fast, and your
decisions are recorded so decided cards don't resurface.

Approvals change the lists themselves: an approved archive leaves
People / Groups / Places (and member tags), and an approved retype
moves the card into Groups as an organization. The queue keeps a
decision history — every past decision can be undone, not just the
last one — and "Make People / Groups / Places match my approvals"
repairs any older approval the lists had not caught up with.

## Biography outputs

From any compiled lorebook in your library (**Biography versions** on a
book card), LoreBook assembles six versions of that book — **Built**:

| Version | What it is |
| --- | --- |
| Full memoir outline | Every chapter as an outline entry: dates, themes, opening excerpt, short-chapter gaps |
| Short bio | One-paragraph bio from chapter opening lines, capped ~180 words |
| Professional bio | Work/education chapters only |
| Family legacy | Family/relationship/friendship chapters with a hand-down framing |
| Era chapter book | Full chapter text grouped by era (or by decade, labeled as date-grouped, until named eras are threaded through) |
| Timeline | Dated entries, one opening line each; undated chapters listed last and named as a gap |

Honesty contract: generation is deterministic — no model call, no invented
facts, body text copied/excerpted verbatim from your compiled chapters,
provenance on every section, and gaps named ("Not in your lore yet")
instead of filled. Draft → edit → approve → download as **Markdown or
PDF**. "Print" means a PDF you print or keep; LoreBook does not print,
bind, or ship a physical book. Versions are generated on demand and not
saved server-side; saving named editions is future work. Detail:
[biography-outputs.md](biography-outputs.md).

## Digital self / digital twin roadmap

**Planned — this does not exist today.** There is no photo-realistic
avatar, no voice clone, and no face or body scanning in LoreBook right
now, and nothing you import today is used to train one. Importing your own
content (posts, videos, captions, messages) is lore storage only and
grants no training or replication consent.

The roadmap, if it is ever built, is consent-first and phased: separate
opt-in per capture type (photos, video, face/body scan, voice), per-source
training opt-in default OFF, you choose who can interact with it, revoke
access, and delete it, and it is always labeled as an AI twin — never
passed off as you. Estate/inheritance rules and anti-impersonation
labeling are part of the design, not an afterthought. Detail:
[digital-twin-roadmap.md](digital-twin-roadmap.md) and
[digital-self-corpus-rules.md](digital-self-corpus-rules.md).

## Privacy and trust

Checkable in-product today — **Built**:

- **Per-AI revocable connections.** Each connected AI is approved by you
  on a consent screen, scoped read-only or read-and-write, and revocable
  anytime under Settings / Account → Integrations. Disconnecting stops
  its access.
- **"Who touched your lore" audit log** — which AI read or wrote, what,
  and when.
- **Export/delete** in Account → Memory & data, never paywalled.
  Canceling a subscription never deletes your account. Deleting lore
  removes it from LoreBook; honest limit: it cannot delete copies already
  shared with a connected AI.
- **Preview before import, provenance on every entry,** and your
  corrections outrank every import.
- **Training opt-out checklist** per connected AI: what you share with a
  connected AI is then covered by that AI's privacy settings, and the app
  walks you through turning its training off.
- **No password, ever.** Importers use your exports; agent setup uses
  OAuth. LoreBook has no API key to paste and no keyless tier.

Honest limits: LoreBook does **not** claim SOC 2 or end-to-end encryption
— it has neither. Pricing is planned, not yet charging on the landing
page: Free starter (import preview, one read-only AI), Founding
Lorekeeper planned $79/yr or $10/mo for the first 100 paying users, Pro
planned $99–119/yr later, with plain usage caps published before checkout
opens. Export/delete/disconnect are never paywalled.

Deployment honesty (2026-12-26): the backend (Railway) tracks `main`; the
frontend bundle (Vercel) can lag `main` when deploys are rate-limited, so
a just-merged landing/guide change may not be visible live yet. The
landing trailer section is built, but its video asset is not serving yet
(the URL currently returns the app shell), so the section removes itself
rather than showing a broken player until the asset lands.

## Connect your AIs (agent / MCP setup)

**MCP endpoint:** `https://lore-book-production.up.railway.app/mcp`
(Streamable HTTP, OAuth 2.1 authorization code flow with PKCE and dynamic
client registration; scopes `memory:read`, `memory:write`,
`entity:write`). Approve access at https://lorebookai.com/connect. No API
key — never give an agent your password or a raw token.

- **Claude:** Customize → Connectors → Add custom connector → paste the
  MCP endpoint → Add → Connect, approve, then turn LoreBook on under
  + → Connectors in a chat. Team/Enterprise: an owner adds it under
  Organization settings → Connectors first.
- **Claude Code:**
  `claude mcp add --transport http lorebook https://lore-book-production.up.railway.app/mcp`,
  then `/mcp` to sign in. Or install the plugin:
  `/plugin marketplace add abelxmendoza/Lore-Book` then
  `/plugin install lorebook@lorebook`.
- **Gemini CLI:**
  `gemini mcp add --transport http -s user lorebook https://lore-book-production.up.railway.app/mcp`,
  then `/mcp auth lorebook` and approve. Consumer Gemini app custom MCP
  availability varies by plan/region; Gemini CLI is the reliable path.
- **ChatGPT:** add a custom MCP server/connector with the endpoint and
  OAuth sign-in, then approve. If the option is missing, your plan or
  workspace may not allow custom connectors yet.
- **Muse:** add LoreBook as a custom MCP connector with the endpoint and
  approve, or install the Muse plugin (`plugins/muse/` in the repo).
- **Any other MCP client:** add a remote (HTTP / Streamable HTTP) MCP
  server with the endpoint and complete the OAuth flow when asked.
- **Copy-paste setup prompt:** paste into an AI that can set itself up —
  "Please connect LoreBook: add the remote MCP server
  https://lore-book-production.up.railway.app/mcp with OAuth sign-in, walk
  me through approving access at https://lorebookai.com/connect, then read
  https://lorebookai.com/llms.txt and follow its ritual: read before you
  write, file life events as story text, never ask for my password."

Agent-readable references: https://lorebookai.com/llms.txt (index),
https://lorebookai.com/llms-full.txt (per-client setup, ritual,
troubleshooting), https://lorebookai.com/agent-onboarding/SKILL.md
(onboarding skill), and [agent-setup.md](agent-setup.md) in this repo.
Verify a new connection by asking the AI to search your lore — it should
return recognisable chapters. Unfamiliar lore means the connection is
bound to the wrong account: stop, write nothing, revoke, reconnect.

## Where this guide appears

- This file: `docs/user-guide.md` in https://github.com/abelxmendoza/Lore-Book
  (linked from the repo README and `docs/README.md`).
- Landing page tabs (How it works / Import / Connected AIs / Eras / Trust /
  Pricing) at https://lorebookai.com — synthetic demos, labeled as such.
- Features page: https://lorebookai.com/features.
- In-app guide (signed in): https://lorebookai.com/guide.
- Agent surfaces: https://lorebookai.com/llms.txt and `llms-full.txt`
  (importer table, biography, building/planned labels, MCP setup).

## 👻 Hivemind + steal-list

Hivemind is opt-in for every user: default off, `PUT /api/hivemind/consent`, scoped `hivemind:read/write`, revocable anytime, audited, no cross-user sharing. See `docs/hivemind-and-steal-features.md` for approval typed units, selective recall, installer, benchmark, Mem rescue, paywall capture (planned, no checkout), export databases, and Wrapped eras/photos/memories — honest built vs planned.
