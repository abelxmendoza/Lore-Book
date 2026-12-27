/**
 * Social accounts attached to a character/person.
 *
 * Storage stays in `characters.metadata.social_media` as a flat
 * platform -> value record (existing shape). Values are canonical:
 * handle platforms store the bare handle (no `@`, no URL), so the same
 * account pasted as `@name`, `name`, or a profile URL lands identically
 * and can be matched across characters/imports. Website/email/phone
 * store the normalized contact value.
 *
 * Attaching is user/agent-confirmed only — nothing here scrapes or
 * verifies ownership of an account.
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

const PROFILE_URL: Partial<Record<SocialPlatform, (handle: string) => string>> = {
  instagram: (h) => `https://www.instagram.com/${h}/`,
  threads: (h) => `https://www.threads.net/@${h}`,
  facebook: (h) => `https://www.facebook.com/${h}`,
  twitter: (h) => `https://x.com/${h}`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  youtube: (h) => (h.startsWith('@') ? `https://www.youtube.com/${h}` : `https://www.youtube.com/@${h}`),
  linkedin: (h) => `https://www.linkedin.com/in/${h}/`,
  github: (h) => `https://github.com/${h}`,
  spotify: (h) => (h.includes('/') ? `https://open.spotify.com/${h}` : `https://open.spotify.com/user/${h}`),
};

/** Hosts whose profile URLs we can reduce to a handle, per platform. */
const PLATFORM_HOSTS: Partial<Record<SocialPlatform, string[]>> = {
  instagram: ['instagram.com'],
  threads: ['threads.net', 'threads.com'],
  facebook: ['facebook.com', 'fb.com'],
  twitter: ['twitter.com', 'x.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  linkedin: ['linkedin.com'],
  github: ['github.com'],
  spotify: ['open.spotify.com', 'spotify.com'],
};

const HANDLE_PATTERN = /^[A-Za-z0-9._-]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Path segments that are site sections, never a person's handle. */
const RESERVED_SEGMENTS = new Set([
  'p', 'reel', 'reels', 'stories', 'explore', 'watch', 'shorts', 'channel',
  'user', 'in', 'company', 'profile.php', 'people', 'groups', 'events',
  'login', 'signup', 'share', 'intent', 'home', 'search', 'settings',
]);

function extractHandleFromUrl(platform: SocialPlatform, raw: string): string | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const hosts = PLATFORM_HOSTS[platform] ?? [];
  if (!hosts.includes(host)) return null;

  // Facebook legacy profile URLs keep their id form; store canonical URL.
  if (platform === 'facebook' && url.pathname.includes('profile.php')) {
    const id = url.searchParams.get('id');
    return id && /^\d+$/.test(id) ? `profile.php?id=${id}` : null;
  }

  const segments = url.pathname.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  if (segments.length === 0) return null;

  if (platform === 'linkedin') {
    // linkedin.com/in/<handle> (also /pub/<handle>/...)
    const idx = segments.findIndex((s) => s === 'in' || s === 'pub');
    const handle = idx >= 0 ? segments[idx + 1] : undefined;
    return handle && HANDLE_PATTERN.test(handle) ? handle : null;
  }
  if (platform === 'spotify') {
    // open.spotify.com/user/<id> | /artist/<id>
    const [kind, id] = segments;
    if ((kind === 'user' || kind === 'artist') && id && HANDLE_PATTERN.test(id)) {
      return kind === 'user' ? id : `artist/${id}`;
    }
    return null;
  }
  if (platform === 'youtube') {
    const [first, second] = segments;
    if (first.startsWith('@')) return first.slice(1);
    if (first === 'channel' && second) return second;
    if (first === 'c' || first === 'user') return second ?? null;
    return null;
  }

  const handle = segments[0].replace(/^@/, '');
  if (RESERVED_SEGMENTS.has(handle.toLowerCase())) return null;
  return HANDLE_PATTERN.test(handle) ? handle : null;
}

/**
 * Normalize one attached account value.
 * Returns the canonical value, `null` to clear the platform, or
 * `undefined` when the value cannot be a valid account for the platform.
 */
