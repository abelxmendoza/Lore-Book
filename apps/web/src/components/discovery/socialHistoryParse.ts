/**
 * Social / content-media history import — turn your own Instagram and
 * Facebook posts, reels, stories, highlights, photos, and videos into
 * dated life stories (Threads/X text posts ride the same path).
 *
 * Fast/easy/private by design, mirroring email history import:
 * - Agent path (fastest): a connected AI audits the socials the user already
 *   connected (Instagram/Facebook/Threads/X), previews dated stories, and
 *   ingests only approved ones via LoreBook MCP (provenance
 *   import:social:<platform>).
 * - File path: user drops the Meta Accounts Center "Download your
 *   information" export (.zip as-is, or a single posts/media .json/.html).
 *   Parsing happens in the browser; the raw export never leaves the device.
 *   Inside a zip only allowlisted own-content files are extracted — media
 *   binaries, messages, followers, saved/liked, and comments files are
 *   skipped without reading their bytes.
 * - Own content only: captions, dates, media kind, media filename, and a
 *   tagged venue/city label. DMs, comments by others, likers,
 *   followers/following, saved posts, close-friends lists, precise
 *   locations/coordinates, codes, and secrets are dropped, never lore.
 * - Photo/video binaries are NOT uploaded or stored in lore; stories
 *   reference filenames + dates + captions only.
 * - Items cluster by year + platform + theme into a small set of
 *   previewable stories imported through /api/import/lore; duplicates
 *   (including vs existing import:social lore) merge server-side and the
 *   Memory Review Queue guards canon for high-risk writes.
 *
 * Honest note: built from the documented Meta export shapes and synthetic
 * fixtures; not yet verified against a real Accounts Center export.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type SocialPlatform = 'instagram' | 'facebook' | 'threads' | 'x' | 'social';
export type SocialTheme = 'music' | 'making' | 'school' | 'work' | 'travel' | 'fitness' | 'life';
export type SocialMediaKind = 'post' | 'photo' | 'video' | 'reel' | 'story' | 'highlight';

export type SocialPost = {
  platform: SocialPlatform;
  /** Caption / post text. Empty for captionless media (still counted). */
  text: string;
  date: Date;
  theme: SocialTheme;
  kind: SocialMediaKind;
  /** Basename of the media file in the export, e.g. IMG_1234.jpg. Reference only. */
  mediaFile?: string;
  /** Tagged venue/city label only — never coordinates or a street address. */
  place?: string;
};

const SECRET_TEXT =
  /\b(verification code|security code|one[- ]time code|password reset|reset your password|sign[- ]in attempt|security alert)\b/i;
// Keys that hold private conversations / other people / device metadata — never lore.
const PRIVATE_KEY =
  /^(messages?|dms?|inbox|conversations?|comments?|followers?|following|close_friends|saved(_posts)?|liked(_posts|_media)?|likes?|likers?|blocked(_accounts|_users)?|ads?|search_history|login_history|security|personal_information|connections?|friends?|media_metadata|exif_data|camera_metadata)$/i;

const THEME_RULES: Array<[SocialTheme, RegExp]> = [
  ['music', /\b(single|album|song|spotify|track|gig|concert|bass|synth|released|dropped)\b/i],
  ['making', /\b(robot|robotics|drone|built|building|prototype|hackathon|code|coding|shipped|launched)\b/i],
  ['school', /\b(university|college|school|graduat|semester|course|student|degree)\b/i],
  ['work', /\b(new job|started at|promotion|work|career|hired|team)\b/i],
  ['travel', /\b(trip|flight|travel|vacation|visited|road trip)\b/i],
  ['fitness', /\b(gym|training|marathon|run|workout|jiu|martial)\b/i],
];

export function classifySocialTheme(text: string): SocialTheme {
  for (const [theme, rule] of THEME_RULES) if (rule.test(text)) return theme;
  return 'life';
}

