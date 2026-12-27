/**
 * Event-platform import — your shows, meetups, and parties are chapters.
 *
 * Platforms, prioritised Ticketmaster/Live Nation, Eventbrite, Meetup,
 * then Luma, DICE, Partiful, Posh, and Plots. Honest API/export reality:
 * Official-docs reality (2026-12-26): NO platform offers a self-serve
 * consumer "my tickets/RSVPs" API except Luma (personal iCal feed +
 * official MCP) and Partiful (private calendar-sync ICS feed). Organizer
 * APIs are not attendee history. Universal importer = confirmation
 * emails + ICS feed + paste/agent prompt, preview first.
 * - Ticketmaster / Live Nation: Discovery API is enrichment only
 *   (canonical venue/image); it cannot read an account. No consumer
 *   OAuth/webhooks/MCP. Fallback: Gmail confirmations, paste My Tickets,
 *   agent prompt. Bot protection can block reads — never bypass it.
 * - Eventbrite: organizer-mode OAuth + webhooks only, labeled as such;
 *   attendee history falls back to email / per-order PDF / paste.
 * - Meetup: GraphQL consumer access requires Pro — fallback only, do
 *   not buy Pro for this. Email, paste Your Events, agent prompt.
 * - Luma: personal iCal feed poll + snapshot; optional official MCP
 *   (mcp.luma.com, CIMD OAuth) for past+upcoming attending. REST API key
 *   is Luma Plus organizer; webhooks organizer-only.
 * - Partiful: private calendar-sync ICS feed poll + snapshot; no
 *   API/OAuth/webhooks/MCP. Host guest-list CSV is other people's data.
 * - DICE / Posh / Plots: no fan/attendee API (DICE partner GraphQL,
 *   Posh organizer webhooks, Plots phone-OTP only). Confirmation email
 *   or URL/list paste.
 * - Movie ticket sellers (Fandango first, then AMC, Regal, Cinemark,
 *   Atom Tickets): no consumer my-tickets API found; confirmation-
 *   email/paste fallback, preview first, provenance import:<seller>,
 *   attended only when confirmed (held ticket).
 * - Event flyers (Instagram flyers, Facebook Events): paste/share
 *   flyer image OCR first (attach in Import Lore, connected AI reads
 *   it, preview before filing; import:instagram-flyer /
 *   import:facebook-events), DYI export fallback. Instagram Business
 *   Discovery is a prototype only (Standard Access; Advanced Access +
 *   Business Verification for other users); no organic Meta MCP and
 *   no logged-in scraping product. Firecrawl is for public pages the
 *   user owns/points at — never logged-in sessions or cookies.
 * Secret feed URLs (ICS) are credentials: session/secret-store only,
 * never lore, never in story text.
 * Common rules, every platform: the user signs in to their OWN account
 * themselves; credentials are never asked for, typed, stored, or lore;
 * any session lives only in that browser/agent session. Only event lore
 * is kept (name, date, venue, city/state, group/host where it is the
 * chapter); order numbers, barcodes, seat/row, prices, payment details,
 * guest lists, and other people's emails are scrubbed/never read.
 * Preview first; duplicates dedupe here and merge server-side; the
 * Memory Review Queue guards canon. Provenance: import:<platform>.
 * Lifecycle model: discovered -> planned/option -> RSVP/ticketed ->
 * attended (confirmed) / skipped / missed. Multiple events the same day
 * are normal and all kept. Only attended-confirmed past events become
 * past stories; upcoming RSVP/ticketed become plan stories;
 * discovered/option/interested/maybe/skipped/missed/cancelled never
 * become lore entries (counted in the preview, with reasons).
 *
 * Sync schedule (agent/user-initiated — credentials are session-only, so there is no background sync and no password/token is ever stored to automate one): daily ICS-feed poll + permanent snapshot (Luma iCal, Partiful calendar sync; secret feed URLs are credentials, never lore); weekly discovery crawl across Ticketmaster/Live Nation, Eventbrite, Meetup, then Luma, DICE, Partiful, Posh, Plots, plus Instagram flyers and Facebook Events, presenting discovered/planned options for the user to pick; import the confirmation email right after a purchase/RSVP so it lands as ticketed/RSVP (Ticketmaster Discovery enrichment on import only); confirm attendance the day after each event (attended becomes a past story, skipped/missed never do); monthly past-history re-import per platform, preview first, deduped across platforms by event name + date + venue (the dedupe key carries no platform) with import:<platform> provenance kept.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { parseCsv } from './linkedinHistoryParse';

export type EventLifecycleStatus =
  | 'discovered'
  | 'planned'
  | 'option'
  | 'rsvp'
  | 'ticketed'
  | 'attended'
  | 'skipped'
  | 'missed'
  | 'cancelled';

export type PlatformEvent = {
  status: EventLifecycleStatus;
  name: string;
  /** ISO calendar date, YYYY-MM-DD. */
  date: string;
  venue?: string;
  city?: string;
  state?: string;
  group?: string;
  /** Relative to the parse-time "today": past shows vs upcoming tickets. */
  when: 'past' | 'upcoming';
};

