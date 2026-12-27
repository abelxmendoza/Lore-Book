/**
 * ChatGPT history import — turn a ChatGPT data export into dated life stories.
 *
 * Large-export friendly by design, mirroring email/social history import:
 * - User drops the export .zip as-is (see largeZip.ts: only the
 *   conversations*.json members are read, in the browser; media and every
 *   other member are skipped without being read) or a conversations.json.
 * - Only the user's own messages are read. Assistant/system/tool turns are
 *   never turned into lore — they are the model's words, not the user's life.
 * - Secrets are dropped: verification codes, password resets, API keys,
 *   tokens, and credential-looking text never become stories.
 * - Conversations cluster by year + theme into a small set of previewable
 *   stories imported through /api/import/lore (provenance import:chatgpt);
 *   duplicates merge and the Memory Review Queue guards canon.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type ChatGptTheme =
  | 'making'
  | 'work'
  | 'school'
  | 'music'
  | 'travel'
  | 'health'
  | 'money'
  | 'life';

export type ChatGptConversation = {
  title: string;
  date: Date;
  /** The user's own messages only, secrets already dropped, deduped. */
  userTexts: string[];
  theme: ChatGptTheme;
};

export type ChatGptParseResult = {
  conversations: ChatGptConversation[];
  entries: ImportLoreEntry[];
  /** User messages dropped because they looked like codes/secrets. */
  droppedSecrets: number;
  /** Conversations skipped for having no usable date. */
  undated: number;
};

const SECRET_TEXT =
  /\b(verification code|security code|one[- ]time (code|password)|password reset|reset your password|sign[- ]in attempt|security alert|api[- ]?key|access token|secret key|private key|my password is)\b/i;
// Credential-shaped strings, wherever they appear in a user message.
const SECRET_SHAPE =
  /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)\b/;

export function looksLikeSecret(text: string): boolean {
  return SECRET_TEXT.test(text) || SECRET_SHAPE.test(text);
}

const THEME_RULES: Array<[ChatGptTheme, RegExp]> = [
  ['music', /\b(single|album|song|spotify|track|gig|concert|bass|synth|lyrics|chords?)\b/i],
  ['making', /\b(robot|robotics|drone|built|building|prototype|hackathon|code|coding|bug|debug|python|javascript|typescript|app|website|shipped|launched)\b/i],
  ['school', /\b(university|college|school|graduat|semester|course|student|degree|homework|exam|thesis)\b/i],
  ['work', /\b(new job|started at|promotion|work|career|hired|team|interview|resume|manager)\b/i],
  ['travel', /\b(trip|flight|travel|vacation|visited|road trip|hotel|itinerary)\b/i],
  ['health', /\b(gym|training|marathon|workout|doctor|dentist|sleep|diet|therapy|health)\b/i],
  ['money', /\b(budget|rent|loan|debt|invest|stocks?|salary|taxes|bank|credit card)\b/i],
];

export function classifyChatGptTheme(text: string): ChatGptTheme {
  for (const [theme, rule] of THEME_RULES) if (rule.test(text)) return theme;
  return 'life';
}