export function detectSocialPlatform(name: string, raw: string): SocialPlatform {
  const hay = `${name} ${raw.slice(0, 4000)}`.toLowerCase();
  if (/instagram|ig_|your_instagram_activity/.test(hay)) return 'instagram';
  if (/threads/.test(hay)) return 'threads';
  if (/facebook|fb_|your_facebook_activity/.test(hay)) return 'facebook';
  if (/twitter|\bx archive\b|tweets?\.js/.test(hay)) return 'x';
  return 'social';
}

/**
 * Meta exports famously double-encode UTF-8 as Latin-1 ("cafÃ©", "ðŸŽ¸").
 * Repair only when the mojibake signature is present; leave clean text alone.
 */
export function fixMetaEncoding(text: string): string {
  if (!/Ã[\u0080-\u00bf]|â€|ðŸ/.test(text)) return text;
  if ([...text].some((ch) => ch.charCodeAt(0) > 0xff)) return text;
  try {
    const bytes = Uint8Array.from([...text].map((ch) => ch.charCodeAt(0)));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return text;
  }
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = fixMetaEncoding(value).replace(/\s+/g, ' ').trim();
  // A bare media filename is not a caption.
  if (/^[\w .()-]+\.(jpe?g|png|heic|webp|gif|mp4|mov|webm)$/i.test(text)) return '';
  return text;
}

function toDate(value: unknown): Date | null {
  if (typeof value === 'number') {
    const ms = value < 1e12 ? value * 1000 : value; // epoch seconds vs ms
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function mediaBasename(uri: unknown): string | undefined {
  if (typeof uri !== 'string' || !uri) return undefined;
  const base = uri.split(/[\\/]/).pop()?.split('?')[0] ?? '';
  return /\.(jpe?g|png|heic|webp|gif|mp4|mov|webm)$/i.test(base) ? base : undefined;
}

function kindFromFile(mediaFile: string | undefined, hint?: SocialMediaKind): SocialMediaKind {
  if (hint && hint !== 'post') return hint;
  if (mediaFile && /\.(mp4|mov|webm)$/i.test(mediaFile)) return 'video';
  if (mediaFile) return 'photo';
  return hint ?? 'post';
}

function kindHintFromKey(key: string): SocialMediaKind | undefined {
  if (/reels?/i.test(key)) return 'reel';
  if (/stories|story/i.test(key)) return 'story';
  if (/highlights?/i.test(key)) return 'highlight';
  if (/videos?/i.test(key)) return 'video';
  if (/photos?|profile_photos/i.test(key)) return 'photo';
  return undefined;
}

/**
 * Tagged place, venue/city only. Coordinates are never read; anything that
 * looks like a street address, a coordinate pair, or "Home" is dropped.
 */
export function sanitizePlaceLabel(value: unknown): string | undefined {
  const label = cleanText(value);
  if (!label || label.length > 80) return undefined;
  if (/^home$/i.test(label)) return undefined;
  if (/^\d+\s+\S/.test(label)) return undefined; // street address
  if (/-?\d{1,3}\.\d{3,}/.test(label)) return undefined; // coordinates
  if (label.includes('@')) return undefined;
  return label;
}

function placeOf(obj: Record<string, unknown>): string | undefined {
  for (const key of ['place', 'location']) {
    const v = obj[key];
    if (typeof v === 'string') {
      const label = sanitizePlaceLabel(v);
      if (label) return label;
    } else if (v && typeof v === 'object') {
      const label = sanitizePlaceLabel((v as Record<string, unknown>).name);
      if (label) return label;
    }
  }
  return undefined;
}

function postText(obj: Record<string, unknown>): string {
  // Common export shapes: caption/description/title/text/full_text,
  // FB data[].post, IG media[].title, X tweet.full_text.
  const direct = obj.caption ?? obj.description ?? obj.title ?? obj.text ?? obj.full_text ?? obj.post;
  const text = cleanText(direct);
  if (text) return text;
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (item && typeof item === 'object') {
        const t = cleanText((item as Record<string, unknown>).post);
        if (t) return t;
      }
    }
  }
  if (obj.tweet && typeof obj.tweet === 'object') return postText(obj.tweet as Record<string, unknown>);
  return '';
}