export type EventParseResult = {
  events: PlatformEvent[];
  entries: ImportLoreEntry[];
  pastCount: number;
  upcomingCount: number;
  /** Discovered/option/skipped/missed/cancelled: previewed, never filed. */
  excludedCount: number;
  excluded: Array<{ name: string; date: string; status: EventLifecycleStatus }>;
  duplicateCount: number;
  rejected: Array<{ line: string; reason: string }>;
};



/**
 * Sync schedule (agent/user-initiated — credentials are session-only, so there is no background sync and no password/token is ever stored to automate one): daily ICS-feed poll + permanent snapshot (Luma iCal, Partiful calendar sync; secret feed URLs are credentials, never lore); weekly discovery crawl across Ticketmaster/Live Nation, Eventbrite, Meetup, then Luma, DICE, Partiful, Posh, Plots, plus Instagram flyers and Facebook Events, presenting discovered/planned options for the user to pick; import the confirmation email right after a purchase/RSVP so it lands as ticketed/RSVP (Ticketmaster Discovery enrichment on import only); confirm attendance the day after each event (attended becomes a past story, skipped/missed never do); monthly past-history re-import per platform, preview first, deduped across platforms by event name + date + venue (the dedupe key carries no platform) with import:<platform> provenance kept.
 */
export const EVENT_SYNC_SCHEDULE = [
  { cadence: 'daily', step: 'poll Luma personal iCal + Partiful calendar-sync ICS feeds and snapshot permanently (feeds may drop past events; Partiful Google sync is ~24h). Secret feed URLs are credentials — never lore' },
  { cadence: 'weekly', step: 'discovery crawl: Ticketmaster/Live Nation, Eventbrite, Meetup, then Luma, DICE, Partiful, Posh, Plots, plus Instagram flyers and Facebook Events; present discovered/planned options, user picks' },
  { cadence: 'on purchase/RSVP', step: 'import the confirmation email (or paste) so the pick lands as ticketed/RSVP (plan story); Ticketmaster Discovery enrichment (venue/image) on import only' },
  { cadence: 'day after event', step: 'confirm attendance: attended-confirmed becomes a past story; skipped/missed are excluded, never filed as attended' },
  { cadence: 'monthly', step: 'past-history re-import per platform (email/paste/export), preview first, dedupe across platforms by name + date + venue, keep all import:<platform> provenance' },
] as const;

export type EventPlatformId =
  | 'ticketmaster'
  | 'eventbrite'
  | 'meetup'
  | 'luma'
  | 'dice'
  | 'partiful'
  | 'posh'
  | 'plots'
  | 'fandango'
  | 'amc'
  | 'regal'
  | 'cinemark'
  | 'atom'
  | 'instagram-flyer'
  | 'facebook-events';

export type EventPlatform = {
  id: EventPlatformId;
  label: string;
  source: string;
  /** Where the user signs in to their own account (they type the password). */
  signInUrl: string;
  signInLabel: string;
  /** Honest API/export reality, shown in the UI and agent prompt. */
  apiNote: string;
  /** How to get the list once signed in. */
  pullNote: string;
  /** RSVP platforms never prove attendance; ticketed ones held a ticket. */
  kind: 'ticketed' | 'rsvp';
};

