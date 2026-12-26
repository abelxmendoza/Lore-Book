/**
 * Social accounts attached to a character/person (web mirror of the
 * server's socialAccounts service). Stored values are canonical bare
 * handles; this builds display labels + profile links from them.
 */

export const SOCIAL_PLATFORMS = [
  'instagram',
  'threads',
  'facebook',
  'twitter',
  'tiktok',
  'youtube',
  'linkedin',
  'github',
  'spotify',
  'website',
  'email',
  'phone',
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export type SocialMediaRecord = Partial<Record<SocialPlatform, string>>;

export const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  threads: 'Threads',
  facebook: 'Facebook',
  twitter: 'Twitter/X',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  github: 'GitHub',
  spotify: 'Spotify',
  website: 'Website',
  email: 'Email',
  phone: 'Phone',
};

export function socialAccountUrl(platform: SocialPlatform, value: string): string | null {
  const handle = value.trim().replace(/^@/, '');
  if (!handle) return null;
  switch (platform) {
    case 'instagram':
      return `https://www.instagram.com/${handle}/`;
    case 'threads':
      return `https://www.threads.net/@${handle}`;
    case 'facebook':
      return `https://www.facebook.com/${handle}`;
    case 'twitter':
      return `https://x.com/${handle}`;
    case 'tiktok':
      return `https://www.tiktok.com/@${handle}`;
    case 'youtube':
      return `https://www.youtube.com/@${handle}`;
    case 'linkedin':
      return `https://www.linkedin.com/in/${handle}/`;
    case 'github':
      return `https://github.com/${handle}`;
    case 'spotify':
      return handle.includes('/')
        ? `https://open.spotify.com/${handle}`
        : `https://open.spotify.com/user/${handle}`;
    case 'website':
      return /^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`;
    case 'email':
      return `mailto:${value.trim()}`;
    case 'phone':
      return `tel:${value.trim()}`;
    default:
      return null;
  }
}

export function socialAccountLabel(platform: SocialPlatform, value: string): string {
  const trimmed = value.trim();
  if (platform === 'website' || platform === 'email' || platform === 'phone') return trimmed;
  if (platform === 'facebook' && trimmed.startsWith('profile.php')) return 'Facebook profile';
  if (platform === 'spotify' && trimmed.includes('/')) return 'Spotify artist';
  return `@${trimmed.replace(/^@/, '')}`;
}

/** Attached accounts in display order, skipping blanks. */
export function attachedSocialAccounts(
  socialMedia: SocialMediaRecord | null | undefined,
): Array<{ platform: SocialPlatform; value: string; label: string; url: string | null }> {
  if (!socialMedia) return [];
  return SOCIAL_PLATFORMS.flatMap((platform) => {
    const value = socialMedia[platform]?.trim();
    if (!value) return [];
    return [
      {
        platform,
        value,
        label: socialAccountLabel(platform, value),
        url: socialAccountUrl(platform, value),
      },
    ];
  });
}
