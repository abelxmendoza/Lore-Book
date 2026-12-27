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

import {
  isMetaMediaZipMember,
  parseSocialHistoryFiles,
  sanitizePlaceLabel,
} from './socialHistoryParse';

describe('meta content-media import (Instagram/Facebook)', () => {
  const igPosts = JSON.stringify([
    {
      media: [
        {
          uri: 'media/posts/202401/IMG_0001.jpg',
          creation_timestamp: 1704499200,
          title: 'Gig night at the venue',
          media_metadata: { photo_metadata: { exif_data: [{ latitude: 34.0522, longitude: -118.2437 }] } },
        },
      ],
      title: 'Gig night at the venue',
    },
  ]);
  const igReels = JSON.stringify({
    ig_reels_media: [
      { media: [{ uri: 'media/reels/clip1.mp4', creation_timestamp: 1704585600, title: 'New single teaser' }] },
    ],
  });
  const igStories = JSON.stringify({
    ig_stories: [{ uri: 'media/stories/s1.jpg', creation_timestamp: 1704672000, title: '' }],
  });
  const fbPosts = JSON.stringify([
    {
      timestamp: 1704499200,
      data: [{ post: 'Road trip through the desert' }],
      attachments: [
        {
          data: [
            {
              media: { uri: 'photos_and_videos/IMG_0002.jpg', creation_timestamp: 1704499200, title: '' },
              place: { name: 'Joshua Tree', coordinate: { latitude: 34.01, longitude: -116.31 } },
            },
          ],
        },
      ],
      comments: [{ comment: 'someone else said this', timestamp: 1704499300 }],
    },
  ]);

  it('parses IG posts/reels/stories + FB posts/photos with kinds, places, no coordinates', () => {
    const { posts, entries, summary } = parseSocialHistoryFiles([
      { name: 'your_instagram_activity/media/posts_1.json', text: igPosts },
      { name: 'your_instagram_activity/media/reels.json', text: igReels },
      { name: 'your_instagram_activity/media/stories.json', text: igStories },
      { name: 'your_facebook_activity/posts/your_posts_1.json', text: fbPosts },
    ]);
    const kinds = posts.map((p) => `${p.platform}:${p.kind}`).sort();
    expect(kinds).toContain('instagram:photo');
    expect(kinds).toContain('instagram:reel');
    expect(kinds).toContain('instagram:story');
    expect(kinds).toContain('facebook:post');
    expect(kinds).toContain('facebook:photo');
    expect(posts.find((p) => p.place)?.place).toBe('Joshua Tree');
    const all = entries.map((e) => e.text).join(' ');
    expect(all).not.toContain('34.0522');
    expect(all).not.toContain('-116.31');
    expect(all).not.toContain('someone else');
    expect(all).toContain('IMG_0001.jpg');
    expect(all).toContain('only captions, dates, and place labels were imported');
    expect(entries.map((e) => e.source)).toContain('import:social:instagram');
    expect(entries.map((e) => e.source)).toContain('import:social:facebook');
    expect(summary).toContain('instagram:');
  });

  it('dedupes the same content repeated across export files', () => {
    const { posts } = parseSocialHistoryFiles([
      { name: 'instagram/posts_1.json', text: igPosts },
      { name: 'instagram/archived_posts.json', text: igPosts },
    ]);
    expect(posts).toHaveLength(1);
  });

  it('repairs Meta mojibake in captions', () => {
    const raw = JSON.stringify([{ media: [{ uri: 'media/posts/a.jpg', creation_timestamp: 1704499200, title: 'cafÃ© gig \u00f0\u009f\u008e\u00b8' }] }]);
    const { posts } = parseSocialHistoryFiles([{ name: 'instagram/posts_1.json', text: raw }]);
    expect(posts[0].text).toContain('café');
  });

  it('zip allowlist: own-content metadata only, binaries and private sections unread', () => {
    expect(isMetaMediaZipMember('your_instagram_activity/media/posts_1.json')).toBe(true);
    expect(isMetaMediaZipMember('your_instagram_activity/media/reels.json')).toBe(true);
    expect(isMetaMediaZipMember('your_instagram_activity/media/stories.html')).toBe(true);
    expect(isMetaMediaZipMember('your_facebook_activity/posts/your_posts_1.json')).toBe(true);
    expect(isMetaMediaZipMember('your_facebook_activity/photos_and_videos/album/12345.json')).toBe(true);
    expect(isMetaMediaZipMember('media/posts/202401/IMG_0001.jpg')).toBe(false);
    expect(isMetaMediaZipMember('your_instagram_activity/messages/inbox/chat/message_1.json')).toBe(false);
    expect(isMetaMediaZipMember('connections/followers_and_following/followers_1.json')).toBe(false);
    expect(isMetaMediaZipMember('your_instagram_activity/saved/saved_posts.json')).toBe(false);
    expect(isMetaMediaZipMember('your_facebook_activity/comments/comments.json')).toBe(false);
    expect(isMetaMediaZipMember('personal_information/personal_information.json')).toBe(false);
  });

  it('parses Meta HTML export blocks conservatively', () => {
    const html = `<div class="pam _3-95"><div>Studio session with the band</div><img src="media/posts/IMG_9.jpg"><div>Jan 5, 2024 6:30 PM</div></div>
      <div class="pam _3-95"><div>Undated block that must be skipped</div></div>`;
    const { posts } = parseSocialHistoryFiles([
      { name: 'your_facebook_activity/posts/your_posts_1.html', text: html },
    ]);
    expect(posts).toHaveLength(1);
    expect(posts[0].text).toContain('Studio session');
    expect(posts[0].mediaFile).toBe('IMG_9.jpg');
    expect(posts[0].kind).toBe('photo');
  });

  it('place labels: venue/city kept, street address and Home dropped', () => {
    expect(sanitizePlaceLabel('The Wiltern, Los Angeles')).toBe('The Wiltern, Los Angeles');
    expect(sanitizePlaceLabel('123 Main Street')).toBeUndefined();
    expect(sanitizePlaceLabel('Home')).toBeUndefined();
    expect(sanitizePlaceLabel('34.0522, -118.2437')).toBeUndefined();
  });
});
