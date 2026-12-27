/**
 * Messages import — WhatsApp / Discord / Messenger / iMessage export files
 * become dated stories from the user's OWN messages only.
 *
 * Privacy contract:
 * - Own messages only. Other people's messages are never quoted, never
 *   themed, and their names never appear in lore text. Formats that carry
 *   a sender on every message (WhatsApp .txt, Messenger message_*.json,
 *   DiscordChatExporter JSON, iMessage exports) require the user's own
 *   name/handle (typed in the import card) and keep only exact matches.
 *   Discord's official data package (messages/…/messages.json) contains
 *   only the account owner's messages by construction.
 * - Sensitive filtering: codes, password/secret-shaped text, card numbers,
 *   SSN-shaped numbers, email addresses, and phone numbers drop the whole
 *   message. Nothing is redacted-and-kept; it is dropped.
 * - Aggregate first: own messages cluster by year + theme into previewable
 *   stories (like ChatGPT import), with at most one short snippet of the
 *   user's own words per story. Conversation counts are reported, never
 *   conversation partner names.
 * - Parsed in the browser; preview first; duplicates merge and the Memory
 *   Review Queue guards canon. Provenance import:whatsapp / import:discord
 *   / import:messenger / import:imessage.
 *
 * HONESTY: built from documented export shapes + synthetic fixtures, not
 * yet tested against real exports from each platform. Preview is the gate.
 */

import type { ImportLoreEntry } from './importLoreParse';
import { classifyChatGptTheme, looksLikeSecret } from './chatgptHistoryParse';

export type MessagesPlatform = 'whatsapp' | 'discord' | 'messenger' | 'imessage';

export type MessagesParseResult = {
  entries: ImportLoreEntry[];
  platform: MessagesPlatform;
  /** The user's own messages kept after filtering/dedupe. */
  ownMessages: number;
  /** Other people's messages seen and excluded (never quoted). */
  othersExcluded: number;
  /** Own messages dropped as sensitive (codes/secrets/payment/…). */
  droppedSensitive: number;
  conversations: number;
  /** True when the format needs the user's name and none matched. */
  needsOwnName: boolean;
  provenance: string;
};

type OwnMessage = { date: Date; text: string; conversation: string };

const SENSITIVE =
  /\b(password|passcode|verification code|security code|one[- ]time|otp|api[- ]?key|access token|secret|ssn|social security|card number|cvv|routing number|account number)\b/i;
const CARD_SHAPE = /\b(?:\d[ -]?){13,19}\b/;
const SSN_SHAPE = /\b\d{3}-\d{2}-\d{4}\b/;
const EMAIL_SHAPE = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PHONE_SHAPE = /(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}\b/;
const BARE_CODE = /^\D{0,24}\b\d{4,8}\b\D{0,24}$/;

export function looksSensitiveMessage(text: string): boolean {
  return (
    looksLikeSecret(text) ||
    SENSITIVE.test(text) ||
    CARD_SHAPE.test(text) ||
    SSN_SHAPE.test(text) ||
    EMAIL_SHAPE.test(text) ||
    PHONE_SHAPE.test(text) ||
    BARE_CODE.test(text)
  );
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function validDate(d: Date | null): Date | null {
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  return y >= 1990 && y <= 2100 ? d : null;
}

/** WhatsApp / iMessage text lines: "[1/2/24, 3:04:05 PM] Name: text" or
 *  "1/2/24, 15:04 - Name: text" or "2024-01-02 15:04:05 Name: text". */
function parseChatText(
  raw: string,
  ownNames: Set<string>,
  conversation: string,
  out: OwnMessage[],
  counters: { others: number },
): void {
  const linePatterns = [
    /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\]\s*([^:]{1,60}):\s*(.*)$/i,
    /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\s*-\s*([^:]{1,60}):\s*(.*)$/i,
  ];
  const isoPattern =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?\s+([^:]{1,60}):\s*(.*)$/;
  let current: { date: Date; sender: string; text: string } | null = null;
  const flush = () => {
    if (!current) return;
    const sender = clean(current.sender);
    if (ownNames.has(sender.toLowerCase())) {
      const text = clean(current.text);
      if (text) out.push({ date: current.date, text, conversation });
    } else {
      counters.others += 1;
    }
    current = null;
  };
  for (const line of raw.split(/\r?\n/)) {
    let matched = false;
    for (const pattern of linePatterns) {
      const m = line.match(pattern);
      if (!m) continue;
      matched = true;
      flush();
      let [, mo, day, year, hour, minute, ampm, sender, text] = m;
      let h = Number(hour);
      if (ampm) {
        if (/pm/i.test(ampm) && h < 12) h += 12;
        if (/am/i.test(ampm) && h === 12) h = 0;
      }
      const y = Number(year) < 100 ? 2000 + Number(year) : Number(year);
      const date = validDate(new Date(y, Number(mo) - 1, Number(day), h, Number(minute)));
      if (date) current = { date, sender, text };
      break;
    }
    if (matched) continue;
    const iso = line.match(isoPattern);
    if (iso) {
      flush();
      const [, y, mo, day, h, minute, sender, text] = iso;
      const date = validDate(new Date(Number(y), Number(mo) - 1, Number(day), Number(h), Number(minute)));
      if (date) current = { date, sender, text };
      continue;
    }
    // Continuation line of the previous message.
    if (current && line.trim()) current.text += ` ${line.trim()}`;
  }
  flush();
}

function senderNameOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return String(obj.name ?? obj.username ?? obj.id ?? '');
  }
  return '';
}

/** Messenger DYI + Discord package/exporter + iMessage JSON shapes. */
function parseMessagesJson(
  raw: string,
  ownNames: Set<string>,
  conversation: string,
  out: OwnMessage[],
  counters: { others: number },
): MessagesPlatform | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const root = parsed as Record<string, unknown> | unknown[] | null;

  // Messenger: { participants: [...], messages: [{sender_name, timestamp_ms, content}] }
  if (root && !Array.isArray(root) && Array.isArray(root.messages) && Array.isArray(root.participants)) {
    for (const item of root.messages as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      const sender = clean(String(msg.sender_name ?? ''));
      const text = typeof msg.content === 'string' ? clean(msg.content) : '';
      const date = validDate(
        typeof msg.timestamp_ms === 'number' ? new Date(msg.timestamp_ms) : null,
      );
      if (!date || !text) continue;
      if (ownNames.has(sender.toLowerCase())) out.push({ date, text, conversation });
      else counters.others += 1;
    }
    return 'messenger';
  }

  // DiscordChatExporter: { messages: [{author:{name}, timestamp, content}] }
  if (root && !Array.isArray(root) && Array.isArray(root.messages)) {
    for (const item of root.messages as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      const sender = clean(senderNameOf(msg.author));
      const text = typeof msg.content === 'string' ? clean(msg.content) : '';
      const date = validDate(
        typeof msg.timestamp === 'string' ? new Date(msg.timestamp) : null,
      );
      if (!date || !text) continue;
      if (ownNames.has(sender.toLowerCase())) out.push({ date, text, conversation });
      else counters.others += 1;
    }
    return 'discord';
  }

  // Discord data package: [{ID, Timestamp, Contents, Attachments}] — own
  // messages only by construction; no sender field exists to filter on.
  if (Array.isArray(root)) {
    let sawDiscordShape = false;
    for (const item of root) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      if (!('Contents' in msg) && !('Timestamp' in msg)) continue;
      sawDiscordShape = true;
      const text = typeof msg.Contents === 'string' ? clean(msg.Contents) : '';
      const date = validDate(
        typeof msg.Timestamp === 'string' ? new Date(msg.Timestamp) : null,
      );
      if (date && text) out.push({ date, text, conversation });
    }
    if (sawDiscordShape) return 'discord';

    // Generic/iMessage JSON: [{sender|from|author, date|timestamp, text|body}]
    let sawGeneric = false;
    for (const item of root) {
      if (!item || typeof item !== 'object') continue;
      const msg = item as Record<string, unknown>;
      const sender = clean(senderNameOf(msg.sender ?? msg.from ?? msg.author));
      const textRaw = msg.text ?? msg.body ?? msg.content;
      const text = typeof textRaw === 'string' ? clean(textRaw) : '';
      const dateRaw = msg.date ?? msg.timestamp ?? msg.time;
      const date = validDate(
        typeof dateRaw === 'string'
          ? new Date(dateRaw)
          : typeof dateRaw === 'number'
            ? new Date(dateRaw < 1e12 ? dateRaw * 1000 : dateRaw)
            : null,
      );
      if (!sender || !date || !text) continue;
      sawGeneric = true;
      if (ownNames.has(sender.toLowerCase()) || /^(me|you|self)$/i.test(sender)) {
        out.push({ date, text, conversation });
      } else counters.others += 1;
    }
    if (sawGeneric) return 'imessage';
  }
  return null;
}