export function normalizeSocialAccount(
  platform: SocialPlatform,
  raw: string,
): string | null | undefined {
  const value = raw.trim();
  if (!value) return null;

  if (platform === 'email') {
    const email = value.toLowerCase();
    return EMAIL_PATTERN.test(email) ? email : undefined;
  }
  if (platform === 'phone') {
    const digits = value.replace(/[^\d+]/g, '');
    return digits.replace(/\D/g, '').length >= 7 ? digits : undefined;
  }
  if (platform === 'website') {
    try {
      const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
      return url.hostname.includes('.') ? url.toString() : undefined;
    } catch {
      return undefined;
    }
  }

  // A bare dotted handle (jamie.codes) is not a URL: require a scheme or a path.
  const looksLikeUrl = /^https?:\/\//i.test(value) || /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//i.test(value);
  if (looksLikeUrl) {
    return extractHandleFromUrl(platform, value) ?? undefined;
  }
  const handle = value.replace(/^@/, '').replace(/\/+$/, '');
  return HANDLE_PATTERN.test(handle) ? handle : undefined;
}

export interface MergeSocialMediaResult {
  value: SocialMediaRecord;
  /** Platforms whose supplied value was invalid and therefore not stored. */
  invalid: SocialPlatform[];
}

/**
 * Merge a patch of attached accounts into the existing record.
 * Only platforms present in the patch change; an empty string clears
 * that platform. Unknown keys in the existing record are preserved
 * only if they are known platforms with string values.
 */
export function mergeSocialMedia(
  existing: Record<string, unknown> | null | undefined,
  patch: Record<string, unknown> | null | undefined,
): MergeSocialMediaResult {
  const value: SocialMediaRecord = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const current = existing?.[platform];
    if (typeof current === 'string' && current.trim()) value[platform] = current.trim();
  }
  const invalid: SocialPlatform[] = [];
  if (patch) {
    for (const platform of SOCIAL_PLATFORMS) {
      if (!(platform in patch)) continue;
      const raw = patch[platform];
      if (raw === null || raw === undefined) {
        delete value[platform];
        continue;
      }
      if (typeof raw !== 'string') {
        invalid.push(platform);
        continue;
      }
      const normalized = normalizeSocialAccount(platform, raw);
      if (normalized === undefined) invalid.push(platform);
      else if (normalized === null) delete value[platform];
      else value[platform] = normalized;
    }
  }
  return { value, invalid };
}

/** Public profile URL for an attached account, when one exists. */
export function socialAccountUrl(platform: SocialPlatform, value: string): string | null {
  if (platform === 'website') return value;
  if (platform === 'email') return `mailto:${value}`;
  if (platform === 'phone') return `tel:${value}`;
  if (platform === 'facebook' && value.startsWith('profile.php')) {
    return `https://www.facebook.com/${value}`;
  }
  return PROFILE_URL[platform]?.(value.replace(/^@/, '')) ?? null;
}

/** Display form: `@handle` for handle platforms, raw value otherwise. */
export function socialAccountLabel(platform: SocialPlatform, value: string): string {
  if (platform === 'website' || platform === 'email' || platform === 'phone') return value;
  if (platform === 'facebook' && value.startsWith('profile.php')) return 'Facebook profile';
  if (platform === 'spotify' && value.includes('/')) return 'Spotify artist';
  return `@${value.replace(/^@/, '')}`;
}

export type SocialMediaProvenanceEntry = {
  source: string;
  via: string;
  attached_at: string;
  detached: boolean;
};

/**
 * Stamp provenance for platforms whose attached account actually changed
 * between `before` and `after`. Unchanged platforms keep their existing
 * stamp, so re-saving a profile never rewrites who attached a handle or
 * when. Used by every attach path (web Social tab, character create,
 * MCP attach_social_account) so a handle's origin is always recorded.
 */
export function stampSocialMediaProvenance(
  existingProvenance: Record<string, unknown> | null | undefined,
  before: SocialMediaRecord | null | undefined,
  after: SocialMediaRecord,
  opts: { via: string; source?: string; now?: Date },
): Record<string, SocialMediaProvenanceEntry> {
  const out: Record<string, SocialMediaProvenanceEntry> = {};
  for (const platform of SOCIAL_PLATFORMS) {
    const prior = existingProvenance?.[platform];
    if (prior && typeof prior === 'object') {
      out[platform] = prior as SocialMediaProvenanceEntry;
    }
  }
  const attachedAt = (opts.now ?? new Date()).toISOString();
  for (const platform of SOCIAL_PLATFORMS) {
    if ((before?.[platform] ?? null) === (after[platform] ?? null)) continue;
    out[platform] = {
      source: opts.source ?? 'user_confirmed',
      via: opts.via,
      attached_at: attachedAt,
      detached: !(platform in after),
    };
  }
  return out;
}
