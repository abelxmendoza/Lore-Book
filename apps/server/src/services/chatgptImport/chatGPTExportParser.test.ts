import { describe, expect, it } from 'vitest';

import { parseChatGPTExport } from './chatGPTExportParser';

describe('parseChatGPTExport provider adapters', () => {
  it('normalizes Claude chat_messages while preserving source timestamps and speaker roles', async () => {
    const source = {
      conversations: [{
        uuid: 'claude-conversation-1',
        name: 'Career planning',
        created_at: '2026-02-10T12:00:00.000Z',
        chat_messages: [
          { uuid: 'human-1', sender: 'human', text: 'I am applying for an embedded role.', created_at: '2026-02-10T12:01:00.000Z' },
          { uuid: 'assistant-1', sender: 'assistant', text: 'Here are some ideas.', created_at: '2026-02-10T12:02:00.000Z' },
        ],
      }],
    };

    const result = await parseChatGPTExport(Buffer.from(JSON.stringify(source)), 'claude-export.json', 'claude');
    expect(result.inventory.conversationCount).toBe(1);
    expect(result.conversations[0]).toMatchObject({
      id: 'claude-conversation-1',
      title: 'Career planning',
      createdAt: '2026-02-10T12:00:00.000Z',
    });
    expect(result.conversations[0].messages.map(({ role, createdAt }) => ({ role, createdAt }))).toEqual([
      { role: 'user', createdAt: '2026-02-10T12:01:00.000Z' },
      { role: 'assistant', createdAt: '2026-02-10T12:02:00.000Z' },
    ]);
  });

  it('accepts common conversations arrays and returns them in chronological order', async () => {
    const source = {
      conversations: [
        { id: 'later', title: 'Later', created_at: '2026-05-01T00:00:00Z', messages: [{ role: 'user', text: 'I moved in May.' }] },
        { id: 'earlier', title: 'Earlier', created_at: '2026-01-01T00:00:00Z', messages: [{ role: 'user', text: 'I started in January.' }] },
      ],
    };
    const result = await parseChatGPTExport(Buffer.from(JSON.stringify(source)), 'muse.json', 'muse');
    expect(result.conversations.map(({ id }) => id)).toEqual(['earlier', 'later']);
    expect(result.inventory.earliestAt).toBe('2026-01-01T00:00:00.000Z');
    expect(result.inventory.latestAt).toBe('2026-05-01T00:00:00.000Z');
  });

  it('parses speaker-labeled transcripts and rejects unlabelled prose', async () => {
    const transcript = 'User: I built a small rover.\nAssistant: That sounds fun.\nHuman:\nI tested it outside.';
    const result = await parseChatGPTExport(Buffer.from(transcript), 'muse-history.md', 'muse');
    expect(result.inventory.userMessageCount).toBe(2);
    expect(result.inventory.assistantMessageCount).toBe(1);
    expect(result.conversations[0].messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);

    await expect(
      parseChatGPTExport(Buffer.from('A paragraph with no speaker markers.'), 'notes.txt', 'generic'),
    ).rejects.toThrow('Transcript not recognized');
  });
});
