/**
 * Claude history import — turn a Claude data export into dated life stories.
 *
 * Mirrors the ChatGPT importer pattern (chatgptHistoryParse.ts):
 * - User drops the export .zip as-is (only conversations*.json members are
 *   read, in the browser; projects/users/media members are skipped unread)
 *   or a conversations.json directly.
 * - Only the user's own ("human") messages are read. Assistant turns are
 *   never turned into lore — they are the model's words, not the user's life.
 * - Secrets are dropped with the same rules as ChatGPT import.
 * - Conversations cluster by year + theme into previewable stories imported
 *   through /api/import/lore (provenance import:claude); duplicates merge
 *   and the Memory Review Queue guards canon.
 *
 * HONESTY: this parser is built from the documented/observed Claude export
 * shape (conversations.json: [{ name, created_at, chat_messages: [{ sender:
 * 'human' | 'assistant', text, content: [{ type: 'text', text }] }] }]) and
 * synthetic fixtures. It has NOT yet been tested against a real Claude
 * export. The UI says so, and preview-before-import is the safety net: if a
 * real export previews empty or wrong, nothing is filed.
 */

import type { ImportLoreEntry } from './importLoreParse';
import {
  chatGptConversationsToStories,
  classifyChatGptTheme,
  looksLikeSecret,
  type ChatGptConversation,
} from './chatgptHistoryParse';

export type ClaudeParseResult = {
  conversations: ChatGptConversation[];
  entries: ImportLoreEntry[];
  droppedSecrets: number;
  undated: number;
};

function toDate(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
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

/** Text of one Claude message: `text` field and/or text content blocks. */
function messageTexts(message: Record<string, unknown>): string[] {
  // Claude exports duplicate the message in `text` and in text content
  // blocks — prefer the blocks, fall back to `text`, never count both.
  const texts: string[] = [];
  if (Array.isArray(message.content)) {
    for (const block of message.content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as Record<string, unknown>;
      // Only text blocks; tool_use/tool_result/image blocks are not lore.
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) texts.push(b.text);
    }
  }
  if (texts.length === 0 && typeof message.text === 'string' && message.text.trim()) {
    texts.push(message.text);
  }
  return texts;
}

function humanTextsOf(conversation: Record<string, unknown>): string[] {
  const texts: string[] = [];
  const messages = conversation.chat_messages ?? conversation.messages;
  if (!Array.isArray(messages)) return texts;
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const msg = message as Record<string, unknown>;
    // Claude exports mark the user as sender: 'human'. Anything else
    // (assistant, tool) is the model's words, not the user's life.
    if (msg.sender !== 'human') continue;
    for (const part of messageTexts(msg)) {
      const text = cleanText(part);
      if (text) texts.push(text);
    }
  }
  return texts;
}

/** Parse one Claude conversations.json payload (already JSON.parsed). */
export function parseClaudeConversations(
  parsed: unknown,
  source = 'import:claude',
): ClaudeParseResult {
  const list = Array.isArray(parsed) ? parsed : [];
  const conversations: ChatGptConversation[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let undated = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const conv = item as Record<string, unknown>;
    if (!Array.isArray(conv.chat_messages) && !Array.isArray(conv.messages)) continue;
    const date = toDate(conv.created_at ?? conv.createdAt ?? conv.create_time);
    if (!date) {
      undated += 1;
      continue;
    }
    const rawTitle =
      typeof conv.name === 'string'
        ? cleanText(conv.name)
        : typeof conv.title === 'string'
          ? cleanText(conv.title)
          : '';
    const title = rawTitle && !looksLikeSecret(rawTitle) ? rawTitle.slice(0, 80) : 'Untitled chat';

    const userTexts: string[] = [];
    const seenTexts = new Set<string>();
    let droppedHere = 0;
    for (const text of humanTextsOf(conv)) {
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
    if (userTexts.length === 0 && droppedHere > 0) continue;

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
    entries: chatGptConversationsToStories(conversations, source, 'Claude'),
    droppedSecrets,
    undated,
  };
}

/** Content sniff: Claude conversations.json vs ChatGPT's mapping shape. */
export function looksLikeClaudeExport(raw: string): boolean {
  const head = raw.slice(0, 50_000);
  return /"chat_messages"\s*:/.test(head) && /"sender"\s*:\s*"(human|assistant)"/.test(head);
}

export function isClaudeFileName(name: string): boolean {
  return /claude.*\.json$/i.test(name);
}

/**
 * Parse one or more Claude conversations*.json texts, merging and deduping
 * across files, same as the ChatGPT history path.
 */
export function parseClaudeHistory(
  rawTexts: string[],
  source = 'import:claude',
): ClaudeParseResult {
  const merged: ChatGptConversation[] = [];
  const seen = new Set<string>();
  let droppedSecrets = 0;
  let undated = 0;
  for (const raw of rawTexts) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const result = parseClaudeConversations(parsed, source);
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
    entries: chatGptConversationsToStories(merged, source, 'Claude'),
    droppedSecrets,
    undated,
  };
}