const THEME_LABEL: Record<string, string> = {
  making: 'things I was building and coding',
  work: 'work and career',
  school: 'school life',
  music: 'music',
  travel: 'travel',
  health: 'health and training',
  money: 'money',
  life: 'everyday life',
};

const PLATFORM_LABEL: Record<MessagesPlatform, string> = {
  whatsapp: 'WhatsApp',
  discord: 'Discord',
  messenger: 'Messenger',
  imessage: 'iMessage',
};

export function isMessagesFile(name: string, raw: string): boolean {
  const head = raw.slice(0, 30_000);
  if (/(^|\/)(_chat\.txt|.*whatsapp.*\.txt)$/i.test(name)) return true;
  if (/message_\d+\.json$/i.test(name) && /"sender_name"\s*:/.test(head)) return true;
  if (/messages\.json$/i.test(name) && /"(Contents|author)"\s*:/.test(head)) return true;
  if (/imessage/i.test(name) && /\.(txt|json|csv)$/i.test(name)) return true;
  // WhatsApp text shape under any .txt name.
  if (
    /\.txt$/i.test(name) &&
    /^\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}/m.test(head) &&
    /:\s+\S/.test(head)
  ) {
    return true;
  }
  return /"sender_name"\s*:/.test(head) && /"timestamp_ms"\s*:/.test(head);
}

/** Zip members worth extracting; media/attachments are skipped unread. */
export function isMessagesZipMember(name: string): boolean {
  return /(^|\/)(_chat\.txt|message_\d+\.json|messages\.json)$/i.test(name);
}

export function parseMessagesHistory(
  files: Array<{ name: string; text: string }>,
  ownNameInput: string,
): MessagesParseResult {
  const ownNames = new Set(
    ownNameInput
      .split(',')
      .map((n) => clean(n).toLowerCase())
      .filter(Boolean),
  );
  // iMessage exports commonly label the owner "Me".
  ownNames.add('me');
  ownNames.add('you');

  const collected: OwnMessage[] = [];
  const counters = { others: 0 };
  let platform: MessagesPlatform = 'whatsapp';

  files.forEach((file, index) => {
    const conversation = `conversation-${index}`;
    if (/\.json$/i.test(file.name) || /^\s*[[{]\s*[[{"]/.test(file.text)) {
      const detected = parseMessagesJson(file.text, ownNames, conversation, collected, counters);
      if (detected) platform = detected;
    } else {
      if (/imessage/i.test(file.name)) platform = 'imessage';
      parseChatText(file.text, ownNames, conversation, collected, counters);
    }
  });

  // Sensitive filtering + dedupe (overlapping exports repeat messages).
  const seen = new Set<string>();
  const kept: OwnMessage[] = [];
  let droppedSensitive = 0;
  for (const msg of collected) {
    if (looksSensitiveMessage(msg.text)) {
      droppedSensitive += 1;
      continue;
    }
    if (/^(<media omitted>|image omitted|video omitted|audio omitted|sticker omitted|gif omitted)$/i.test(msg.text)) continue;
    const key = `${msg.date.toISOString()}|${msg.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(msg);
  }
  kept.sort((a, b) => a.date.getTime() - b.date.getTime());

  const provenance = `import:${platform}`;
  const clusters = new Map<string, OwnMessage[]>();
  for (const msg of kept) {
    const theme = classifyChatGptTheme(msg.text);
    const key = `${msg.date.getFullYear()}:${theme}`;
    clusters.set(key, [...(clusters.get(key) ?? []), msg]);
  }
  const entries: ImportLoreEntry[] = [...clusters.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => {
      const [year, theme] = key.split(':');
      const snippet = items.find((i) => i.text.length >= 24)?.text ?? items[0].text;
      const conversations = new Set(items.map((i) => i.conversation)).size;
      return {
        text:
          `In ${year}, my own ${PLATFORM_LABEL[platform]} messages show ${THEME_LABEL[theme] ?? 'everyday life'} ` +
          `(${items.length} of my messages${conversations > 1 ? ` across ${conversations} conversations` : ''}). ` +
          `I was writing things like: "${snippet.slice(0, 160)}"`,
        occurredAt: items[0].date.toISOString().slice(0, 10),
        source: provenance,
      };
    });

  return {
    entries,
    platform,
    ownMessages: kept.length,
    othersExcluded: counters.others,
    droppedSensitive,
    conversations: new Set(kept.map((m) => m.conversation)).size,
    needsOwnName: kept.length === 0 && counters.others > 0,
    provenance,
  };
}
