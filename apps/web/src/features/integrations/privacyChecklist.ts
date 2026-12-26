/**
 * Simple privacy checklist shown next to Connected AI apps.
 *
 * Honest framing (Dec 25, 2026 research): LoreBook controls what leaves,
 * to whom, and lets you cut it off. Once lore is sent to an AI, that copy
 * lives under that AI's settings — so the fastest privacy win is a
 * 30-second training opt-out in each AI you connect. No tiers, no vault:
 * connect / disconnect, read the audit log, export / delete.
 *
 * Steps verified Dec 25, 2026 against provider help pages. Policies and
 * menu names change; the steps name the setting so users can find it even
 * if a menu moves.
 */

export type PrivacyChecklistItem = {
  id: string;
  ai: string;
  /** One plain line: what to turn off, where. */
  step: string;
  /** Optional deep link / help page. */
  link?: { href: string; text: string };
  /** Honest caveat, only where it matters. */
  note?: string;
};

export const PRIVACY_CHECKLIST: PrivacyChecklistItem[] = [
  {
    id: 'chatgpt',
    ai: 'ChatGPT',
    step: 'Settings → Data controls → turn off “Improve the model for everyone”.',
    link: {
      href: 'https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt',
      text: 'OpenAI data controls guide',
    },
    note: 'On by default on personal plans. Turning it off keeps your chat history.',
  },
  {
    id: 'claude',
    ai: 'Claude',
    step: 'Settings → Privacy → turn off “Help improve our AI models”.',
    link: {
      href: 'https://claude.ai/settings/data-privacy-controls',
      text: 'Open Claude privacy settings',
    },
  },
  {
    id: 'grok',
    ai: 'Grok',
    step: 'grok.com Settings → Data → turn off “Improve the model”. Using Grok on X? Also uncheck Data sharing under X Privacy & safety → Grok & Third-party Collaborators.',
    link: { href: 'https://grok.com', text: 'Open Grok' },
    note: 'Grok and X have separate switches — turn off both if you use both.',
  },
  {
    id: 'meta',
    ai: 'Meta AI / Muse',
    step: 'Check Settings → Data controls for a training toggle and turn it off if your account has one.',
    note: 'Consumer Meta AI may not offer a training opt-out in the US. If there is no toggle, connect it only if you are OK with Meta’s terms — or use an AI above instead.',
  },
];

export const PRIVACY_CHECKLIST_STORAGE_KEY = 'lorebook.privacyChecklist.done.v1';

/** Human label for an MCP tool name in the audit log. */
export function humanizeToolName(toolName: string): string {
  const known: Record<string, string> = {
    search_memories: 'Read lore',
    search_entities: 'Read people & places',
    get_entity: 'Read a person/place',
    get_timeline: 'Read timeline',
    get_relationships: 'Read relationships',
    ingest_story: 'Wrote lore',
    ingest_stories: 'Wrote lore',
    list_session_summaries: 'Read session summaries',
  };
  if (known[toolName]) return known[toolName];
  const words = toolName.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Used LoreBook';
}