function postDate(obj: Record<string, unknown>): Date | null {
  const raw =
    obj.creation_timestamp ?? obj.timestamp ?? obj.created_at ?? obj.date ?? obj.occurredAt;
  const d = toDate(raw);
  if (d) return d;
  if (obj.tweet && typeof obj.tweet === 'object') return postDate(obj.tweet as Record<string, unknown>);
  return null;
}

type WalkContext = { kindHint?: SocialMediaKind; fallbackText?: string; fallbackDate?: Date | null; place?: string };

/** Walk export JSON, collecting own dated posts/media; private subtrees skipped. */
export function collectSocialPosts(
  node: unknown,
  platform: SocialPlatform,
  out: SocialPost[] = [],
  depth = 0,
  context: WalkContext = {},
): SocialPost[] {
  if (depth > 8 || node == null) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectSocialPosts(item, platform, out, depth + 1, context);
    return out;
  }
  if (typeof node !== 'object') return out;
  const obj = node as Record<string, unknown>;
  const mediaFile = mediaBasename(obj.uri ?? obj.media_uri ?? obj.file);
  const hasMediaChildren = Array.isArray(obj.media) && obj.media.length > 0;
  const text = postText(obj) || (mediaFile ? (context.fallbackText ?? '') : '');
  const date = postDate(obj) ?? (mediaFile ? (context.fallbackDate ?? null) : null);
  const place = placeOf(obj) ?? context.place;

  // Emit this node when it is a dated post/caption or a dated media item.
  // A wrapper whose children carry the media (IG post -> media[]) is not
  // double-counted; its caption/date/place fall through to the children.
  if (date && !hasMediaChildren && (text || mediaFile) && !SECRET_TEXT.test(text)) {
    out.push({
      platform,
      text: text.slice(0, 280),
      date,
      theme: classifySocialTheme(text),
      kind: kindFromFile(mediaFile, context.kindHint),
      mediaFile,
      place,
    });
  }

  const childContext: WalkContext = {
    kindHint: context.kindHint,
    fallbackText: hasMediaChildren ? postText(obj) || context.fallbackText : context.fallbackText,
    fallbackDate: hasMediaChildren ? postDate(obj) ?? context.fallbackDate : context.fallbackDate,
    place,
  };
  for (const [key, value] of Object.entries(obj)) {
    if (PRIVATE_KEY.test(key)) continue;
    if (value && typeof value === 'object') {
      collectSocialPosts(value, platform, out, depth + 1, {
        ...childContext,
        kindHint: kindHintFromKey(key) ?? childContext.kindHint,
      });
    }
  }
  return out;
}

const THEME_LABEL: Record<SocialTheme, string> = {
  music: 'music I shared',
  making: 'things I was building',
  school: 'school life',
  work: 'work life',
  travel: 'travel',
  fitness: 'training',
  life: 'life moments',
};

const KIND_LABEL: Record<SocialMediaKind, [string, string]> = {
  post: ['post', 'posts'],
  photo: ['photo', 'photos'],
  video: ['video', 'videos'],
  reel: ['reel', 'reels'],
  story: ['story', 'stories'],
  highlight: ['highlight', 'highlights'],
};

function kindCounts(items: SocialPost[]): string {
  const counts = new Map<SocialMediaKind, number>();
  for (const item of items) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, n]) => `${n} ${KIND_LABEL[kind][n === 1 ? 0 : 1]}`)
    .join(', ');
}

