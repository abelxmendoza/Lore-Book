import { describe, expect, it } from 'vitest';
import { isMessagesFile, parseMessagesHistory } from './messagesHistoryParse';

const whatsapp = `[3/2/24, 9:01:00 AM] Alex Example: secret other words about robots
[3/2/24, 9:02:00 AM] Sam Sample: I built a robot prototype today and it finally moves
[3/3/24, 9:02:00 AM] Sam Sample: my verification code is 123456
[3/4/24, 9:02:00 AM] Sam Sample: card 4111 1111 1111 1111 for the parts order
[3/5/24, 9:02:00 AM] Alex Example: more other words`;

describe('parseMessagesHistory (WhatsApp)', () => {
  it('keeps own messages only, drops sensitive, never quotes others', () => {
    expect(isMessagesFile('WhatsApp Chat.txt', whatsapp)).toBe(true);
    const r = parseMessagesHistory([{ name: 'WhatsApp Chat.txt', text: whatsapp }], 'Sam Sample');
    expect(r.provenance).toBe('import:whatsapp');
    expect(r.ownMessages).toBe(1);
    expect(r.othersExcluded).toBe(2);
    expect(r.droppedSensitive).toBe(2);
    const text = r.entries.map((e) => e.text).join(' ');
    expect(text).toContain('robot prototype');
    expect(text).not.toContain('Alex');
    expect(text).not.toContain('secret other words');
    expect(text).not.toContain('123456');
    expect(text).not.toContain('4111');
  });
  it('flags needsOwnName when no sender matches', () => {
    const r = parseMessagesHistory([{ name: '_chat.txt', text: whatsapp }], 'Nobody Here');
    expect(r.needsOwnName).toBe(true);
    expect(r.entries).toHaveLength(0);
  });
});

describe('parseMessagesHistory (Messenger + Discord)', () => {
  it('filters Messenger by sender_name', () => {
    const raw = JSON.stringify({
      participants: [{ name: 'Sam Sample' }, { name: 'Alex Example' }],
      messages: [
        { sender_name: 'Alex Example', timestamp_ms: 1709251200000, content: 'other private words' },
        { sender_name: 'Sam Sample', timestamp_ms: 1709337600000, content: 'we launched the app today, finally shipped it' },
      ],
    });
    const r = parseMessagesHistory([{ name: 'message_1.json', text: raw }], 'Sam Sample');
    expect(r.provenance).toBe('import:messenger');
    expect(r.entries.map((e) => e.text).join(' ')).not.toContain('other private words');
  });
  it('Discord data package is own-only by construction', () => {
    const raw = JSON.stringify([
      { ID: '1', Timestamp: '2024-03-01T12:00:00Z', Contents: 'playing bass at the gig tonight, new song', Attachments: '' },
    ]);
    const r = parseMessagesHistory([{ name: 'messages.json', text: raw }], '');
    expect(r.provenance).toBe('import:discord');
    expect(r.ownMessages).toBe(1);
  });
});
