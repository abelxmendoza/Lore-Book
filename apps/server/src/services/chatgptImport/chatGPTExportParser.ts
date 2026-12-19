import { createHash } from 'crypto';

import JSZip from 'jszip';

export type ChatGPTExportRole =
  | 'user'
  | 'assistant'
  | 'system'
  | 'tool'
  | 'handoff'
  | 'unknown';

export type ChatExportProvider = 'chatgpt' | 'claude' | 'muse' | 'generic';

export type ChatGPTMemoryHandoffClaim = {
  category: string;
  confidence: 'high' | 'medium' | 'low' | 'unknown';
  sourceType: 'saved_memory' | 'chat_history_recall' | 'unclear';
  approximatePeriod: string | null;
  relatedEntities: string | null;
  evidence: string | null;
  sensitive: boolean;
};

export type ChatGPTExportMessage = {
  id: string;
  role: ChatGPTExportRole;
  text: string;
  createdAt: string | null;
  handoffClaim?: ChatGPTMemoryHandoffClaim;
};

export type ChatGPTExportConversation = {
  id: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  messages: ChatGPTExportMessage[];
};

export type ChatGPTExportConversationSummary = {
  id: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  messageCount: number;
  userMessageCount: number;
  assistantMessageCount: number;
  preview: string;
};

export type ChatGPTExportInventory = {
  conversations: ChatGPTExportConversationSummary[];
  conversationCount: number;
  messageCount: number;
  userMessageCount: number;
  assistantMessageCount: number;
  candidateClaimCount: number;
  earliestAt: string | null;
  latestAt: string | null;
  sourceFiles: string[];
};

type RawMessage = {
  id?: unknown;
  uuid?: unknown;
  author?: { role?: unknown } | string;
  role?: unknown;
  sender?: unknown;
  create_time?: unknown;
  created_at?: unknown;
  timestamp?: unknown;
  text?: unknown;
  content?: unknown;
};

type RawNode = {
  id?: unknown;
  parent?: unknown;
  children?: unknown[];
  message?: RawMessage | null;
};

type RawConversation = {
  id?: unknown;
  uuid?: unknown;
  conversation_id?: unknown;
  title?: unknown;
  name?: unknown;
  create_time?: unknown;
  created_at?: unknown;
  update_time?: unknown;
  updated_at?: unknown;
  current_node?: unknown;
  mapping?: Record<string, RawNode>;
  messages?: unknown[];
  chat_messages?: unknown[];
  turns?: unknown[];
};

function isoFromEpoch(value: unknown): string | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const numeric = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  if (typeof numeric === 'number' && !Number.isFinite(numeric)) return null;
  const millis = typeof numeric === 'number' && numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function textFromPart(part: unknown): string {
  if (typeof part === 'string') return part;
  if (!part || typeof part !== 'object') return '';
  const record = part as Record<string, unknown>;
  if (typeof record.text === 'string') return record.text;
  if (typeof record.content === 'string') return record.content;
  return '';
}

function messageText(message: RawMessage): string {
  if (typeof message.text === 'string' && message.text.trim()) return message.text.trim();
  if (typeof message.content === 'string') return message.content.trim();
  const content = message.content && typeof message.content === 'object'
    ? message.content as { parts?: unknown[]; text?: unknown; content?: unknown }
    : null;
  const parts = content?.parts;
  if (Array.isArray(parts)) return parts.map(textFromPart).filter(Boolean).join('\n').trim();
  if (typeof content?.text === 'string') return content.text.trim();
  if (typeof content?.content === 'string') return content.content.trim();
  return '';
}

function roleOf(value: unknown): ChatGPTExportRole {
  const role = typeof value === 'string' ? value.toLowerCase().trim() : '';
  if (['user', 'human', 'you'].includes(role)) return 'user';
  if (['assistant', 'model', 'claude', 'chatgpt', 'muse'].includes(role)) return 'assistant';
  if (role === 'system' || role === 'tool') return role;
  return 'unknown';
}

function activeBranchNodes(conversation: RawConversation): RawNode[] {
  const mapping = conversation.mapping ?? {};
  const currentId = typeof conversation.current_node === 'string' ? conversation.current_node : null;
  if (currentId && mapping[currentId]) {
    const branch: RawNode[] = [];
    const visited = new Set<string>();
    let nodeId: string | null = currentId;
    while (nodeId && mapping[nodeId] && !visited.has(nodeId)) {
      visited.add(nodeId);
      const node: RawNode = mapping[nodeId];
      branch.push(node);
      nodeId = typeof node.parent === 'string' ? node.parent : null;
    }
    return branch.reverse();
  }
  return Object.values(mapping).sort((a, b) => {
    const left = typeof a.message?.create_time === 'number' ? a.message.create_time : 0;
    const right = typeof b.message?.create_time === 'number' ? b.message.create_time : 0;
    return left - right;
  });
}

