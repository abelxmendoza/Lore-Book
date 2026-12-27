import { describe, expect, it } from 'vitest';

import { isNotesZipMember, looksLikeNotesZip, parseNotesDocs } from './notesDocsParse';

describe('notes zip detection', () => {
  it('claims HTML/text, Obsidian, and Notion shapes; leaves plain md to Mem', () => {
    expect(looksLikeNotesZip(['Export/Page abc123.html'])).toBe(true);
    expect(looksLikeNotesZip(['vault/.obsidian/config.json', 'vault/Note.md'])).toBe(true);
    expect(looksLikeNotesZip(['Page 0123456789abcdef0123456789abcdef.md'])).toBe(true);
    expect(looksLikeNotesZip(['note-one.md', 'note-two.md'])).toBe(false);
    expect(isNotesZipMember('vault/.obsidian/plugins/x/main.js')).toBe(false);
    expect(isNotesZipMember('vault/.trash/old.md')).toBe(false);
    expect(isNotesZipMember('vault/Note.md')).toBe(true);
  });
});

describe('parseNotesDocs', () => {
  it('parses md/html/txt notes into dated stories, scripts and secrets dropped', () => {
    const { entries, notes, dated, droppedSecretLines } = parseNotesDocs([
      {
        name: 'Journal/2024-03-04 First day.md',
        text: '---\ntitle: First day\ndate: 2024-03-04\n---\nMarcus started at Vanguard Robotics.\nmy password is hunter2secret',
      },
      {
        name: 'Trip notes 0123456789abcdef0123456789abcdef.html',
        text: '<html><head><title>Trip notes</title><style>.x{}</style></head><body><h1>Trip notes</h1><p>Marcus &amp; Jamie drove to the coast.</p><script>alert(1)</script></body></html>',
      },
      { name: 'Idea.txt', text: 'A robot that waters plants.' },
      { name: 'image.png', text: 'not a note' },
    ]);
    expect(notes).toBe(3);
    expect(dated).toBe(1);
    expect(droppedSecretLines).toBe(1);
    expect(entries[0]).toMatchObject({ occurredAt: '2024-03-04', source: 'notes' });
    expect(entries[0].text).toContain('First day');
    expect(entries[0].text).not.toContain('hunter2secret');
    expect(entries[1].text).toContain('Trip notes');
    expect(entries[1].text).toContain('Marcus & Jamie drove to the coast.');
    expect(entries[1].text).not.toContain('alert');
    expect(entries[2].occurredAt).toBeUndefined();
  });

  it('dedupes identical notes', () => {
    const file = { name: 'Note.md', text: '# Note\n\nSame body.' };
    expect(parseNotesDocs([file, file]).notes).toBe(1);
  });
});
