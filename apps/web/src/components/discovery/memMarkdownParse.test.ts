import { describe, expect, it } from 'vitest';

import { isMemMarkdownMember, parseMemMarkdownNotes } from './memMarkdownParse';

describe('isMemMarkdownMember', () => {
  it('matches markdown notes and skips resource forks / other files', () => {
    expect(isMemMarkdownMember('notes/First day.md')).toBe(true);
    expect(isMemMarkdownMember('note.markdown')).toBe(true);
    expect(isMemMarkdownMember('__MACOSX/._note.md')).toBe(false);
    expect(isMemMarkdownMember('photo.png')).toBe(false);
    expect(isMemMarkdownMember('conversations.json')).toBe(false);
  });
});

describe('parseMemMarkdownNotes', () => {
  it('turns synthetic Mem-style notes into dated entries with provenance', () => {
    const { entries, notes, dated } = parseMemMarkdownNotes([
      {
        name: 'Marcus starts at Vanguard Robotics.md',
        text: '---\ntitle: Marcus starts at Vanguard Robotics\ndate: 2025-03-04\n---\nMarcus joined Vanguard Robotics and met Jamie on the first day.',
      },
      {
        name: '2025-06-15 Marathon.md',
        text: '# Marathon\n\nMarcus ran his first marathon with Jamie cheering.',
      },
      { name: 'Undated idea.md', text: 'A note with no date anywhere.' },
      { name: 'empty.md', text: '   \n' },
      { name: 'image.png', text: 'not a note' },
    ]);

    expect(notes).toBe(3);
    expect(dated).toBe(2);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      text: 'Marcus starts at Vanguard Robotics\n\nMarcus joined Vanguard Robotics and met Jamie on the first day.',
      occurredAt: '2025-03-04',
      source: 'mem',
    });
    expect(entries[1].occurredAt).toBe('2025-06-15');
    expect(entries[1].text).toContain('first marathon');
    expect(entries[2].occurredAt).toBeUndefined();
    expect(entries[2].source).toBe('mem');
  });

  it('rejects impossible dates instead of inventing one', () => {
    const { entries, dated } = parseMemMarkdownNotes([
      { name: '2025-13-40 Bad date.md', text: 'Marcus wrote this note.' },
    ]);
    expect(dated).toBe(0);
    expect(entries[0].occurredAt).toBeUndefined();
  });

  it('hard-splits a single oversized paragraph under the import cap', () => {
    const { entries } = parseMemMarkdownNotes([
      { name: 'Huge.md', text: `# Huge\n\n${'Marcus wrote and wrote. '.repeat(1000)}` },
    ]);
    expect(entries.length).toBeGreaterThan(1);
    for (const entry of entries) expect(entry.text.length).toBeLessThanOrEqual(20_000);
  });

  it('splits a long note under the import cap, keeping its title', () => {
    const paragraph = 'Jamie and Marcus worked on the MemoVault prototype. '.repeat(40);
    const { entries } = parseMemMarkdownNotes([
      { name: 'Long note.md', text: `# Long note\n\n${Array(30).fill(paragraph).join('\n\n')}` },
    ]);
    expect(entries.length).toBeGreaterThan(1);
    for (const entry of entries) {
      expect(entry.text.length).toBeLessThanOrEqual(20_000);
      expect(entry.text).toContain('Long note');
    }
  });
});