function parseConversation(raw: RawConversation, index: number, provider: ChatExportProvider): ChatGPTExportConversation {
  const rawMessages =
    raw.mapping && Object.keys(raw.mapping).length > 0
      ? activeBranchNodes(raw).map((node) => node.message).filter(Boolean)
      : Array.isArray(raw.messages)
        ? raw.messages
        : Array.isArray(raw.chat_messages)
          ? raw.chat_messages
          : Array.isArray(raw.turns)
            ? raw.turns
            : [];
  const messages: ChatGPTExportMessage[] = [];

  for (const [messageIndex, candidate] of rawMessages.entries()) {
    if (!candidate || typeof candidate !== 'object') continue;
    const message = candidate as RawMessage;
    const text = messageText(message);
    if (!text) continue;
    messages.push({
      id:
        typeof message.id === 'string'
          ? message.id
          : typeof message.uuid === 'string'
            ? message.uuid
          : `message-${index}-${messageIndex}-${createHash('sha1').update(text).digest('hex').slice(0, 10)}`,
      role: roleOf(typeof message.author === 'string' ? message.author : message.author?.role ?? message.sender ?? message.role),
      text,
      createdAt: isoFromEpoch(message.create_time ?? message.created_at ?? message.timestamp),
    });
  }

  const fallbackId = createHash('sha256')
    .update(`${String(raw.title ?? raw.name ?? '')}:${messages.map((message) => message.id).join(':')}`)
    .digest('hex')
    .slice(0, 24);

  return {
    id:
      typeof raw.id === 'string'
        ? raw.id
        : typeof raw.uuid === 'string'
          ? raw.uuid
        : typeof raw.conversation_id === 'string'
          ? raw.conversation_id
          : `${provider}-${fallbackId}`,
    title:
      typeof (raw.title ?? raw.name) === 'string' && String(raw.title ?? raw.name).trim()
        ? String(raw.title ?? raw.name).trim()
        : `Untitled conversation ${index + 1}`,
    createdAt: isoFromEpoch(raw.create_time ?? raw.created_at) ?? messages[0]?.createdAt ?? null,
    updatedAt: isoFromEpoch(raw.update_time ?? raw.updated_at) ?? messages.at(-1)?.createdAt ?? null,
    messages,
  };
}

function conversationArrays(value: unknown): RawConversation[] {
  if (Array.isArray(value)) return value.filter((item): item is RawConversation => !!item && typeof item === 'object');
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  for (const key of ['conversations', 'chats', 'threads', 'sessions', 'items', 'data']) {
    if (Array.isArray(record[key])) return conversationArrays(record[key]);
  }
  if (Array.isArray(record.messages) || Array.isArray(record.chat_messages) || Array.isArray(record.turns)) {
    return [record as RawConversation];
  }
  return [];
}

