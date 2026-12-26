import { describe, expect, it } from 'vitest';

import { attachedSocialAccounts, socialAccountLabel, socialAccountUrl } from './socialAccounts';

describe('socialAccounts (web)', () => {
  it('builds profile urls from canonical handles', () => {
    expect(socialAccountUrl('instagram', 'jamie.codes')).toBe('https://www.instagram.com/jamie.codes/');
    expect(socialAccountUrl('threads', '@jamie')).toBe('https://www.threads.net/@jamie');
    expect(socialAccountUrl('tiktok', 'jamie')).toBe('https://www.tiktok.com/@jamie');
    expect(socialAccountUrl('spotify', 'artist/abc123')).toBe('https://open.spotify.com/artist/abc123');
    expect(socialAccountUrl('email', 'jamie@example.com')).toBe('mailto:jamie@example.com');
  });

  it('labels handles with @ and leaves contact values raw', () => {
    expect(socialAccountLabel('instagram', 'jamie.codes')).toBe('@jamie.codes');
    expect(socialAccountLabel('website', 'https://jamie.example.com/')).toBe('https://jamie.example.com/');
  });

  it('lists attached accounts in platform order, skipping blanks', () => {
    const attached = attachedSocialAccounts({
      github: 'jamie-example',
      instagram: 'jamie.codes',
      threads: '  ',
      email: undefined,
    });
    expect(attached.map((a) => a.platform)).toEqual(['instagram', 'github']);
    expect(attached[0].label).toBe('@jamie.codes');
  });
});
