import { describe, expect, it } from 'vitest';

import {
  mergeSocialMedia,
  normalizeSocialAccount,
  socialAccountLabel,
  socialAccountUrl,
  stampSocialMediaProvenance,
} from './socialAccounts';

describe('normalizeSocialAccount', () => {
  it('canonicalizes @handle, bare handle, and profile URL identically', () => {
    expect(normalizeSocialAccount('instagram', '@jamie.codes')).toBe('jamie.codes');
    expect(normalizeSocialAccount('instagram', 'jamie.codes')).toBe('jamie.codes');
    expect(normalizeSocialAccount('instagram', 'https://www.instagram.com/jamie.codes/?hl=en')).toBe('jamie.codes');
    expect(normalizeSocialAccount('instagram', 'instagram.com/jamie.codes')).toBe('jamie.codes');
  });

  it('handles threads, x, tiktok, youtube, linkedin, github, spotify URLs', () => {
    expect(normalizeSocialAccount('threads', 'https://www.threads.net/@jamie')).toBe('jamie');
    expect(normalizeSocialAccount('twitter', 'https://x.com/jamie_dev')).toBe('jamie_dev');
    expect(normalizeSocialAccount('tiktok', 'https://www.tiktok.com/@jamie?lang=en')).toBe('jamie');
    expect(normalizeSocialAccount('youtube', 'https://www.youtube.com/@JamieBuilds')).toBe('JamieBuilds');
    expect(normalizeSocialAccount('linkedin', 'https://www.linkedin.com/in/jamie-example/')).toBe('jamie-example');
    expect(normalizeSocialAccount('github', 'github.com/jamie-example')).toBe('jamie-example');
    expect(normalizeSocialAccount('spotify', 'https://open.spotify.com/artist/abc123')).toBe('artist/abc123');
  });

  it('keeps facebook legacy profile ids', () => {
    expect(normalizeSocialAccount('facebook', 'https://www.facebook.com/profile.php?id=100012345')).toBe(
      'profile.php?id=100012345',
    );
  });

  it('rejects wrong-host URLs, reserved paths, and junk', () => {
    expect(normalizeSocialAccount('instagram', 'https://x.com/jamie')).toBeUndefined();
    expect(normalizeSocialAccount('instagram', 'https://www.instagram.com/p/ABC123/')).toBeUndefined();
    expect(normalizeSocialAccount('instagram', 'not a handle!')).toBeUndefined();
    expect(normalizeSocialAccount('email', 'not-an-email')).toBeUndefined();
  });

  it('empty clears; email/website/phone normalize', () => {
    expect(normalizeSocialAccount('instagram', '  ')).toBeNull();
    expect(normalizeSocialAccount('email', ' Jamie@Example.COM ')).toBe('jamie@example.com');
    expect(normalizeSocialAccount('website', 'jamie.example.com')).toBe('https://jamie.example.com/');
    expect(normalizeSocialAccount('phone', '+1 (555) 123-4567')).toBe('+15551234567');
  });
});

describe('mergeSocialMedia', () => {
  it('attaches one platform without wiping others; empty clears', () => {
    const existing = { instagram: 'jamie.codes', github: 'jamie-example' };
    const attached = mergeSocialMedia(existing, { threads: '@jamie' });
    expect(attached.value).toEqual({
      instagram: 'jamie.codes',
      github: 'jamie-example',
      threads: 'jamie',
    });
    expect(attached.invalid).toEqual([]);

    const cleared = mergeSocialMedia(attached.value, { instagram: '' });
    expect(cleared.value).toEqual({ github: 'jamie-example', threads: 'jamie' });
  });

  it('reports invalid values and does not store them', () => {
    const result = mergeSocialMedia({}, { instagram: 'https://x.com/jamie', email: '' });
    expect(result.value).toEqual({});
    expect(result.invalid).toEqual(['instagram']);
  });
});

describe('socialAccountUrl / label', () => {
  it('builds profile links and @labels', () => {
    expect(socialAccountUrl('instagram', 'jamie.codes')).toBe('https://www.instagram.com/jamie.codes/');
    expect(socialAccountUrl('twitter', 'jamie_dev')).toBe('https://x.com/jamie_dev');
    expect(socialAccountUrl('facebook', 'profile.php?id=100012345')).toBe(
      'https://www.facebook.com/profile.php?id=100012345',
    );
    expect(socialAccountLabel('threads', 'jamie')).toBe('@jamie');
    expect(socialAccountLabel('email', 'jamie@example.com')).toBe('jamie@example.com');
  });
});

describe('stampSocialMediaProvenance', () => {
  const now = new Date('2026-12-26T12:00:00Z');

  it('stamps only platforms whose account changed', () => {
    const prior = {
      instagram: {
        source: 'user_confirmed',
        via: 'mcp:claude',
        attached_at: '2026-01-01T00:00:00.000Z',
        detached: false,
      },
    };
    const stamped = stampSocialMediaProvenance(
      prior,
      { instagram: 'jamie.codes' },
      { instagram: 'jamie.codes', tiktok: 'jamie' },
      { via: 'web:character_social_tab', now },
    );
    expect(stamped.instagram).toEqual(prior.instagram);
    expect(stamped.tiktok).toEqual({
      source: 'user_confirmed',
      via: 'web:character_social_tab',
      attached_at: '2026-12-26T12:00:00.000Z',
      detached: false,
    });
  });

  it('marks a cleared platform as detached', () => {
    const stamped = stampSocialMediaProvenance(
      null,
      { github: 'jamie-example' },
      {},
      { via: 'web:character_social_tab', now },
    );
    expect(stamped.github.detached).toBe(true);
  });
});
