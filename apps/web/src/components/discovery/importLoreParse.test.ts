import { describe, expect, it } from 'vitest';

import { chunkImportEntries, parseImportLoreInput } from './importLoreParse';

describe('parseImportLoreInput', () => {
  it('splits plain text into one entry per paragraph', () => {
    const result = parseImportLoreInput(
      'Marcus started at Vanguard Robotics this spring.\n\nJamie taught Marcus to bake sourdough.\n\n\nMarcus ran his first marathon.',
    );
    expect(result).toEqual({
      ok: true,
      format: 'paragraphs',
      entries: [
        { text: 'Marcus started at Vanguard Robotics this spring.' },
        { text: 'Jamie taught Marcus to bake sourdough.' },
        { text: 'Marcus ran his first marathon.' },
      ],
    });
  });

  it('parses a JSON array of strings and objects', () => {
    const result = parseImportLoreInput(
      JSON.stringify([
        'User prefers tea over coffee.',
        { text: 'Marcus moved to a new apartment.', occurredAt: '2025-06-01', source: 'notes' },
        { content: 'Jamie and Marcus adopted a cat.', date: '2025-07-04' },
        { nope: true },
        '',
      ]),
    );
    expect(result).toEqual({
      ok: true,
      format: 'json',
      entries: [
        { text: 'User prefers tea over coffee.' },
        { text: 'Marcus moved to a new apartment.', occurredAt: '2025-06-01', source: 'notes' },
        { text: 'Jamie and Marcus adopted a cat.', occurredAt: '2025-07-04', source: undefined },
      ],
    });
  });

  it('rejects empty input and broken JSON with a readable error', () => {
    expect(parseImportLoreInput('   ').ok).toBe(false);
    const broken = parseImportLoreInput('[{"text": "oops"');
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.error).toContain('did not parse');
  });
});

describe('chunkImportEntries', () => {
  it('chunks to the per-request cap', () => {
    const entries = Array.from({ length: 450 }, (_, i) => ({ text: `Memory ${i}` }));
    const chunks = chunkImportEntries(entries);
    expect(chunks.map((c) => c.length)).toEqual([200, 200, 50]);
  });
});
