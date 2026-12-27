import { describe, expect, it } from 'vitest';

import { isSocialFile, parseSocialHistory } from './socialHistoryParse';

// Synthetic fixtures only — no real accounts or posts.
const igExport = JSON.stringify({
  media: [
    { title: 'Dropped my new single today', creation_timestamp: 1780000000 },
    { title: 'Robotics lab prototype day', creation_timestamp: 1780100000 },
    { title: 'Dropped my new single today', creation_timestamp: 1780000000 },
  ],
  messages: [{ title: 'private dm that must never become lore', creation_timestamp: 1780000000 }],
});

describe('socialHistoryParse', () => {
  it('clusters own posts into dated stories, drops DMs and duplicates', () => {
    const { platform, posts, entries } = parseSocialHistory('instagram-posts.json', igExport);
    expect(platform).toBe('instagram');
    expect(posts).toHaveLength(2);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].source).toBe('import:social:instagram');
    expect(entries.map((e) => e.text).join(' ')).not.toContain('private dm');
    expect(entries[0].occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('drops secrets and reads X archive shape', () => {
    const x = JSON.stringify([
      { tweet: { full_text: 'Built a robot this weekend', created_at: '2025-06-01T12:00:00Z' } },
      { tweet: { full_text: 'Your verification code is 123456', created_at: '2025-06-02T12:00:00Z' } },
    ]);
    const { posts, entries } = parseSocialHistory('tweets.json', x);
    expect(posts).toHaveLength(1);
    expect(entries[0].text).toContain('building');
  });

  it('detects social export files, not plain lore JSON', () => {
    expect(isSocialFile('facebook-posts.json', '[]')).toBe(true);
    expect(isSocialFile('lore.json', '[{"text":"a memory"}]')).toBe(false);
    expect(isSocialFile('notes.txt', igExport)).toBe(false);
  });
});