export const EVENT_PLATFORMS: EventPlatform[] = [
  {
    id: 'ticketmaster',
    label: 'Ticketmaster / Live Nation',
    source: 'import:ticketmaster',
    signInUrl: 'https://www.ticketmaster.com/member',
    signInLabel: 'Ticketmaster — My Tickets',
    apiNote:
      'No consumer my-tickets API: the Discovery API only enriches event/venue data, it cannot read your account. Fallback is confirmation emails, pasting My Tickets, or your agent reading read-only in your own signed-in session. Bot protection can block automated reading — never bypass it.',
    pullNote: 'Open My Tickets, then Past Events and Upcoming, and copy the list — or let your connected AI read it read-only in that same signed-in session.',
    kind: 'ticketed',
  },
  {
    id: 'eventbrite',
    label: 'Eventbrite',
    source: 'import:eventbrite',
    signInUrl: 'https://www.eventbrite.com/mytickets',
    signInLabel: 'Eventbrite — Tickets',
    apiNote:
      'Eventbrite API/webhooks are organizer-mode only — they do not expose your attendee history. Fallback: confirmation emails, per-order PDF, or paste your Tickets list. Never paste a token into LoreBook.',
    pullNote: 'Open Tickets, copy your past + upcoming registrations — or let your connected AI read them read-only in that same signed-in session.',
    kind: 'ticketed',
  },
  {
    id: 'meetup',
    label: 'Meetup',
    source: 'import:meetup',
    signInUrl: 'https://www.meetup.com/home/',
    signInLabel: 'Meetup — Your events',
    apiNote:
      'Meetup GraphQL consumer access requires Pro, so this is fallback only — LoreBook will not ask you to buy Pro. Confirmation emails, paste Your Events/RSVPs, or agent prompt.',
    pullNote: 'Open Your events / RSVPs, copy past + upcoming meetups with their groups — or let your connected AI read them read-only in that same signed-in session.',
    kind: 'rsvp',
  },
  {
    id: 'luma',
    label: 'Luma',
    source: 'import:luma',
    signInUrl: 'https://luma.com/home',
    signInLabel: 'Luma — Home',
    apiNote:
      'Luma is the exception: personal iCal feed (daily poll + snapshot) and optional official MCP for past+upcoming attending. The REST API key is Luma Plus organizer-only. Your secret feed URL is a credential — never lore.',
    pullNote: 'Connect your personal iCal feed for daily snapshot sync, use the official Luma MCP, or copy past + upcoming registrations with their calendars/hosts.',
    kind: 'rsvp',
  },
  {
    id: 'dice',
    label: 'DICE',
    source: 'import:dice',
    signInUrl: 'https://dice.fm/',
    signInLabel: 'DICE — your tickets',
    apiNote: 'No fan API (partner GraphQL only). Fallback: confirmation email or paste your DICE tickets/past events.',
    pullNote: 'Open your tickets / past events in DICE and copy the list.',
    kind: 'ticketed',
  },
  {
    id: 'partiful',
    label: 'Partiful',
    source: 'import:partiful',
    signInUrl: 'https://partiful.com/',
    signInLabel: 'Partiful — your events',
    apiNote:
      'No API/OAuth/webhooks, but Partiful has a private calendar-sync ICS feed: daily poll + snapshot (Google sync ~24h). Host guest-list CSV is other people\'s data, never imported. Secret feed URL is a credential — never lore.',
    pullNote: 'Connect your private calendar-sync ICS feed, or copy the parties you went to and are going to.',
    kind: 'rsvp',
  },
  {
    id: 'posh',
    label: 'Posh',
    source: 'import:posh',
    signInUrl: 'https://posh.vip/',
    signInLabel: 'Posh — your tickets',
    apiNote: 'No attendee API (organizer webhooks only). Fallback: confirmation email (no-reply@events.posh.vip), calendar, or paste.',
    pullNote: 'Open your tickets / past events in Posh and copy the list.',
    kind: 'ticketed',
  },
  {
    id: 'plots',
    label: 'Plots',
    source: 'import:plots',
    signInUrl: 'https://www.plots.events/',
    signInLabel: 'Plots — your events',
    apiNote: 'No API found (phone OTP only). Fallback: confirmation email or paste your Plots event URLs/list.',
    pullNote: 'Open your events in Plots and copy the list.',
    kind: 'rsvp',
  },
  {
    id: 'fandango',
    label: 'Fandango',
    source: 'import:fandango',
    signInUrl: 'https://www.fandango.com/',
    signInLabel: 'Fandango — your purchases',
    apiNote: 'No consumer my-tickets API found. Fallback: confirmation emails or paste your Fandango purchase history; guided own-account sign-in, session only.',
    pullNote: 'Open your Fandango purchases / past movies and copy the list (movie, date, theatre, city).',
    kind: 'ticketed',
  },
  {
    id: 'amc',
    label: 'AMC Theatres',
    source: 'import:amc',
    signInUrl: 'https://www.amctheatres.com/',
    signInLabel: 'AMC Theatres — your purchases',
    apiNote: 'No consumer my-tickets API found. Fallback: confirmation emails or paste your AMC Theatres purchase history; guided own-account sign-in, session only.',
    pullNote: 'Open your AMC Theatres purchases / past movies and copy the list (movie, date, theatre, city).',
    kind: 'ticketed',
  },
  {
    id: 'regal',
    label: 'Regal',
    source: 'import:regal',
    signInUrl: 'https://www.regmovies.com/',
    signInLabel: 'Regal — your purchases',
    apiNote: 'No consumer my-tickets API found. Fallback: confirmation emails or paste your Regal purchase history; guided own-account sign-in, session only.',
    pullNote: 'Open your Regal purchases / past movies and copy the list (movie, date, theatre, city).',
    kind: 'ticketed',
  },
  {
    id: 'cinemark',
    label: 'Cinemark',
    source: 'import:cinemark',
    signInUrl: 'https://www.cinemark.com/',
    signInLabel: 'Cinemark — your purchases',
    apiNote: 'No consumer my-tickets API found. Fallback: confirmation emails or paste your Cinemark purchase history; guided own-account sign-in, session only.',
    pullNote: 'Open your Cinemark purchases / past movies and copy the list (movie, date, theatre, city).',
    kind: 'ticketed',
  },
  {
    id: 'atom',
    label: 'Atom Tickets',
    source: 'import:atom',
    signInUrl: 'https://www.atomtickets.com/',
    signInLabel: 'Atom Tickets — your purchases',
    apiNote: 'No consumer my-tickets API found. Fallback: confirmation emails or paste your Atom Tickets purchase history; guided own-account sign-in, session only.',
    pullNote: 'Open your Atom Tickets purchases / past movies and copy the list (movie, date, theatre, city).',
    kind: 'ticketed',
  },
  {
    id: 'instagram-flyer',
    label: 'Instagram flyers',
    source: 'import:instagram-flyer',
    signInUrl: 'https://www.instagram.com/',
    signInLabel: 'Instagram — saved flyers',
    apiNote: 'Paste/share flyer OCR first: attach the flyer image in Import Lore and your connected AI reads it, preview before filing. No logged-in scraping product; Instagram Business Discovery is a prototype (Standard Access; Advanced Access + Business Verification for other users). DYI export also works.',
    pullNote: 'Attach or share the flyer image, or paste the caption (event, date, venue, city). One-click connect: copy the agent prompt and your AI does OCR + verification.',
    kind: 'rsvp',
  },
  {
    id: 'facebook-events',
    label: 'Facebook Events',
    source: 'import:facebook-events',
    signInUrl: 'https://www.facebook.com/events/',
    signInLabel: 'Facebook — your events',
    apiNote: 'DYI export only (Graph Events is Marketing Partners only); paste/share flyer OCR also works. No logged-in scraping product.',
    pullNote: 'Export your Facebook data (events) or paste the event list / attach the flyer image.',
    kind: 'rsvp',
  },
];

