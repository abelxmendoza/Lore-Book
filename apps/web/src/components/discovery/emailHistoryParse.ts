/**
 * Email history import — turn an ancient inbox into dated life stories.
 *
 * Fast/easy/user-friendly by design:
 * - User drops a .mbox or .eml file (Yahoo/Gmail via Thunderbird, Apple Mail,
 *   or Google Takeout). No password, no IMAP, no server upload of raw mail.
 * - Parsing happens in the browser, headers only (From/Date/Subject).
 *   Bodies are never read, stored, or sent.
 * - Messages are classified (welcome, school, job, receipt, travel,
 *   subscription, security) and clustered by year + category into a small
 *   set of story entries the user previews before importing through the
 *   existing /api/import/lore pipeline (provenance: import:email).
 * - Secrets are dropped: verification codes, password resets, and
 *   security-alert subjects never become stories.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type EmailCategory =
  | 'welcome'
  | 'school'
  | 'job'
  | 'receipt'
  | 'travel'
  | 'subscription'
  | 'other';

export type EmailHeader = {
  from: string;
  subject: string;
  date: Date | null;
  category: EmailCategory;
};

const SECRET_SUBJECT =
  /\b(verification code|security code|one[- ]time|password reset|reset your password|sign[- ]in attempt|security alert|confirm your (email|account)|verify your)\b/i;
// "Your code is 731204" carries a live code without saying "verification".
const SECRET_CODE_SUBJECT = /\b(code|otp|pin)\b[^0-9]{0,24}\d{4,8}\b/i;

const CATEGORY_RULES: Array<[EmailCategory, RegExp]> = [
  ['school', /\b(university|college|school|orientation|registration|tuition|semester|course|student)\b/i],
  ['job', /\b(application|interview|offer letter|welcome aboard|new hire|payroll|position)\b/i],
  ['travel', /\b(itinerary|flight|hotel|booking confirmation|reservation|trip)\b/i],
  ['subscription', /\b(subscription|renew(s|al)?|membership|premium|trial (ends|expired))\b/i],
  ['welcome', /\b(welcome|thanks for (joining|signing up)|account created|getting started)\b/i],
  ['receipt', /\b(receipt|order confirmation|invoice|payment|purchase|shipped|delivered)\b/i],
];

export function classifyEmail(subject: string, from: string): EmailCategory | 'secret' {
  const haystack = `${subject} ${from}`;
  if (SECRET_SUBJECT.test(haystack) || SECRET_CODE_SUBJECT.test(haystack)) return 'secret';
  for (const [category, rule] of CATEGORY_RULES) {
    if (rule.test(haystack)) return category;
  }
  return 'other';
}

/** Decode RFC 2047 encoded-words (=?UTF-8?Q?…?= / ?B?…?=) in headers. */
export function decodeEncodedWords(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (whole, charset: string, encoding: string, data: string) => {
      try {
        const bytes =
          encoding.toLowerCase() === 'b'
            ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
            : Uint8Array.from(
                data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex: string) =>
                  String.fromCharCode(parseInt(hex, 16)),
                ),
                (c) => c.charCodeAt(0),
              );
        return new TextDecoder(charset).decode(bytes);
      } catch {
        return whole;
      }
    },
  );
}

function unfoldHeaders(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  let current: string | null = null;
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && current) {
      headers.set(current, `${headers.get(current)} ${line.trim()}`);
      continue;
    }
    const match = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (!match) break;
    current = match[1].toLowerCase();
    if (!headers.has(current)) headers.set(current, match[2].trim());
  }
  return headers;
}

function senderName(from: string): string {
  const named = /^"?([^"<]+?)"?\s*</.exec(from);
  if (named) return named[1].trim();
  const domain = /@([\w.-]+)/.exec(from);
  return domain ? domain[1].replace(/\.(com|net|org|io|edu)$/i, '') : from.trim();
}

/** Parse headers from mbox or single .eml text. Bodies are ignored. */
export function parseEmailHeaders(raw: string): EmailHeader[] {
  const chunks = raw.split(/^From \S+ .*$/m).filter((c) => c.trim());
  const messages = chunks.length > 1 || /^From /m.test(raw) ? chunks : [raw];
  const headers: EmailHeader[] = [];
  for (const message of messages) {
    const headerBlock = message.replace(/^\s+/, '').split(/\r?\n\r?\n/, 1)[0];
    const map = unfoldHeaders(headerBlock);
    const subject = decodeEncodedWords(map.get('subject') ?? '');
    const from = decodeEncodedWords(map.get('from') ?? '');
    if (!subject && !from) continue;
    const category = classifyEmail(subject, from);
    if (category === 'secret') continue;
    const parsedDate = map.get('date') ? new Date(map.get('date') as string) : null;
    headers.push({
      from: senderName(from),
      subject: subject.replace(/\s+/g, ' ').trim(),
      date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
      category,
    });
  }
  return headers;
}

export function isEmailFile(name: string, raw: string): boolean {
  if (/\.(mbox|eml)$/i.test(name)) return true;
  return /^From \S+ /m.test(raw) && /^Subject:/im.test(raw);
}

const CATEGORY_LABEL: Record<EmailCategory, string> = {
  welcome: 'accounts I joined',
  school: 'school',
  job: 'work',
  receipt: 'purchases',
  travel: 'travel',
  subscription: 'subscriptions',
  other: 'life',
};

/**
 * Cluster headers into one dated story per year + category, capped so a
 * 65k-message inbox becomes tens of stories, not thousands of memories.
 */
export function emailHeadersToStories(headers: EmailHeader[], source = 'import:email'): ImportLoreEntry[] {
  const clusters = new Map<string, EmailHeader[]>();
  for (const header of headers) {
    if (!header.date || header.category === 'other') continue;
    const key = `${header.date.getFullYear()}:${header.category}`;
    clusters.set(key, [...(clusters.get(key) ?? []), header]);
  }
  return [...clusters.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => {
      const [year, category] = key.split(':') as [string, EmailCategory];
      const senders = [...new Set(items.map((i) => i.from))].slice(0, 8);
      const examples = items.slice(0, 3).map((i) => `"${i.subject}"`).join(', ');
      const earliest = items.reduce((a, b) => ((a.date as Date) < (b.date as Date) ? a : b));
      return {
        text: `In ${year}, my email history shows ${CATEGORY_LABEL[category]} involving ${senders.join(', ')} (${items.length} ${items.length === 1 ? 'message' : 'messages'}, e.g. ${examples}).`,
        occurredAt: (earliest.date as Date).toISOString().slice(0, 10),
        source,
      };
    });
}

export function parseEmailHistory(raw: string, source = 'import:email') {
  const headers = parseEmailHeaders(raw);
  const entries = emailHeadersToStories(headers, source);
  return { headers, entries };
}
