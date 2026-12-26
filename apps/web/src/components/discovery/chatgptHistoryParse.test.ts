import { describe, expect, it } from 'vitest';

import {
  chatGptYearSummary,
  isChatGptFile,
  parseChatGptHistory,
} from './chatgptHistoryParse';

// Synthetic fixtures only — no real accounts or conversations.
function conversation(
  title: string,
  createTime: number,
  userTexts: string[],
  assistantTexts: string[] = [],
) {
  const mapping: Record<string, unknown> = {};
  userTexts.forEach((text, i) => {
    mapping[`u${i}`] = {
      message: { author: { role: 'user' }, content: { content_type: 'text', parts: [text] } },
      parent: null,
      children: [],
    };
  });
  assistantTexts.forEach((text, i) => {
    mapping[`a${i}`] = {
      message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [text] } },
      parent: null,
      children: [],
    };
  });
  mapping.sys = {
    message: { author: { role: 'system' }, content: { content_type: 'text', parts: ['system prompt'] } },
    parent: null,
    children: [],
  };
  return { title, create_time: createTime, mapping };
}

const exportA = JSON.stringify([
  conversation('Vanguard Robotics prototype', Date.UTC(2024, 2, 1) / 1000, [
    'Marcus and I built a robot prototype for Vanguard Robotics',
    'my verification code is 123456',
  ], ['Assistant words that must never become lore']),
  conversation('MemoVault launch plan', Date.UTC(2025, 0, 15) / 1000, [
    'Jamie and I are launching the MemoVault app, help me debug the code',
  ]),
  conversation('Undated chat', 0, ['no date on this one']),
]);

// Split export files overlap: the same conversation appears in both.
const exportB = JSON.stringify([
  conversation('Vanguard Robotics prototype', Date.UTC(2024, 2, 1) / 1000, [
    'Marcus and I built a robot prototype for Vanguard Robotics',
  ]),
  conversation('Songwriting with Jamie', Date.UTC(2025, 5, 1) / 1000, [
    'Jamie wrote a song, help with the bass line and lyrics',
    'my api key is sk-abcdefghijklmnopqrstuvwxyz0123456789',
  ]),
]);

describe('chatgptHistoryParse', () => {
  it('clusters user messages by year+theme, drops secrets and assistant text', () => {
    const { conversations, entries, droppedSecrets, undated } = parseChatGptHistory([exportA]);
    expect(conversations).toHaveLength(2);
    expect(droppedSecrets).toBe(1);
    expect(undated).toBe(1);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.source === 'import:chatgpt')).toBe(true);
    expect(entries.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.occurredAt ?? ''))).toBe(true);
    const allText = entries.map((e) => e.text).join(' ');
    expect(allText).toContain('Vanguard Robotics');
    expect(allText).not.toContain('123456');
    expect(allText).not.toContain('Assistant words');
    expect(allText).not.toContain('system prompt');
  });

  it('merges split export files and dedupes overlapping conversations', () => {
    const { conversations, entries, droppedSecrets } = parseChatGptHistory([exportA, exportB]);
    expect(conversations).toHaveLength(3);
    expect(droppedSecrets).toBe(2);
    expect(entries.map((e) => e.text).join(' ')).not.toContain('sk-');
    expect(chatGptYearSummary(conversations)).toEqual([
      { year: 2024, conversations: 1, stories: 1 },
      { year: 2025, conversations: 2, stories: 2 },
    ]);
  });

  it('detects ChatGPT export files, not plain lore JSON', () => {
    expect(isChatGptFile('conversations.json', '[]')).toBe(true);
    expect(isChatGptFile('conversations-003.json', '[]')).toBe(true);
    expect(isChatGptFile('export.json', exportA)).toBe(true);
    expect(isChatGptFile('lore.json', '[{"text":"a memory"}]')).toBe(false);
  });

  it('skips unreadable members instead of failing the whole import', () => {
    const { conversations } = parseChatGptHistory(['not json', exportA]);
    expect(conversations).toHaveLength(2);
  });
});

describe('secret-only conversations (synthetic finding)', () => {
  it('a chat whose only user text is a secret does not become lore', () => {
    const raw = JSON.stringify([
      conversation('Secret chat', 1712000000, ['my password is hunter2']),
      conversation('Robot build', 1712000100, ['building a robot prototype']),
    ]);
    const { conversations, entries, droppedSecrets } = parseChatGptHistory([raw]);
    expect(droppedSecrets).toBe(1);
    expect(conversations.map((c) => c.title)).toEqual(['Robot build']);
    expect(JSON.stringify(entries)).not.toContain('Secret chat');
  });
});