/** Cluster posts/media into one dated story per year + platform + theme. */
export function socialPostsToStories(posts: SocialPost[], source = 'import:social'): ImportLoreEntry[] {
  const clusters = new Map<string, SocialPost[]>();
  for (const post of posts) {
    const key = `${post.date.getFullYear()}:${post.platform}:${post.theme}`;
    clusters.set(key, [...(clusters.get(key) ?? []), post]);
  }
  return [...clusters.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => {
      const [year, platform, theme] = key.split(':') as [string, SocialPlatform, SocialTheme];
      const examples = items.filter((i) => i.text).slice(0, 3).map((i) => `"${i.text}"`).join(', ');
      const places = [...new Set(items.map((i) => i.place).filter(Boolean))].slice(0, 3);
      const files = [...new Set(items.map((i) => i.mediaFile).filter(Boolean))].slice(0, 2);
      const earliest = items.reduce((a, b) => (a.date < b.date ? a : b));
      const parts = [
        `In ${year}, my ${platform} content shows ${THEME_LABEL[theme]} (${kindCounts(items)}${examples ? `, e.g. ${examples}` : ''}).`,
      ];
      if (places.length > 0) parts.push(`Tagged places include ${places.join(', ')}.`);
      if (files.length > 0) {
        parts.push(
          `Media files stay in my ${platform} export (e.g. ${files.join(', ')}) — only captions, dates, and place labels were imported, not the photos or videos themselves.`,
        );
      }
      return {
        text: parts.join(' '),
        occurredAt: earliest.date.toISOString().slice(0, 10),
        source: `${source}:${platform}`,
      };
    });
}

const META_DENY_SEGMENT =
  /(^|\/)(messages?|inbox|followers?|following|close_friends|saved|liked|likes?|comments?|ads?|search|security|login|personal_information|connections?|friends?|blocked)(\/|$)/i;
const META_ALLOW_FILE =
  /(posts?(_\d+)?|archived_posts|reels?|stories|highlights?|profile_photos|your_posts(_\d+)?|your_photos|your_videos|photos?|videos?|albums?|media)\.(json|html?)$/i;
const META_ALLOW_DIR = /(your_instagram_activity|your_facebook_activity|content|media|posts|photos_and_videos|photos|videos)\//i;

/**
 * Zip-member allowlist for a Meta Accounts Center export: only own-content
 * metadata files (posts/reels/stories/highlights/photos/videos/albums as
 * .json/.html) are extracted. Media binaries and every private section
 * (messages, followers, saved, liked, comments…) are skipped unread.
 */
export function isMetaMediaZipMember(name: string): boolean {
  const normalized = name.replace(/\\/g, '/');
  if (!/\.(json|html?)$/i.test(normalized)) return false;
  if (META_DENY_SEGMENT.test(normalized)) return false;
  const base = normalized.split('/').pop() ?? normalized;
  if (META_ALLOW_FILE.test(base)) return true;
  // Facebook album files are often numeric ids under photos_and_videos/album/.
  if (/photos_and_videos\/(album|videos?)\//i.test(normalized)) return true;
  return META_ALLOW_DIR.test(normalized) && /(post|media|photo|video|reel|stor|highlight|album)/i.test(base);
}

export function isSocialFile(name: string, raw: string): boolean {
  if (/\.html?$/i.test(name)) {
    return /instagram|facebook|posts?|media|photos?|videos?/i.test(name) ||
      /your_instagram_activity|your_facebook_activity/i.test(raw.slice(0, 20000));
  }
  if (!/\.json$/i.test(name)) return false;
  if (/instagram|facebook|threads|twitter|tweets?|posts?|media|reels?|stories|highlights?|photos?|videos?|albums?/i.test(name)) return true;
  // Content sniff: dated post-like objects, and not a plain lore JSON array.
  return /"(creation_timestamp|full_text|caption)"/.test(raw.slice(0, 20000));
}

const HTML_DATE =
  /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?/i;

function stripTags(html: string): string {
  return fixMetaEncoding(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' '),
  );
}

/**
 * Meta HTML export (the non-JSON "Download your information" format):
 * own-content blocks carry a caption, an optional media file reference,
 * and a human date. Conservative by design — a block with no parseable
 * date or no caption/media is skipped, never guessed.
 */