export function eventPlatform(id: EventPlatformId): EventPlatform {
  return EVENT_PLATFORMS.find((p) => p.id === id) ?? EVENT_PLATFORMS[0];
}

/** Filename / content sniff for the file-drop path. Deliberately narrow:
 *  a generic events CSV without a platform signal is not hijacked from
 *  the other importers. Returns the platform, or null. */
export function eventPlatformForFile(name: string, raw: string): EventPlatformId | null {
  if (!/\.(csv|json|txt|md)$/i.test(name)) return null;
  const byName: Array<[RegExp, EventPlatformId]> = [
    [/ticketmaster|live[\s_-]?nation|my[\s_-]?tickets/i, 'ticketmaster'],
    [/eventbrite/i, 'eventbrite'],
    [/meetup/i, 'meetup'],
    [/\bdice\b/i, 'dice'],
    [/partiful/i, 'partiful'],
    [/\bposh\b/i, 'posh'],
    [/\bplots\b/i, 'plots'],
    [/\bluma\b|lu\.ma/i, 'luma'],
    [/fandango/i, 'fandango'],
    [/\bamc\b|amctheatres/i, 'amc'],
    [/\bregal\b|regmovies/i, 'regal'],
    [/cinemark/i, 'cinemark'],
    [/atom[\s_-]?tickets/i, 'atom'],
    [/instagram.*flyer|flyer.*instagram/i, 'instagram-flyer'],
    [/facebook.*events/i, 'facebook-events'],
  ];
  for (const [pattern, id] of byName) {
    if (pattern.test(name)) return id;
  }
  const head = raw.slice(0, 4000);
  const byContent: Array<[RegExp, EventPlatformId]> = [
    [/ticketmaster|live nation/i, 'ticketmaster'],
    [/eventbrite/i, 'eventbrite'],
    [/meetup\.com/i, 'meetup'],
    [/dice\.fm/i, 'dice'],
    [/partiful\.com/i, 'partiful'],
    [/posh\.vip/i, 'posh'],
    [/plots\.events/i, 'plots'],
    [/luma\.com|lu\.ma/i, 'luma'],
    [/fandango\.com/i, 'fandango'],
    [/amctheatres\.com/i, 'amc'],
    [/regmovies\.com/i, 'regal'],
    [/cinemark\.com/i, 'cinemark'],
    [/atomtickets\.com/i, 'atom'],
  ];
  for (const [pattern, id] of byContent) {
    if (pattern.test(head)) return id;
  }
  // CSV whose headers are unmistakably a ticket list: Ticketmaster shape.
  const firstLine = head.split(/\r?\n/, 1)[0] ?? '';
  if (
    /\bevent\b/i.test(firstLine) &&
    /\bvenue\b/i.test(firstLine) &&
    /\b(date|order)\b/i.test(firstLine)
  ) {
    return 'ticketmaster';
  }
  return null;
}

