// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.
// Single source of truth for every connection/integration LoreBook shows on
// the landing page and /features. Labels are honest: "Built" = on main,
// "Built · new" = built + unit-tested, not yet run against a real export,
// "Guided export" = you export/sign in yourself, no fake one-click sync,
// "Building"/"Planned" = not available today. Keep in sync with
// docs/user-guide.md and apps/web/public/llms.txt.

export type IntegrationStatus =
  | 'Built'
  | 'Built · new'
  | 'Guided export'
  | 'Building'
  | 'Planned';

export interface Integration {
  name: string;
  why: string;
  how: string;
  status: IntegrationStatus;
}

export interface IntegrationGroup {
  id: string;
  title: string;
  why: string;
  guardrail: string;
  items: Integration[];
}

export const INTEGRATION_GROUPS: IntegrationGroup[] = [
  {
    id: 'connected-ais',
    title: 'Connected AIs',
    why: 'Put your soul into the machine once — every AI you approve can read your chapters instead of starting from zero.',
    guardrail: 'Each AI gets its own revocable, scoped connection (memory:read/write). No API key, never your password. Hivemind sharing is opt-in, default off.',
    items: [
      { name: 'Muse', why: 'Knows your eras, people, and turning points in every chat.', how: 'Add LoreBook as a custom MCP connector, approve in browser', status: 'Built' },
      { name: 'ChatGPT', why: 'Same lore, no re-explaining your life to a second assistant.', how: 'Add custom MCP connector where your plan allows it, approve', status: 'Built' },
      { name: 'Gemini CLI', why: 'Your chapters travel to Google’s agent too.', how: 'gemini mcp add + /mcp auth, approve', status: 'Built' },
      { name: 'Muse', why: 'Your personal agent files life events as they happen.', how: 'Custom MCP connector or Muse plugin, approve', status: 'Built' },
      { name: 'Any MCP agent', why: 'Claude Code, Cursor, Codex — one memory layer for all of them.', how: 'Remote MCP endpoint + OAuth sign-in', status: 'Built' },
      { name: 'Hivemind (opt-in)', why: 'Approved lessons/decisions shared across your own AIs, selectively recalled.', how: 'Opt in per account; revocable anytime, audited', status: 'Built' },
    ],
  },
  {
    id: 'chat-imports',
    title: 'Chat history',
    why: 'Years of thinking out loud become dated chapters — what you cared about, decided, and became, year by year.',
    guardrail: 'Your own messages only. Assistant replies, codes, and secrets are dropped; preview before anything is filed.',
    items: [
      { name: 'ChatGPT export', why: 'Your questions reveal your eras better than any resume.', how: 'Export .zip, drop as-is (multi-GB OK)', status: 'Built' },
      { name: 'Claude export', why: 'The other half of your thinking, woven into the same timeline.', how: 'Export .zip, drop as-is', status: 'Built · new' },
      { name: 'Other chatbot JSON', why: 'No AI silo left behind.', how: 'Drop the export file, preview, approve', status: 'Built' },
    ],
  },
  {
    id: 'email',
    title: 'Email',
    why: 'Headers alone reconstruct decades: jobs, schools, moves, receipts, people — the skeleton of a life.',
    guardrail: 'Headers only (From/Date/Subject), streamed in your browser. Bodies and attachments are never decoded or uploaded.',
    items: [
      { name: 'Gmail (Takeout)', why: 'Your longest-running life log, dated to the day.', how: 'Google Takeout Mail .zip, drop as-is', status: 'Built' },
      { name: 'Yahoo / .mbox', why: 'Childhood inboxes count too — early eras live there.', how: '.mbox via Thunderbird/Apple Mail, drop file', status: 'Built' },
    ],
  },
  {
    id: 'social',
    title: 'Social — your own posts',
    why: 'What you chose to show the world, dated: shows, trips, milestones, the public version of each era.',
    guardrail: 'Your own posts only. DMs, comments, follower lists, and precise locations are dropped.',
    items: [
      { name: 'Instagram', why: 'Photos and captions that anchor people and places to eras.', how: 'Platform data download, drop file', status: 'Built' },
      { name: 'Facebook', why: 'The long archive: school, family, first jobs.', how: 'Platform data download, drop file', status: 'Built' },
      { name: 'Threads', why: 'Short thoughts, dated — voice of the current era.', how: 'Platform data download, drop file', status: 'Built' },
      { name: 'X (own posts)', why: 'Your public thinking, clustered by year and theme.', how: 'Archive .zip, drop as-is; retweets dropped', status: 'Built · new' },
      { name: 'TikTok (own videos)', why: 'What you made, not what the algorithm fed you.', how: 'Download your data (.json/.zip)', status: 'Built · new' },
      { name: 'YouTube (own channel)', why: 'Uploads are chapters: titles, dates, captions.', how: 'Google Takeout YouTube export', status: 'Built · new' },
    ],
  },
  {
    id: 'music',
    title: 'Music & taste',
    why: 'Playlists are era names waiting to happen — taste is the fastest way to feel a chapter again.',
    guardrail: 'Only playlists you created become chapters; followed/editorial playlists are excluded. Search history is never imported.',
    items: [
      { name: 'Spotify', why: 'Your own playlists become dated era chapters with names.', how: 'Connect Spotify (OAuth, invite-only tier) or paste playlist links', status: 'Built' },
      { name: 'YouTube / Apple Music / Last.fm / SoundCloud / Bandcamp', why: 'Taste chapters by year: defining artists and channels.', how: 'Service export (.csv/.json), preview, approve', status: 'Built · new' },
    ],
  },
  {
    id: 'career',
    title: 'Career',
    why: 'Work is a third of the story: roles, schools, projects, and proof, dated and in order.',
    guardrail: 'Your profile only — connections, messages, invitations, and contact/birth/license fields are never read. No scraping, no one-click sync claimed.',
    items: [
      { name: 'LinkedIn', why: 'Positions, education, projects, and posts become dated career stories.', how: 'Guided official export: request → drop .zip → preview → approve', status: 'Guided export' },
      { name: 'GitHub', why: 'Repos and commits show what you built and when.', how: 'Account export or pasted repo list — never a token', status: 'Built · new' },
    ],
  },
  {
    id: 'life',
    title: 'Life records',
    why: 'The connective tissue: where you were, who mattered, what your body and calendar were doing.',
    guardrail: 'Preview-first, provenance on every story, occurred date (not import day). Secrets, precise coordinates, and raw health measurements never become lore.',
    items: [
      { name: 'Calendar (Google/Apple)', why: 'Months of real life, clustered into dated stories.', how: '.ics / Takeout export; attendees/links/passcodes dropped', status: 'Built · new' },
      { name: 'Photos metadata', why: 'When and roughly where life happened, month by month.', how: 'Metadata only — image files never read, no face recognition', status: 'Built · new' },
      { name: 'Notes & docs', why: 'Your own words, already written — instant chapters.', how: 'Markdown/text export .zip (Apple Notes/Notion/Obsidian/Docs)', status: 'Built · new' },
      { name: 'Google Maps places', why: 'Places attach to the eras you lived them in.', how: 'Opt-in Timeline export; Home + coordinates always dropped', status: 'Built' },
      { name: 'Health (Apple/Health Connect)', why: 'Active eras, honestly: workouts by year, nothing clinical.', how: 'Health export; aggregates only, raw measurements never imported', status: 'Built · new' },
      { name: 'Messages (WhatsApp/Discord/Messenger/iMessage)', why: 'Your own words to your people, by year and theme.', how: 'Chat export + your exact handle; others never quoted or named', status: 'Built · new' },
      { name: 'Travel (TripIt/Airbnb/airlines)', why: 'Trips are chapters with destinations and dates.', how: 'Paste receipt or drop export; codes/prices/addresses never read', status: 'Built · new' },
    ],
  },
  {
    id: 'events',
    title: 'Events & movies',
    why: 'Shows, games, festivals, films — the nights that actually made the eras.',
    guardrail: 'Planned ≠ attended: only attended-confirmed becomes a past story. Order numbers, barcodes, seats, and prices never become lore. No fan my-tickets API exists — guided fallback, never fake sync.',
    items: [
      { name: 'Ticketmaster / Live Nation', why: 'Concert history becomes attended chapters.', how: 'Guided own-account read, email, or paste/drop list', status: 'Guided export' },
      { name: 'Eventbrite', why: 'Workshops, talks, community nights.', how: 'Guided read, email, or paste/drop list', status: 'Guided export' },
      { name: 'Meetup', why: 'The groups that shaped your interests.', how: 'Guided read or paste/drop list', status: 'Guided export' },
      { name: 'DICE', why: 'Club nights and afters, dated.', how: 'Email or paste/drop list', status: 'Guided export' },
      { name: 'Partiful', why: 'Parties you actually went to — and plans ahead.', how: 'Email, ICS feed, or paste/drop list', status: 'Guided export' },
      { name: 'Posh', why: 'Nightlife history without the ticket stubs.', how: 'Email or paste/drop list', status: 'Guided export' },
      { name: 'Plots', why: 'More of the nights, same timeline.', how: 'Email or paste/drop list', status: 'Guided export' },
      { name: 'Luma', why: 'Tech/community events, past and planned.', how: 'iCal feed, email, or paste/drop list', status: 'Guided export' },
      { name: 'Instagram flyers / Facebook Events', why: 'The flyer you screenshotted is a plan worth keeping.', how: 'Attach flyer image; your AI reads + verifies, you approve', status: 'Guided export' },
      { name: 'Movies (Fandango/AMC/Regal/Cinemark/Atom)', why: 'Films you saw, where, and when — taste with dates.', how: 'Confirmation email or paste; attended only when confirmed', status: 'Built · new' },
      { name: 'Luma/Partiful daily sync', why: 'Plans stay current without re-importing.', how: 'ICS snapshot polling', status: 'Building' },
    ],
  },
  {
    id: 'rescue',
    title: 'Rescue & other',
    why: 'Apps shut down; your lore shouldn’t. Bring it home before it disappears.',
    guardrail: 'Your content only, preview-first. Agent-run imports confirm the page list with you before filing.',
    items: [
      { name: 'Mem / Markdown notes', why: 'Rescue notes before Mem shuts down Jan 15, 2027.', how: 'Export .zip of .md files, drop as-is', status: 'Built' },
      { name: 'Your own website/blog', why: 'Published posts are already biography drafts.', how: 'Paste a public URL you own; agent maps, you confirm', status: 'Built' },
      { name: 'Direct OAuth connectors', why: 'One-click where platforms honestly allow it.', how: 'Beyond Spotify, most stay export-based on purpose', status: 'Planned' },
    ],
  },
];

export const INTEGRATION_COUNT = INTEGRATION_GROUPS.reduce(
  (n, g) => n + g.items.filter((i) => i.status !== 'Planned' && i.status !== 'Building').length,
  0,
);