export function collectSocialPostsFromHtml(
  name: string,
  raw: string,
  platform: SocialPlatform,
): SocialPost[] {
  const kindHint = kindHintFromKey(name);
  const blocks = raw.split(/class="[^"]*(?:\bpam\b|_a6-g)[^"]*"/i).slice(1);
  const chunks = blocks.length > 0 ? blocks : [raw];
  const out: SocialPost[] = [];
  for (const chunk of chunks) {
    const text = stripTags(chunk);
    const dateMatch = text.match(HTML_DATE);
    if (!dateMatch) continue;
    const date = new Date(dateMatch[0]);
    if (Number.isNaN(date.getTime())) continue;
    const mediaMatch = chunk.match(/(?:src|href)="([^"]+\.(?:jpe?g|png|heic|webp|gif|mp4|mov|webm))"/i);
    const mediaFile = mediaMatch ? mediaBasename(mediaMatch[1]) : undefined;
    const lines = text
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line && !HTML_DATE.test(line) && line.length > 2);
    const caption = lines.sort((a, b) => b.length - a.length)[0] ?? '';
    const cleanCaption = cleanText(caption).slice(0, 280);
    if ((!cleanCaption && !mediaFile) || SECRET_TEXT.test(cleanCaption)) continue;
    out.push({
      platform,
      text: cleanCaption,
      date,
      theme: classifySocialTheme(cleanCaption),
      kind: kindFromFile(mediaFile, kindHint),
      mediaFile,
    });
  }
  return out;
}

/** Dedupe across files/sections: same caption same day, or same media file. */
export function dedupeSocialPosts(posts: SocialPost[]): SocialPost[] {
  const seen = new Set<string>();
  return posts.filter((p) => {
    const keys = [
      p.text ? `${p.platform}|${p.date.toISOString().slice(0, 10)}|${p.text.toLowerCase()}` : '',
      p.mediaFile ? `${p.platform}|file|${p.mediaFile}|${p.date.toISOString().slice(0, 10)}` : '',
    ].filter(Boolean);
    if (keys.length === 0) return false;
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

export type SocialHistoryResult = {
  platform: SocialPlatform;
  posts: SocialPost[];
  entries: ImportLoreEntry[];
  /** Human summary, e.g. "instagram: 12 photos, 3 reels; facebook: 4 posts". */
  summary: string;
};

function summarize(posts: SocialPost[]): string {
  const byPlatform = new Map<SocialPlatform, SocialPost[]>();
  for (const post of posts) byPlatform.set(post.platform, [...(byPlatform.get(post.platform) ?? []), post]);
  return [...byPlatform.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([platform, items]) => `${platform}: ${kindCounts(items)}`)
    .join('; ');
}

/** Parse several export files at once (a whole Meta zip's allowlisted members). */
export function parseSocialHistoryFiles(
  files: Array<{ name: string; text: string }>,
  source = 'import:social',
): SocialHistoryResult {
  const all: SocialPost[] = [];
  for (const file of files) {
    const platform = detectSocialPlatform(file.name, file.text);
    if (/\.html?$/i.test(file.name)) {
      all.push(...collectSocialPostsFromHtml(file.name, file.text, platform));
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.text);
    } catch {
      continue;
    }
    const kindHint = kindHintFromKey(file.name.split('/').pop() ?? file.name);
    all.push(...collectSocialPosts(parsed, platform, [], 0, { kindHint }));
  }
  const posts = dedupeSocialPosts(all).sort((a, b) => a.date.getTime() - b.date.getTime());
  const platforms = [...new Set(posts.map((p) => p.platform))];
  return {
    platform: platforms.length === 1 ? platforms[0] : 'social',
    posts,
    entries: socialPostsToStories(posts, source),
    summary: summarize(posts),
  };
}

export function parseSocialHistory(name: string, raw: string, source = 'import:social'): SocialHistoryResult {
  return parseSocialHistoryFiles([{ name, text: raw }], source);
}