export function isEventPlatformFile(name: string, raw: string): boolean {
  return eventPlatformForFile(name, raw) !== null;
}

/** Scrub anything that must never become lore from a free-text fragment:
 *  order numbers, barcodes / long digit runs, prices, emails, seat/row. */
export function scrubEventFragment(text: string): string {
  return text
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, ' ')
    .replace(/\border\s*(?:#|no\.?|number)?\s*[:#]?\s*[A-Z0-9-]{4,}/gi, ' ')
    .replace(/\bbarcode\s*[:#]?\s*[A-Z0-9-]{4,}/gi, ' ')
    .replace(/\b(?:section|sec\.?|row|seat)\s+[A-Z0-9]{1,4}\b/gi, ' ')
    .replace(/[$£€]\s?\d[\d,]*(?:\.\d{2})?/g, ' ')
    .replace(/\b\d{8,}\b/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim()
    .replace(/^[-–—|,;:]+|[-–—|,;:]+$/g, '')
    .trim();
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10,
  october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/** Validate a real calendar date; impossible dates (Feb 30) are rejected,
 *  never rolled over into a neighbouring month. */
function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Find the first recognisable date in a fragment. Supports ISO,
 *  "June 14, 2025" / "14 June 2025", and US M/D/YYYY. Returns the ISO
 *  date plus the fragment with the date text removed. */
function extractDate(text: string): { date: string; rest: string } | null {
  let m = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b/);
  if (m) {
    const date = isoDate(+m[1], +m[2], +m[3]);
    if (date) return { date, rest: text.replace(m[0], ' ') };
    return null;
  }
  m = text.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  if (m) {
    const date = isoDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    if (date) return { date, rest: text.replace(m[0], ' ') };
    return null;
  }
  m = text.match(/\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{4})\b/i);
  if (m) {
    const date = isoDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
    if (date) return { date, rest: text.replace(m[0], ' ') };
    return null;
  }
  m = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (m) {
    const date = isoDate(+m[3], +m[1], +m[2]);
    if (date) return { date, rest: text.replace(m[0], ' ') };
    return null;
  }
  return null;
}

const STATUS_PATTERNS: Array<[EventLifecycleStatus, RegExp]> = [
  ['cancelled', /\b(cancelled|canceled|refunded)\b/i],
  ['skipped', /\b(skipped|skip|did ?n[o']t go|no[- ]?show)\b/i],
  ['missed', /\b(missed|miss it|could ?n[o']t make it)\b/i],
  ['attended', /\b(attended|went|checked[- ]?in|was there)\b/i],
  ['option', /\b(option|interested|maybe|considering|waitlist(?:ed)?)\b/i],
  ['discovered', /\b(discovered|found|saved|bookmarked)\b/i],
  ['planned', /\b(planned|planning|going)\b/i],
  ['rsvp', /\b(rsvp(?:'d|ed)?|registered|signed up)\b/i],
  ['ticketed', /\b(ticket(?:s|ed)?|order confirmed|admission)\b/i],
];

export function detectEventStatus(text: string): EventLifecycleStatus | null {
  for (const [status, pattern] of STATUS_PATTERNS) {
    if (pattern.test(text)) return status;
  }
  return null;
}

function cleanField(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = scrubEventFragment(value);
  return cleaned || undefined;
}

/** Split "Event — Venue, City, ST" style fragments into name/venue/city. */
function splitNameVenue(fragment: string): {
  name: string;
  venue?: string;
  city?: string;
  state?: string;
} {
  const parts = fragment
    .split(/\s*(?:\||—|–|\bat\b|\bin\b)\s*/i)
    .map((p) => scrubEventFragment(p))
    .filter(Boolean);
  const name = parts[0] ?? '';
  let venue: string | undefined;
  let city: string | undefined;
  let state: string | undefined;
  const tail = parts.slice(1).join(', ');
  if (tail) {
    const segments = tail.split(',').map((s) => s.trim()).filter(Boolean);
    if (segments.length >= 3 && /^[A-Z]{2}$/.test(segments[segments.length - 1])) {
      state = segments.pop();
      city = segments.pop();
      venue = segments.join(', ') || undefined;
    } else if (segments.length === 2) {
      [venue, city] = segments;
    } else {
      venue = segments[0];
    }
  }
  return { name, venue, city, state };
}

type RawEvent = {
  name?: string;
  date?: string;
  venue?: string;
  city?: string;
  state?: string;
  /** Meetup group / Luma calendar / Partiful host — part of the chapter. */
  group?: string;
  status?: string;
};

function rawFromJsonItem(item: unknown): RawEvent | null {
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;
  const pick = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = obj[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    return undefined;
  };
  // Ticketmaster Discovery-API shape, if a user saved one: dates.start,
  // _embedded.venues[0]. Order/barcode/price fields are never read.
  let date = pick('date', 'eventDate', 'startDate', 'dateTime', 'localDate', 'start_at', 'starts_at');
  // Eventbrite: name/start are {text}/{utc,local} objects; venue is nested.
  const nameObj = obj.name as Record<string, unknown> | undefined;
  const startObj = obj.start as Record<string, unknown> | undefined;
  if (!date && startObj) {
    date =
      (typeof startObj.local === 'string' && startObj.local) ||
      (typeof startObj.utc === 'string' && startObj.utc) ||
      undefined;
  }
  const dates = obj.dates as Record<string, unknown> | undefined;
  const start = dates?.start as Record<string, unknown> | undefined;
  if (!date && start) {
    date =
      (typeof start.localDate === 'string' && start.localDate) ||
      (typeof start.dateTime === 'string' && start.dateTime) ||
      undefined;
  }
  let venue = pick('venue', 'venueName', 'location');
  let city = pick('city');
  let state = pick('state', 'stateCode');
  const embedded = obj._embedded as Record<string, unknown> | undefined;
  const venues = embedded?.venues as Array<Record<string, unknown>> | undefined;
  const firstVenue = Array.isArray(venues) ? venues[0] : undefined;
  if (firstVenue) {
    venue = venue ?? (typeof firstVenue.name === 'string' ? firstVenue.name : undefined);
    const cityObj = firstVenue.city as Record<string, unknown> | undefined;
    const stateObj = firstVenue.state as Record<string, unknown> | undefined;
    city = city ?? (typeof cityObj?.name === 'string' ? cityObj.name : undefined);
    state =
      state ??
      (typeof stateObj?.stateCode === 'string'
        ? stateObj.stateCode
        : typeof stateObj?.name === 'string'
          ? stateObj.name
          : undefined);
  }
  const venueObj = obj.venue as Record<string, unknown> | undefined;
  if (venueObj && typeof venueObj.name === 'string') {
    venue = venue ?? venueObj.name;
    const address = venueObj.address as Record<string, unknown> | undefined;
    city = city ?? (typeof address?.city === 'string' ? address.city : undefined);
    state = state ?? (typeof address?.region === 'string' ? address.region : undefined);
  }
  const groupObj = (obj.group ?? obj.calendar ?? obj.host) as Record<string, unknown> | undefined;
  const status = pick('status', 'rsvpStatus', 'attendance', 'state');
  const group =
    pick('groupName', 'calendarName', 'hostName') ??
    (typeof groupObj?.name === 'string' ? groupObj.name : undefined);
  const name =
    pick('eventName', 'event', 'title', 'artist') ??
    (typeof obj.name === 'string' ? obj.name : undefined) ??
    (typeof nameObj?.text === 'string' ? nameObj.text : undefined);
  if (!name && !date) return null;
  return { name, date, venue, city, state, group, status };
}

function collectRawEvents(node: unknown, out: RawEvent[], depth: number): void {
  if (depth > 8 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectRawEvents(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  // An order/RSVP wrapping its event: prefer the nested event object.
  const nested = obj.event;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const raw = rawFromJsonItem(nested);
    if (raw?.name && raw?.date) {
      out.push(raw);
      return;
    }
  }
  const raw = rawFromJsonItem(obj);
  if (raw?.name && raw?.date) {
    out.push(raw);
    return;
  }
  for (const value of Object.values(obj)) collectRawEvents(value, out, depth + 1);
}

function rawFromJson(raw: string): RawEvent[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const raws: RawEvent[] = [];
  collectRawEvents(parsed, raws, 0);
  return raws.length > 0 ? raws : null;
}

function rawFromCsv(raw: string): RawEvent[] | null {
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? '';
  if (!firstLine.includes(',')) return null;
  // A pasted event line contains commas and a date; a CSV header does not.
  if (extractDate(firstLine)) return null;
  if (!/\b(event|venue|date|artist|show)\b/i.test(firstLine)) return null;
  const rows = parseCsv(raw);
  if (rows.length === 0) return null;
  const field = (row: Record<string, string>, patterns: RegExp[]): string | undefined => {
    for (const [key, value] of Object.entries(row)) {
      if (patterns.some((p) => p.test(key)) && value.trim()) return value;
    }
    return undefined;
  };
  const raws = rows.map((row) => ({
    // Order/barcode/price/seat columns are deliberately never matched.
    name: field(row, [/event name/i, /event/i, /artist/i, /show/i, /^name$/i, /title/i]),
    date: field(row, [/event date/i, /start date/i, /date and time/i, /^date/i, /start/i]),
    venue: field(row, [/venue/i, /location/i]),
    city: field(row, [/^city/i]),
    state: field(row, [/^state/i]),
    group: field(row, [/group/i, /calendar/i, /host/i, /organizer/i]),
    status: field(row, [/status/i, /rsvp/i, /attendance/i]),
  }));
  return raws.some((r) => r.name || r.date) ? raws : null;
}

/**
 * Parse an event-platform list (Ticketmaster, Eventbrite, Meetup, DICE,
 * Partiful, Posh, Plots, Luma) — pasted lines, a saved
 * .csv, or .json — into dated, deduped lore entries. One story per show:
 * past shows as attended chapters, upcoming tickets as plans. Nothing is
 * invented: a line without a real date or an event name is rejected with
 * a reason, and order/barcode/price/seat details are scrubbed.
 *
 * `today` (YYYY-MM-DD) is injectable for tests; defaults to the local date.
 */
export function parseEventHistory(
  raw: string,
  platformId: EventPlatformId,
  today?: string,
): EventParseResult {
  const platform = eventPlatform(platformId);
  const todayIso =
    today ??
    (() => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    })();

  const rejected: EventParseResult['rejected'] = [];
  const candidates: RawEvent[] = [];

  const fromJson = rawFromJson(raw);
  const fromCsv = fromJson ? null : rawFromCsv(raw);
  if (fromJson || fromCsv) {
    candidates.push(...(fromJson ?? fromCsv ?? []));
  } else {
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim().replace(/^[-*•]\s*/, '');
      if (!line) continue;
      if (/^(past events|upcoming events|my tickets|order history)$/i.test(line)) continue;
      const found = extractDate(line);
      if (!found) {
        rejected.push({ line, reason: 'no recognisable event date — add the show date (e.g. 2025-06-14)' });
        continue;
      }
      const lineStatus = detectEventStatus(line) ?? undefined;
      const { name, venue, city, state } = splitNameVenue(
        found.rest.replace(/\b(attended|went|checked[- ]?in|skipped|missed|cancelled|canceled|interested|maybe|option|discovered|planned|going|rsvp(?:'d|ed)?|ticketed)\b/gi, ' '),
      );
      if (!name) {
        rejected.push({ line, reason: 'date found but no event name' });
        continue;
      }
      candidates.push({ name, date: found.date, venue, city, state, status: lineStatus });
    }
  }

  const seen = new Set<string>();
  const events: PlatformEvent[] = [];
  const excluded: EventParseResult['excluded'] = [];
  let duplicateCount = 0;
  for (const candidate of candidates) {
    const name = cleanField(candidate.name);
    const dateText = typeof candidate.date === 'string' ? candidate.date.trim() : '';
    const found = dateText ? extractDate(dateText) : null;
    const date = found?.date;
    if (!name) {
      rejected.push({ line: dateText || '(blank)', reason: 'no event name' });
      continue;
    }
    if (!date) {
      rejected.push({ line: name, reason: 'no valid event date — impossible or missing dates are never guessed' });
      continue;
    }
    const venue = cleanField(candidate.venue);
    const city = cleanField(candidate.city);
    const state = cleanField(candidate.state);
    const group = cleanField(candidate.group);
    const key = [name, date, venue ?? '']
      .map((s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
      .join('|');
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    const when = date < todayIso ? 'past' : 'upcoming';
    const detected = candidate.status ? detectEventStatus(candidate.status) : null;
    // Default: a past ticket/RSVP list entry is treated as attended only
    // for ticketed platforms; RSVP platforms stay honest (RSVP wording).
    // Explicit discovered/option/skipped/missed/cancelled always wins.
    const status: EventLifecycleStatus =
      detected ??
      (when === 'past'
        ? platform.kind === 'ticketed'
          ? 'attended'
          : 'rsvp'
        : platform.kind === 'ticketed'
          ? 'ticketed'
          : 'rsvp');
    if (['discovered', 'option', 'skipped', 'missed', 'cancelled'].includes(status)) {
      excluded.push({ name, date, status });
      continue;
    }
    // A past event only becomes a story when attendance is confirmed
    // (attended, or a held ticket on a ticketed platform). Past RSVP /
    // planned entries are previewed as excluded, never filed as attended.
    if (when === 'past' && status !== 'attended') {
      excluded.push({ name, date, status });
      continue;
    }
    events.push({ name, date, venue, city, state, group, status, when });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));

  const entries: ImportLoreEntry[] = events.map((event) => {
    const place = [event.venue, [event.city, event.state].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(', ');
    const withGroup = event.group ? ` (${event.group})` : '';
    const text =
      event.when === 'past'
        ? `Went to ${event.name}${withGroup}${place ? ` at ${place}` : ''} on ${event.date}. (${platform.label} attended event)`
        : event.status === 'planned'
          ? `Planning to go to ${event.name}${withGroup}${place ? ` at ${place}` : ''} on ${event.date}. (${platform.label} planned event)`
          : event.status === 'ticketed'
          ? `Has tickets to ${event.name}${withGroup}${place ? ` at ${place}` : ''} on ${event.date}. (${platform.label} upcoming event)`
          : `RSVP'd to ${event.name}${withGroup}${place ? ` at ${place}` : ''} on ${event.date}. (${platform.label} upcoming event)`;
    return { text, occurredAt: event.date, source: platform.source };
  });

  return {
    events,
    entries,
    pastCount: events.filter((e) => e.when === 'past').length,
    upcomingCount: events.filter((e) => e.when === 'upcoming').length,
    excludedCount: excluded.length,
    excluded: excluded.sort((a, b) => a.date.localeCompare(b.date)),
    duplicateCount,
    rejected,
  };
}
