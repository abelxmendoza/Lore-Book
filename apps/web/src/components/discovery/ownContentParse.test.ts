import { describe, expect, it } from 'vitest';

import {
  isOwnContentFile,
  isOwnContentZipMember,
  parseOwnContent,
} from './ownContentParse';

// Synthetic fixtures only, in the documented export shapes. NOTE: not
// yet verified against real X/TikTok/YouTube exports — see parser header.

const xArchive = `window.YTD.tweets.part0 = ${JSON.stringify([
  {
    tweet: {
      id_str: '1',
      full_text: 'Shipped my robot prototype today',
      created_at: 'Wed Jan 03 12:00:00 +0000 2024',
      place: { name: 'Anaheim', full_name: 'Anaheim, CA' },
      geo: { coordinates: [33.8, -117.9] },
    },
  },
  {
    tweet: {
      id_str: '2',
      full_text: 'RT @someoneelse their words not mine',
      created_at: 'Thu Jan 04 12:00:00 +0000 2024',
    },
  },
  {
    tweet: {
      id_str: '3',
      full_text: 'my api key is sk-1234567890abcdefghij',
      created_at: 'Fri Jan 05 12:00:00 +0000 2024',
    },
  },
])}`;

const tiktokExport = JSON.stringify({
  Video: {
    Videos: {
      VideoList: [
        { Date: '2023-06-01 10:00:00', Link: 'https://www.tiktok.com/@me/video/1', caption: 'Bass practice, new song' },
      ],
    },
    LikedVideos: {
      VideoList: [{ Date: '2023-06-02 10:00:00', Link: 'https://www.tiktok.com/@other/video/9' }],
    },
  },
  'Direct Messages': { ChatHistory: [{ Date: '2023-06-03', Content: 'private' }] },
});

const youtubeCsv = [
  'Video ID,Video Title,Video Description,Date Published',
  'abc,"Building a robot, part 1","First build log\nwith a newline",2022-03-04',
  'def,Studio tour,,2022-05-06',
].join('\n');

describe('own-content import (X / TikTok / YouTube own)', () => {
  it('parses own X posts, drops retweets/secrets/coordinates, keeps named place', () => {
    const result = parseOwnContent([{ name: 'data/tweets.js', text: xArchive }]);
    expect(result.byPlatform.x).toBe(1);
    expect(result.droppedSecrets).toBe(1);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].source).toBe('import:x');
    expect(result.entries[0].occurredAt).toBe('2024-01-03');
    expect(result.entries[0].text).toContain('Anaheim, CA');
    expect(result.entries[0].text).not.toContain('33.8');
    expect(result.entries[0].text).not.toContain('someoneelse');
  });

  it('parses own TikTok videos only — liked videos and DMs never read', () => {
    const result = parseOwnContent([{ name: 'user_data_tiktok.json', text: tiktokExport }]);
    expect(result.byPlatform.tiktok).toBe(1);
    expect(result.entries[0].source).toBe('import:tiktok');
    expect(result.entries[0].text).toContain('Bass practice');
    expect(result.entries[0].text).not.toContain('private');
  });

  it('parses own YouTube videos from Takeout CSV with quoted multiline fields', () => {
    const result = parseOwnContent([{ name: 'videos.csv', text: youtubeCsv }]);
    expect(result.byPlatform['youtube-own']).toBe(2);
    expect(result.entries.every((e) => e.source === 'import:youtube-own')).toBe(true);
    expect(result.entries.map((e) => e.text).join(' ')).toContain('Building a robot, part 1');
  });

  it('never treats watch history as own-channel content', () => {
    const history = JSON.stringify([
      { header: 'YouTube', title: 'Watched Some Video', titleUrl: 'https://youtube.com/watch?v=x', time: '2024-01-01T00:00:00Z' },
    ]);
    const result = parseOwnContent([{ name: 'youtube-history.json', text: history }]);
    expect(result.items).toHaveLength(0);
    expect(isOwnContentZipMember('Takeout/YouTube and YouTube Music/history/watch-history.json')).toBe(false);
  });

  it('allowlist: only own-content zip members are read', () => {
    expect(isOwnContentZipMember('data/tweets.js')).toBe(true);
    expect(isOwnContentZipMember('data/direct-messages.js')).toBe(false);
    expect(isOwnContentZipMember('data/follower.js')).toBe(false);
    expect(isOwnContentZipMember('data/like.js')).toBe(false);
    expect(isOwnContentZipMember('Takeout/YouTube and YouTube Music/videos/videos.csv')).toBe(true);
    expect(isOwnContentZipMember('user_data_tiktok.json')).toBe(true);
  });

  it('dedupes identical items across files and clusters by year/theme', () => {
    const result = parseOwnContent([
      { name: 'data/tweets.js', text: xArchive },
      { name: 'data/tweets.js', text: xArchive },
      { name: 'user_data_tiktok.json', text: tiktokExport },
    ]);
    expect(result.items).toHaveLength(2);
    expect(result.entries).toHaveLength(2);
  });

  it('standalone captions stay honestly undated', () => {
    const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello from my own video\n';
    const result = parseOwnContent([{ name: 'captions.srt', text: srt }]);
    expect(result.undated).toBe(1);
    expect(result.entries[0].occurredAt).toBeUndefined();
    expect(result.entries[0].source).toBe('import:youtube-own');
    expect(result.entries[0].text).toContain('Hello from my own video');
  });

  it('sniffs own-content files before the generic social path', () => {
    expect(isOwnContentFile('tweets.js', xArchive)).toBe(true);
    expect(isOwnContentFile('export.json', tiktokExport)).toBe(true);
    expect(isOwnContentFile('videos.csv', youtubeCsv)).toBe(true);
    expect(isOwnContentFile('notes.txt', 'just some lore')).toBe(false);
  });
});
