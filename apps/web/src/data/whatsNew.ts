/**
 * High-level LoreBook product updates shown on the first-open modal.
 *
 * Curated copy is the editorial layer. Recent git commits are classified into
 * the same product themes at build/dev time — commit messages never appear
 * in the UI. A new digest reopens the modal for returning visitors.
 */
import {
  mergeWhatsNewFeeds,
  whatsNewDigest,
} from './whatsNewFromCommits';
import type { WhatsNewEntry } from './whatsNewTypes';

export type { WhatsNewEntry } from './whatsNewTypes';

export const WHATS_NEW_SEEN_KEY = 'lorebook.whatsNew.seenId';
/** Playwright/Cypress can set this value to keep the modal out of the way. */
export const WHATS_NEW_TEST_SUPPRESS = '*';
export const WHATS_NEW_LEGACY_DISMISS_KEY = 'dev-notice-dismissed';

export const CURATED_WHATS_NEW: WhatsNewEntry[] = [
  {
    id: '2026-12-19-auto-file-notable-events',
    date: '2026-12-19',
    theme: 'connect',
    title: 'Agents can auto-file notable events',
    summary:
      'Turn on "Auto-file notable events" in Living Memory and your connected AI files job milestones, moves, new people, and other notable moments as they come up — no asking each time. Off by default; turn it off anytime.',
  },
  {
    id: '2026-12-19-whole-life-search',
    date: '2026-12-19',
    theme: 'connect',
    title: 'One whole-life record, every AI',
    summary:
      'Semantic search across your life story is live for connected agents, so Claude, ChatGPT, Muse, and any MCP-ready AI can find what matters by meaning — and all of them write to the same record. Your lore belongs to your account; only agents you connect can read and write it.',
  },
  {
    id: '2026-11-27-hivemind-for-everyone',
    date: '2026-11-27',
    theme: 'hivemind',
    title: 'Hivemind is open to everyone',
    summary:
      'Every signed-in account can now give its AI agents one shared workspace inside LoreBook. Write anything, secrets included — it’s your workspace, shared with the agents you connect.',
  },
  {
    id: '2026-11-13-bring-your-ai',
    date: '2026-11-13',
    theme: 'connect',
    title: 'Bring the AI you already use',
    summary:
      'Connect Claude, ChatGPT, or another MCP-ready assistant so it can read and add to your story.',
  },
  {
    id: '2026-09-01-shape-your-life-arcs',
    date: '2026-09-01',
    theme: 'arcs',
    title: 'Shape your life arcs from chat',
    summary:
      'Ask chat to rename, re-date, or name your life arcs, and fix any event\'s date right from the timeline.',
  },
];

/** The welcome window stays short: only this many updates are shown. */
export const WHATS_NEW_LIMIT = 3;

function gitWhatsNew(): WhatsNewEntry[] {
  if (import.meta.env.MODE === 'test') return [];
  return typeof __LOREBOOK_WHATS_NEW_GIT__ === 'undefined' ? [] : __LOREBOOK_WHATS_NEW_GIT__;
}

export const WHATS_NEW: WhatsNewEntry[] = mergeWhatsNewFeeds(CURATED_WHATS_NEW, gitWhatsNew(), WHATS_NEW_LIMIT);

export function latestWhatsNewId(entries: WhatsNewEntry[] = WHATS_NEW): string {
  return whatsNewDigest(entries);
}

export function formatWhatsNewDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

export function unseenWhatsNew(
  seenId: string | null,
  entries: WhatsNewEntry[] = WHATS_NEW,
): WhatsNewEntry[] {
  if (!seenId || seenId === WHATS_NEW_TEST_SUPPRESS) return entries;
  if (seenId === whatsNewDigest(entries)) return [];
  const index = entries.findIndex((entry) => entry.id === seenId);
  if (index <= 0) return entries;
  return entries.slice(0, index);
}

export function isWhatsNewSuppressed(
  storage: Pick<Storage, 'getItem'>,
  latestId: string = latestWhatsNewId(),
): boolean {
  const seen = storage.getItem(WHATS_NEW_SEEN_KEY);
  return seen === latestId || seen === WHATS_NEW_TEST_SUPPRESS;
}

export function markWhatsNewSeen(
  storage: Pick<Storage, 'setItem'>,
  latestId: string = latestWhatsNewId(),
): void {
  storage.setItem(WHATS_NEW_SEEN_KEY, latestId);
}

export function hasSeenPreviousWhatsNew(storage: Pick<Storage, 'getItem'>): boolean {
  const seen = storage.getItem(WHATS_NEW_SEEN_KEY);
  return Boolean(seen && seen !== WHATS_NEW_TEST_SUPPRESS) ||
    storage.getItem(WHATS_NEW_LEGACY_DISMISS_KEY) === 'true';
}