function stripMarkdown(value: string): string {
  return value
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHandoffSource(value: string | undefined): ChatGPTMemoryHandoffClaim['sourceType'] {
  const normalized = stripMarkdown(value ?? '').toLowerCase().replace(/[-\s]+/g, '_');
  if (normalized === 'saved_memory') return 'saved_memory';
  if (normalized === 'chat_history_recall') return 'chat_history_recall';
  return 'unclear';
}

function normalizeHandoffConfidence(value: string | undefined): ChatGPTMemoryHandoffClaim['confidence'] {
  const normalized = stripMarkdown(value ?? '').toLowerCase();
  if (normalized === 'high' || normalized === 'medium' || normalized === 'low') return normalized;
  return 'unknown';
}

function isLoreBookMemoryHandoff(text: string): boolean {
  return /#\s+LoreBook Memory Handoff\b/i.test(text) && /###\s+Claim\b/i.test(text);
}

function parseLoreBookMemoryHandoff(
  text: string,
  filename: string,
): { conversations: ChatGPTExportConversation[]; inventory: ChatGPTExportInventory } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const messages: ChatGPTExportMessage[] = [];
  let section = '';
  let subsection = '';
  let collectingClaim = false;
  let claimLines: string[] = [];
  let metadata: Record<string, string> = {};

  const flush = () => {
    if (!collectingClaim) return;
    collectingClaim = false;
    const claimText = stripMarkdown(claimLines.join(' '));
    claimLines = [];
    if (!claimText || !['Stable Memories', 'Sensitive Information'].includes(section)) {
      metadata = {};
      return;
    }

    const sensitive =
      section === 'Sensitive Information' ||
      stripMarkdown(metadata.sensitive ?? '').toLowerCase() === 'yes';
    const claim: ChatGPTMemoryHandoffClaim = {
      category: stripMarkdown(metadata.category || subsection || 'Other'),
      confidence: normalizeHandoffConfidence(metadata.confidence),
      sourceType: normalizeHandoffSource(metadata['source type']),
      approximatePeriod: stripMarkdown(metadata['approximate period'] ?? '') || null,
      relatedEntities: stripMarkdown(metadata['people/places/projects'] ?? '') || null,
      evidence: stripMarkdown(metadata.evidence ?? '') || null,
      sensitive,
    };
    const id = createHash('sha256')
      .update(`${filename}:${messages.length}:${claimText}`)
      .digest('hex')
      .slice(0, 24);
    messages.push({
      id: `handoff-${id}`,
      role: 'handoff',
      text: claimText,
      createdAt: null,
      handoffClaim: claim,
    });
    metadata = {};
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const primaryHeading = line.match(/^#\s+(.+)$/);
    if (primaryHeading) {
      flush();
      const heading = stripMarkdown(primaryHeading[1]);
      section = ['Stable Memories', 'Sensitive Information'].includes(heading) ? heading : '';
      subsection = '';
      continue;
    }
    const secondaryHeading = line.match(/^##\s+(.+)$/);
    if (secondaryHeading) {
      flush();
      subsection = stripMarkdown(secondaryHeading[1]);
      continue;
    }
    if (/^###\s+Claim\b/i.test(line)) {
      flush();
      collectingClaim = true;
      claimLines = [];
      metadata = {};
      continue;
    }
    if (!collectingClaim) continue;

    const field = line.match(/^\*\s+\*\*([^*]+):\*\*\s*(.*)$/);
    if (field) {
      metadata[field[1].trim().toLowerCase()] = field[2].trim();
      continue;
    }
    if (line && line !== '---' && !line.startsWith('#')) claimLines.push(line);
  }
  flush();

  if (messages.length === 0) {
    throw new Error('This LoreBook memory handoff does not contain any importable Claim sections.');
  }

  const conversationId = `handoff-${createHash('sha256').update(text).digest('hex').slice(0, 24)}`;
  const conversation: ChatGPTExportConversation = {
    id: conversationId,
    title: 'LoreBook Memory Handoff',
    createdAt: null,
    updatedAt: null,
    messages,
  };
  const summary: ChatGPTExportConversationSummary = {
    id: conversation.id,
    title: conversation.title,
    createdAt: null,
    updatedAt: null,
    messageCount: messages.length,
    userMessageCount: 0,
    assistantMessageCount: 0,
    preview: messages[0]?.text.slice(0, 180) ?? '',
  };
  return {
    conversations: [conversation],
    inventory: {
      conversations: [summary],
      conversationCount: 1,
      messageCount: messages.length,
      userMessageCount: 0,
      assistantMessageCount: 0,
      candidateClaimCount: messages.length,
      earliestAt: null,
      latestAt: null,
      sourceFiles: [filename],
    },
  };
}

async function jsonSources(
  buffer: Buffer,
  filename: string,
): Promise<Array<{ filename: string; value: unknown }>> {
  const isZip = filename.toLowerCase().endsWith('.zip') || buffer.subarray(0, 2).toString() === 'PK';
  if (!isZip) {
    return [{ filename, value: JSON.parse(buffer.toString('utf8')) }];
  }

  const archive = await JSZip.loadAsync(buffer);
  const candidates = Object.values(archive.files)
    .filter(
      (entry) =>
        !entry.dir &&
        /(?:^|\/)(?:conversations?(?:-\d+)?|chats|threads|messages)\.json$/i.test(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (candidates.length === 0) {
    throw new Error('This ZIP does not contain conversations.json or numbered conversation JSON files.');
  }
  return Promise.all(
    candidates.map(async (entry) => ({
      filename: entry.name,
      value: JSON.parse(await entry.async('string')),
    })),
  );
}

function parseTextTranscript(text: string, filename: string, provider: ChatExportProvider): ChatGPTExportConversation[] {
  const messages: ChatGPTExportMessage[] = [];
  let currentRole: ChatGPTExportRole | null = null;
  let currentText: string[] = [];
  const flush = () => {
    const value = currentText.join('\n').trim();
    if (currentRole && value) {
      messages.push({
        id: `text-${messages.length}-${createHash('sha1').update(value).digest('hex').slice(0, 10)}`,
        role: currentRole,
        text: value,
        createdAt: null,
      });
    }
    currentText = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = line.match(/^\s*(?:#{1,4}\s*)?(user|human|you|assistant|chatgpt|claude|muse)\s*:\s*(.*)$/i)
      ?? line.match(/^\s*#{1,4}\s*(user|human|you|assistant|chatgpt|claude|muse)\s*$/i);
    if (!heading) {
      if (currentRole) currentText.push(line);
      continue;
    }
    flush();
    currentRole = roleOf(heading[1]);
    if (heading[2]) currentText.push(heading[2]);
  }
  flush();
  if (!messages.length || !messages.some((message) => message.role === 'user')) return [];
  const id = createHash('sha256').update(`${filename}:${text}`).digest('hex').slice(0, 24);
  return [{
    id: `${provider}-${id}`,
    title: filename.replace(/\.[^.]+$/, '') || 'Imported conversation',
    createdAt: null,
    updatedAt: null,
    messages,
  }];
}

export async function parseChatGPTExport(
  buffer: Buffer,
  filename: string,
  provider: ChatExportProvider = 'chatgpt',
): Promise<{ conversations: ChatGPTExportConversation[]; inventory: ChatGPTExportInventory }> {
  const isZip = filename.toLowerCase().endsWith('.zip') || buffer.subarray(0, 2).toString() === 'PK';
  if (!isZip) {
    const text = buffer.toString('utf8');
    if (isLoreBookMemoryHandoff(text)) return parseLoreBookMemoryHandoff(text, filename);
    if (/\.(md|txt)$/i.test(filename)) {
      const conversations = parseTextTranscript(text, filename, provider);
      if (conversations.length) {
        const messages = conversations.flatMap((conversation) => conversation.messages);
        const userMessages = messages.filter((message) => message.role === 'user').length;
        const assistantMessages = messages.filter((message) => message.role === 'assistant').length;
        return {
          conversations,
          inventory: {
            conversations: conversations.map((conversation) => ({
              id: conversation.id,
              title: conversation.title,
              createdAt: null,
              updatedAt: null,
              messageCount: messages.length,
              userMessageCount: userMessages,
              assistantMessageCount: assistantMessages,
              preview: messages.find((message) => message.role === 'user')?.text.slice(0, 180) ?? '',
            })),
            conversationCount: conversations.length,
            messageCount: messages.length,
            userMessageCount: userMessages,
            assistantMessageCount: assistantMessages,
            candidateClaimCount: 0,
            earliestAt: null,
            latestAt: null,
            sourceFiles: [filename],
          },
        };
      }
      throw new Error('Transcript not recognized. Label turns as User: and Assistant: before importing.');
    }
  }

  const sources = await jsonSources(buffer, filename);
  const byId = new Map<string, ChatGPTExportConversation>();
  let index = 0;
  for (const source of sources) {
    for (const raw of conversationArrays(source.value)) {
      const parsed = parseConversation(raw, index++, provider);
      const existing = byId.get(parsed.id);
      if (!existing || parsed.messages.length > existing.messages.length) byId.set(parsed.id, parsed);
    }
  }

  const conversations = [...byId.values()].sort((a, b) =>
    String(a.createdAt ?? a.updatedAt ?? '').localeCompare(String(b.createdAt ?? b.updatedAt ?? '')),
  );
  const timestamps = conversations
    .flatMap((conversation) => [conversation.createdAt, conversation.updatedAt])
    .filter((value): value is string => !!value)
    .sort();
  const summaries = conversations.map((conversation) => {
    const userMessages = conversation.messages.filter((message) => message.role === 'user');
    const assistantMessages = conversation.messages.filter((message) => message.role === 'assistant');
    return {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      messageCount: conversation.messages.length,
      userMessageCount: userMessages.length,
      assistantMessageCount: assistantMessages.length,
      preview: (userMessages[0]?.text ?? conversation.messages[0]?.text ?? '').slice(0, 180),
    };
  });

  return {
    conversations,
    inventory: {
      conversations: summaries,
      conversationCount: summaries.length,
      messageCount: summaries.reduce((sum, item) => sum + item.messageCount, 0),
      userMessageCount: summaries.reduce((sum, item) => sum + item.userMessageCount, 0),
      assistantMessageCount: summaries.reduce((sum, item) => sum + item.assistantMessageCount, 0),
      candidateClaimCount: conversations.reduce(
        (sum, conversation) =>
          sum + conversation.messages.filter((message) => message.role === 'handoff').length,
        0,
      ),
      earliestAt: timestamps[0] ?? null,
      latestAt: timestamps.at(-1) ?? null,
      sourceFiles: sources.map((source) => source.filename),
    },
  };
}
