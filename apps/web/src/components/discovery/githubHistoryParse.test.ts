import { describe, expect, it } from 'vitest';

import { looksLikeGithubExport, parseGithubHistory } from './githubHistoryParse';

describe('looksLikeGithubExport', () => {
  it('sniffs GitHub JSON and URL lists, not other files', () => {
    expect(looksLikeGithubExport('repos.json', '[{"full_name":"marcus/robot","html_url":"https://github.com/marcus/robot"}]')).toBe(true);
    expect(looksLikeGithubExport('list.txt', 'https://github.com/marcus/robot\nhttps://github.com/marcus/site')).toBe(true);
    expect(looksLikeGithubExport('notes.txt', 'dear diary\ntoday was fine')).toBe(false);
  });
});

describe('parseGithubHistory', () => {
  it('turns API repo/commit/PR JSON into dated stories', () => {
    const raw = JSON.stringify([
      { full_name: 'marcus/robot', description: 'A small robot', language: 'TypeScript', created_at: '2024-01-15T00:00:00Z', html_url: 'https://github.com/marcus/robot' },
      { sha: 'abc1234', commit: { message: 'First drive test\n\nDetails', author: { date: '2024-03-04T00:00:00Z' } }, html_url: 'https://github.com/marcus/robot/commit/abc1234' },
      { title: 'Add lidar', created_at: '2024-03-10T00:00:00Z', merged_at: '2024-03-12T00:00:00Z', pull_request: {}, html_url: 'https://github.com/marcus/robot/pull/2' },
    ]);
    const { entries, items } = parseGithubHistory(raw);
    expect(items).toHaveLength(3);
    expect(entries[0]).toMatchObject({ occurredAt: '2024-01-15', source: 'github' });
    expect(entries[0].text).toContain('marcus/robot — A small robot Written in TypeScript.');
    const cluster = entries.find((e) => e.text.includes('March 2024'));
    expect(cluster?.text).toContain('First drive test');
    expect(cluster?.text).toContain('pull: Add lidar');
    expect(cluster?.occurredAt).toBe('2024-03-04');
  });

  it('parses pasted repo lines and git log lines; tokens are dropped', () => {
    const raw = [
      'marcus/robot | A small robot | 2024-01-15',
      'https://github.com/marcus/site',
      '2024-03-04 abc1234 First drive test',
      'ghp_1234567890abcdefghij1234567890abcd',
    ].join('\n');
    const { entries, items, droppedSecrets } = parseGithubHistory(raw);
    expect(items).toHaveLength(3);
    expect(droppedSecrets).toBeGreaterThan(0);
    expect(entries.map((e) => e.text).join('\n')).not.toContain('ghp_');
    expect(entries.some((e) => e.text.includes('First drive test'))).toBe(true);
  });

  it('dedupes repeated repos', () => {
    const { items } = parseGithubHistory('marcus/robot\nmarcus/robot');
    expect(items).toHaveLength(1);
  });
});
