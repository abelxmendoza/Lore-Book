export type CharacterChatMention = {
  messageId: string;
  sessionId: string;
  content: string;
  createdAt: string;
  sessionTitle?: string;
  matchedName?: string;
  role?: 'user' | 'assistant';
  /** 'journal' = journal-evidence fallback, not a clickable chat thread. */
  source?: 'chat' | 'journal';
};
