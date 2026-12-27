# Event integrations — user guide (built vs building)

Your shows, meetups, and parties are chapters. This guide is honest about
automation: **no platform offers a self-serve consumer "my tickets/RSVPs"
API except Luma (personal iCal feed + official MCP) and Partiful (private
calendar-sync ICS feed)** — verified against official docs, 2026-12-26.
Organizer APIs are not attendee history, and LoreBook will not overclaim
native sync where the real path is fallback.

Where this appears: landing `/` → Import tab → Events tile;
`/features` → "Event integrations — built vs building";
Import Lore → Events card (per-platform notes + agent prompts);
agent docs `docs/agent-setup.md` and
`apps/web/public/agent-onboarding/SKILL.md` (Event planning loop).

## Built today

- **Paste/email import for every platform** — Ticketmaster/Live Nation,
  Eventbrite, Meetup, Luma, DICE, Partiful, Posh, Plots. Paste or drop a
  list (.csv/.json/.txt) or confirmation emails into Import Lore; preview
  first, approve what files. Provenance `import:<platform>`.
- **Lifecycle states** — discovered → planned/option → RSVP/ticketed →
  attended (confirmed) / skipped / missed. Multiple events the same day
  are kept. Only attended-confirmed past events become past stories;
  upcoming RSVP/ticketed/planned become plan stories;
  discovered/option/skipped/missed/cancelled are previewed as excluded,
  never filed as attended.
- **Dedupe across platforms** by event name + date + venue (the key
  carries no platform); duplicates merge and all provenance is kept.
- **Scrubbing** — order numbers, barcodes, seat/row, prices, payment
  details, guest lists, and other people's emails never become lore.
- **Guided own-account sign-in + agent prompts** — you sign in yourself;
  credentials/tokens are never asked for, typed, stored, or filed;
  sessions are session-only. Bot protection is never bypassed.

- **Movie tickets (Fandango first, then AMC, Regal, Cinemark, Atom
  Tickets)** — confirmation-email/paste import in the Events card,
  preview first, dedupe across sellers by film + date + theatre,
  provenance `import:<seller>`, attended only when confirmed.

## Building (not live yet — do not rely on it)

- **Daily ICS snapshot sync** — poll Luma personal iCal + Partiful
  calendar-sync ICS feeds daily and snapshot permanently (feeds may drop
  past events; Partiful Google sync is ~24h). Secret feed URLs are
  credentials: secret-store/session only, never lore.
- **Luma official MCP** (mcp.luma.com, CIMD OAuth) for past+upcoming
  attending, as an alternative to the iCal feed.
- **Ticketmaster Discovery enrichment on import** (canonical venue/image
  only — it cannot read your account).
- **Native movie-seller sync** — no consumer "my tickets" API is claimed
  for Fandango/AMC/Regal/Cinemark/Atom; confirmation-email/paste import
  is built (see Built), background sync is not.

## Event flyers

Sources: Instagram flyers, Facebook Events, venue/promoter posts.
Easy setup: in Import Lore → Events, attach/share the flyer image,
copy the one-click connect prompt, and your connected AI OCRs it
(event, date, time, venue, city, price, source), verifies, and
previews before filing. Provenance `import:instagram-flyer` /
`import:facebook-events`; lifecycle discovered → planned/option →
RSVP/ticketed → attended/skipped/missed; only attended-confirmed
becomes a past story; dedupe by name + date + venue.

Firecrawl/login workflow: Firecrawl only for public pages you own or
point your agent at (map + markdown, capped, preview first). Never
scrape Instagram/Facebook profiles, never use cookies/logged-in
sessions as a product, credentials session-only and never lore.
Honest limits: Instagram Business Discovery is a prototype (Standard
Access; Advanced Access + Business Verification for other users),
Facebook Events is DYI export only, no logged-in scraping product.

## Per-platform reality

| Platform | Automation | Fallback (built) |
|---|---|---|
| Ticketmaster / Live Nation | Discovery enrichment only; no consumer OAuth/webhooks/MCP | Gmail confirmations, paste My Tickets, agent prompt |
| Eventbrite | Organizer-mode OAuth+webhooks only, labeled | Confirmation email, per-order PDF, paste |
| Meetup | GraphQL consumer access requires Pro — do not buy Pro for this | Email, paste Your Events, agent prompt |
| Luma | Personal iCal daily snapshot; optional official MCP (building) | Email .ics, paste registrations |
| Partiful | Private calendar-sync ICS daily snapshot (building); no API | Email/text, paste |
| DICE | No fan API (partner GraphQL only) | Confirmation email, URL/list paste |
| Posh | No attendee API (organizer webhooks only) | Confirmation email, calendar, paste |
| Plots | No API found (phone OTP only) | Email, event URL/list paste |
| Instagram flyers | No organic Meta MCP | Paste/share flyer (OCR) first; Download Your Information export |
| Facebook Events | Graph Events is Marketing Partners only | Download Your Information export; paste flyer |
| Fandango / AMC Theatres / Regal / Cinemark / Atom Tickets (movie tickets) | No consumer my-tickets API claimed; native sync not built | Built: confirmation-email/paste import in Import Lore (Fandango first), preview, dedupe across sellers, import:<seller>, attended only confirmed |

## Sync schedule

- **Daily** — Luma iCal + Partiful ICS poll + permanent snapshot (building).
- **Weekly** — discovery crawl (Ticketmaster/Live Nation, Eventbrite,
  Meetup, then Luma, DICE, Partiful, Posh, Plots, plus Instagram flyers
  and Facebook Events); options presented as discovered/planned, you pick.
- **On purchase/RSVP** — import the confirmation email so it lands as
  ticketed/RSVP.
- **Day after event** — confirm attendance; attended becomes a past
  story, skipped/missed never do.
- **Monthly** — past-history re-import per platform, preview first,
  deduped across platforms.

Priority order: Ticketmaster/Live Nation, Eventbrite, Meetup, then Luma,
DICE, Partiful, Posh, Plots, plus Instagram flyers and Facebook Events.
