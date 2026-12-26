/**
 * Social history import — turn your own posts into dated life stories.
 *
 * Fast/easy/private by design, mirroring email history import:
 * - Agent path (fastest): a connected AI audits the socials the user already
 *   connected (Instagram/Facebook/Threads/X), previews dated stories, and
 *   ingests only approved ones via LoreBook MCP (provenance import:social).
 * - File path: user drops a platform data-export JSON (Instagram/Facebook
 *   "Download your information", X archive, Threads export). Parsing happens
 *   in the browser; raw exports never leave the device.
 * - Own posts only. DMs/messages, other people's content, precise locations,
 *   codes, password resets, and secrets are dropped, never turned into lore.
 * - Posts cluster by year + platform + theme into a small set of previewable
 *   stories imported through /api/import/lore; duplicates merge and the
 *   Memory Review Queue guards canon for high-risk writes.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type SocialPlatform = 'instagram' | 'facebook' | 'threads' | 'x' | 'social';
export type SocialTheme = 'music' | 'making' | 'school' | 'work' | 'travel' | 'fitness' | 'life';

export type SocialPost = {
  platform: SocialPlatform;
  text: string;
  date: Date;
  theme: SocialTheme;
};

const SECRET_TEXT =
  /\b(verification code|security code|one[- ]time code|password reset|reset your password|sign[- ]in attempt|security alert)\b/i;
// Keys that hold private conversations / other people — never lore.
const PRIVATE_KEY = /^(messages?|dms?|inbox|conversations?|comments?|followers?|following|close_friends)$/i;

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
  if (/instagram|ig_/.test(hay)) return 'instagram';
  if (/threads/.test(hay)) return 'threads';
  if (/facebook|fb_/.test(hay)) return 'facebook';
  if (/twitter|\bx archive\b|tweets?\.js/.test(hay)) return 'x';
  return 'social';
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

function postText(obj: Record<string, unknown>): string {
  // Common export shapes: caption/title/text/full_text, FB data[].post,
  // IG media[].title, X tweet.full_text. Location fields are never read.
  const direct = obj.caption ?? obj.title ?? obj.text ?? obj.full_text ?? obj.post;
  if (typeof direct === 'string') return direct;
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (item && typeof item === 'object') {
        const t = (item as Record<string, unknown>).post;
        if (typeof t === 'string') return t;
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

/** Walk export JSON, collecting own dated posts; private subtrees skipped. */
export function collectSocialPosts(
  node: unknown,
  platform: SocialPlatform,
  out: SocialPost[] = [],
  depth = 0,
): SocialPost[] {
  if (depth > 6 || node == null) return out;
  if (Array.isArray(node)) {
    for (const item of node) collectSocialPosts(item, platform, out, depth + 1);
    return out;
  }
  if (typeof node !== 'object') return out;
  const obj = node as Record<string, unknown>;
  const text = postText(obj).replace(/\s+/g, ' ').trim();
  const date = postDate(obj);
  if (text && date && !SECRET_TEXT.test(text)) {
    out.push({ platform, text: text.slice(0, 280), date, theme: classifySocialTheme(text) });
  }
  for (const [key, value] of Object.entries(obj)) {
    if (PRIVATE_KEY.test(key)) continue;
    if (value && typeof value === 'object') collectSocialPosts(value, platform, out, depth + 1);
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

/** Cluster posts into one dated story per year + platform + theme. */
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
      const examples = items.slice(0, 3).map((i) => `"${i.text}"`).join(', ');
      const earliest = items.reduce((a, b) => (a.date < b.date ? a : b));
      return {
        text: `In ${year}, my ${platform} posts show ${THEME_LABEL[theme]} (${items.length} ${items.length===1?'post':'posts'}, e.g. ${examples}).`,
        occurredAt: earliest.date.toISOString().slice(0, 10),
        source: `${source}:${platform}`,
      };
    });
}

export function isSocialFile(name: string, raw: string): boolean {
  if (!/\.json$/i.test(name)) return false;
  if (/instagram|facebook|threads|twitter|tweets?|posts?|media/i.test(name)) return true;
  // Content sniff: dated post-like objects, and not a plain lore JSON array.
  return /"(creation_timestamp|full_text|caption)"/.test(raw.slice(0, 20000));
}

export function parseSocialHistory(name: string, raw: string, source = 'import:social') {
  const platform = detectSocialPlatform(name, raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { platform, posts: [] as SocialPost[], entries: [] as ImportLoreEntry[] };
  }
  // Dedupe identical text+date (exports repeat posts across files/sections).
  const seen = new Set<string>();
  const posts = collectSocialPosts(parsed, platform).filter((p) => {
    const key = `${p.date.toISOString()}|${p.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { platform, posts, entries: socialPostsToStories(posts, source) };
}
