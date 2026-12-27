import { describe, expect, it } from 'vitest';

import { looksLikeClaudeExport, parseClaudeHistory } from './claudeHistoryParse';
import { looksLikeChatGptExport } from './chatgptHistoryParse';

// Synthetic fixtures only, in the documented Claude export shape:
// [{ name, created_at, chat_messages: [{ sender, text, content }] }].
// NOTE: not yet verified against a real Claude export — see parser header.
function conversation(
  name: string,
  createdAt: string,
  humanTexts: string[],
  assistantTexts: string[] = [],
) {
  return {
    uuid: `synthetic-${name}`,
    name,
    created_at: createdAt,
    updated_at: createdAt,
    chat_messages: [
      ...humanTexts.map((text) => ({
        sender: 'human',
        text,
        content: [{ type: 'text', text }],
        created_at: createdAt,
      })),
      ...assistantTexts.map((text) => ({
        sender: 'assistant',
        text,
        content: [{ type: 'text', text }],
        created_at: createdAt,
      })),
    ],
  };
}

const exportA = JSON.stringify([
  conversation(
    'Vanguard Robotics prototype',
    '2024-03-01T12:00:00Z',
    [
      'Marcus and I built a robot prototype for Vanguard Robotics',
      'my verification code is 123456',
    ],
    ['Assistant words that must never become lore'],
  ),
  conversation('MemoVault launch plan', '2025-01-15T12:00:00Z', [
    'Jamie and I are launching the MemoVault app, help me debug the code',
  ]),
  conversation('Undated chat', 'not-a-date', ['no date on this one']),
]);

describe('parseClaudeHistory', () => {
  it('keeps only human messages, drops secrets, clusters by year+theme', () => {
    const { conversations, entries, droppedSecrets, undated } = parseClaudeHistory([exportA]);
    expect(conversations).toHaveLength(2);
    expect(droppedSecrets).toBe(1);
    expect(undated).toBe(1);
    const allText = entries.map((e) => e.text).join(' ');
    expect(allText).toContain('my Claude conversations');
    expect(allText).not.toContain('Assistant words');
    expect(allText).not.toContain('123456');
    expect(entries.every((e) => e.source === 'import:claude')).toBe(true);
    expect(entries.map((e) => e.occurredAt)).toEqual(['2024-03-01', '2025-01-15']);
  });

  it('sniffs Claude shape and does not confuse it with ChatGPT shape', () => {
    expect(looksLikeClaudeExport(exportA)).toBe(true);
    expect(looksLikeChatGptExport(exportA)).toBe(false);
  });

  it('dedupes overlapping export files', () => {
    const { conversations } = parseClaudeHistory([exportA, exportA]);
    expect(conversations).toHaveLength(2);
  });
});