function toDate(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value; // epoch seconds vs ms
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Text parts of one message's content, whatever shape the export used. */
function messageParts(content: unknown): string[] {
  if (!content || typeof content !== 'object') return [];
  const obj = content as Record<string, unknown>;
  const parts: string[] = [];
  if (Array.isArray(obj.parts)) {
    for (const part of obj.parts) {
      if (typeof part === 'string') parts.push(part);
      // Non-string parts are image/file pointers — media, never lore.
    }
  }
  if (typeof obj.text === 'string') parts.push(obj.text);
  return parts;
}

function userTextsOf(conversation: Record<string, unknown>): string[] {
  const texts: string[] = [];
  const collect = (message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as Record<string, unknown>;
    const author = msg.author as Record<string, unknown> | undefined;
    if (author?.role !== 'user') return; // assistant/system/tool: not the user's life
    for (const part of messageParts(msg.content)) {
      const text = cleanText(part);
      if (text) texts.push(text);
    }
  };
  // Canonical export shape: mapping of node id -> { message, parent, children }.
  const mapping = conversation.mapping;
  if (mapping && typeof mapping === 'object') {
    for (const node of Object.values(mapping as Record<string, unknown>)) {
      if (node && typeof node === 'object') collect((node as Record<string, unknown>).message);
    }
  }
  // Some exports/tools flatten to a messages array instead.
  if (Array.isArray(conversation.messages)) {
    for (const message of conversation.messages) collect(message);
  }
  return texts;
}

/**
 * Parse one conversations.json payload (already JSON.parsed). Split exports
 * (conversations-000.json, conversations-001.json, …) go through
 * parseChatGptHistory, which merges and dedupes across files.
 */
export function parseChatGptConversations(
  parsed: unknown,
  source = 'import:chatgpt',
): ChatGptParseResult {
  const list = Array.isArray(parsed) ? parsed : [];
  const conversations: ChatGptConversation[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let undated = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const conv = item as Record<string, unknown>;
    const date = toDate(conv.create_time ?? conv.createTime ?? conv.created_at);
    if (!date) {
      undated += 1;
      continue;
    }
    const rawTitle = typeof conv.title === 'string' ? cleanText(conv.title) : '';
    const title = rawTitle && !looksLikeSecret(rawTitle) ? rawTitle.slice(0, 80) : 'Untitled chat';

    const userTexts: string[] = [];
    const seenTexts = new Set<string>();
    let droppedHere = 0;
    for (const text of userTextsOf(conv)) {
      if (looksLikeSecret(text)) {
        droppedSecrets += 1;
        droppedHere += 1;
        continue;
      }
      const key = text.toLowerCase();
      if (seenTexts.has(key)) continue;
      seenTexts.add(key);
      userTexts.push(text.slice(0, 500));
    }
    if (userTexts.length === 0 && title === 'Untitled chat') continue;
    // Every user message was a secret: the title alone is not lore.
    if (userTexts.length === 0 && droppedHere > 0) continue;

    // Dedupe the same conversation appearing in overlapping export files.
    const dedupeKey = `${date.toISOString()}|${title.toLowerCase()}|${(userTexts[0] ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    conversations.push({
      title,
      date,
      userTexts,
      theme: classifyChatGptTheme(`${title} ${userTexts.slice(0, 3).join(' ')}`),
    });
  }

  conversations.sort((a, b) => a.date.getTime() - b.date.getTime());
  return {
    conversations,
    entries: chatGptConversationsToStories(conversations, source),
    droppedSecrets,
    undated,
  };
}

const THEME_LABEL: Record<ChatGptTheme, string> = {
  making: 'things I was building and coding',
  work: 'work and career',
  school: 'school life',
  music: 'music',
  travel: 'travel',
  health: 'health and training',
  money: 'money',
  life: 'life',
};

/** Cluster conversations into one dated story per year + theme. */
export function chatGptConversationsToStories(
  conversations: ChatGptConversation[],
  source = 'import:chatgpt',
  providerLabel = 'ChatGPT',
): ImportLoreEntry[] {
  const clusters = new Map<string, ChatGptConversation[]>();
  for (const conv of conversations) {
    const key = `${conv.date.getFullYear()}:${conv.theme}`;
    clusters.set(key, [...(clusters.get(key) ?? []), conv]);
  }
  return [...clusters.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => {
      const [year, theme] = key.split(':') as [string, ChatGptTheme];
      const titles = [...new Set(items.map((i) => i.title))].slice(0, 4);
      const examples = titles.map((t) => `"${t}"`).join(', ');
      const snippet = items.find((i) => i.userTexts.length > 0)?.userTexts[0];
      const earliest = items.reduce((a, b) => (a.date < b.date ? a : b));
      const count = `${items.length} ${items.length === 1 ? 'conversation' : 'conversations'}`;
      return {
        text:
          `In ${year}, my ${providerLabel} conversations show ${THEME_LABEL[theme]} (${count}, e.g. ${examples}).` +
          (snippet ? ` I was asking things like: "${snippet.slice(0, 160)}"` : ''),
        occurredAt: earliest.date.toISOString().slice(0, 10),
        source,
      };
    });
}

/** Per-year conversation counts for the preview ("2023: 412 chats → 6 stories"). */
export function chatGptYearSummary(
  conversations: ChatGptConversation[],
): Array<{ year: number; conversations: number; stories: number }> {
  const byYear = new Map<number, { conversations: number; themes: Set<ChatGptTheme> }>();
  for (const conv of conversations) {
    const year = conv.date.getFullYear();
    const bucket = byYear.get(year) ?? { conversations: 0, themes: new Set<ChatGptTheme>() };
    bucket.conversations += 1;
    bucket.themes.add(conv.theme);
    byYear.set(year, bucket);
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, bucket]) => ({
      year,
      conversations: bucket.conversations,
      stories: bucket.themes.size,
    }));
}

export function isChatGptFileName(name: string): boolean {
  return /(^|\/)conversations[^/]*\.json$/i.test(name) || /chatgpt.*\.json$/i.test(name);
}

/** Content sniff for a conversations.json dropped under another name. */
export function looksLikeChatGptExport(raw: string): boolean {
  const head = raw.slice(0, 20_000);
  return /"mapping"\s*:/.test(head) && /"create_time"\s*:/.test(head);
}

export function isChatGptFile(name: string, raw: string): boolean {
  return isChatGptFileName(name) || looksLikeChatGptExport(raw);
}

/**
 * Parse one or more conversations*.json texts (a split export has several),
 * merging and deduping across files so a huge history becomes tens of
 * previewable stories, not thousands of memories.
 */
export function parseChatGptHistory(
  rawTexts: string[],
  source = 'import:chatgpt',
): ChatGptParseResult {
  const merged: ChatGptConversation[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let undated = 0;
  for (const raw of rawTexts) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue; // unreadable member: skip it, keep the rest of the export
    }
    const result = parseChatGptConversations(parsed, source);
    droppedSecrets += result.droppedSecrets;
    undated += result.undated;
    for (const conv of result.conversations) {
      const key = `${conv.date.toISOString()}|${conv.title.toLowerCase()}|${(conv.userTexts[0] ?? '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(conv);
    }
  }
  merged.sort((a, b) => a.date.getTime() - b.date.getTime());
  return {
    conversations: merged,
    entries: chatGptConversationsToStories(merged, source),
    droppedSecrets,
    undated,
  };
}
