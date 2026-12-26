/**
 * Email history import — turn an ancient inbox into dated life stories.
 *
 * Fast/easy/user-friendly by design:
 * - User drops a .mbox or .eml file (Yahoo/Gmail via Thunderbird, Apple Mail,
 *   or Google Takeout) — or the whole multi-GB Takeout .zip as-is: the
 *   mailbox member is streamed and scanned byte-by-byte for headers only,
 *   so no unzipping, splitting, or recompressing is ever needed and bodies
 *   / attachments are never even decoded. No password, no IMAP, no server
 *   upload of raw mail.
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

/** One header block -> EmailHeader, or null when empty/secret. */
export function headerFromBlock(block: string): EmailHeader | null {
  const map = unfoldHeaders(block.replace(/^\s+/, ''));
  const subject = decodeEncodedWords(map.get('subject') ?? '');
  const from = decodeEncodedWords(map.get('from') ?? '');
  if (!subject && !from) return null;
  const category = classifyEmail(subject, from);
  if (category === 'secret') return null;
  const parsedDate = map.get('date') ? new Date(map.get('date') as string) : null;
  return {
    from: senderName(from),
    subject: subject.replace(/\s+/g, ' ').trim(),
    date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
    category,
  };
}

/** Parse headers from mbox or single .eml text. Bodies are ignored. */
export function parseEmailHeaders(raw: string): EmailHeader[] {
  const chunks = raw.split(/^From \S+ .*$/m).filter((c) => c.trim());
  const messages = chunks.length > 1 || /^From /m.test(raw) ? chunks : [raw];
  const headers: EmailHeader[] = [];
  for (const message of messages) {
    const header = headerFromBlock(message.split(/\r?\n\r?\n/, 1)[0]);
    if (header) headers.push(header);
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

type Cluster = {
  count: number;
  senders: string[];
  examples: string[];
  earliest: Date;
};

/**
 * Bounded-memory clusterer: a 100k-message inbox aggregates into the same
 * year+category stories without retaining every header — only counts, the
 * first few senders/examples, and the earliest date per cluster survive.
 */
export type EmailStoryAggregator = {
  add(header: EmailHeader): void;
  /** Headers kept (secrets already dropped upstream). */
  readonly kept: number;
  entries(): ImportLoreEntry[];
};

export function createEmailStoryAggregator(source = 'import:email'): EmailStoryAggregator {
  const clusters = new Map<string, Cluster>();
  let kept = 0;
  return {
    get kept() {
      return kept;
    },
    add(header) {
      kept += 1;
      if (!header.date || header.category === 'other') return;
      const key = `${header.date.getFullYear()}:${header.category}`;
      const cluster = clusters.get(key) ?? {
        count: 0,
        senders: [],
        examples: [],
        earliest: header.date,
      };
      cluster.count += 1;
      if (cluster.senders.length < 8 && !cluster.senders.includes(header.from)) {
        cluster.senders.push(header.from);
      }
      if (cluster.examples.length < 3) cluster.examples.push(`"${header.subject}"`);
      if (header.date < cluster.earliest) cluster.earliest = header.date;
      clusters.set(key, cluster);
    },
    entries() {
      return [...clusters.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, cluster]) => {
          const [year, category] = key.split(':') as [string, EmailCategory];
          return {
            text: `In ${year}, my email history shows ${CATEGORY_LABEL[category]} involving ${cluster.senders.join(', ')} (${cluster.count} ${cluster.count === 1 ? 'message' : 'messages'}, e.g. ${cluster.examples.join(', ')}).`,
            occurredAt: cluster.earliest.toISOString().slice(0, 10),
            source,
          };
        });
    },
  };
}

/**
 * Cluster headers into one dated story per year + category, capped so a
 * 65k-message inbox becomes tens of stories, not thousands of memories.
 */
export function emailHeadersToStories(headers: EmailHeader[], source = 'import:email'): ImportLoreEntry[] {
  const aggregator = createEmailStoryAggregator(source);
  for (const header of headers) aggregator.add(header);
  return aggregator.entries();
}

export type MboxStreamProgress = {
  /** Decompressed bytes scanned so far. */
  bytesScanned: number;
  /** Messages whose headers have been read so far. */
  messages: number;
};

export type MboxStreamResult = {
  /** Messages scanned (including dropped secrets). */
  messages: number;
  /** Headers kept after secret-dropping. */
  headers: number;
  entries: ImportLoreEntry[];
};

const FROM_LINE = /^From (\S+) /;
const MAX_HEADER_BYTES = 256 * 1024;

/** mbox separator token: an address, Thunderbird's "-", or a numeric id. */
function isFromSeparatorLine(line: string): boolean {
  const match = FROM_LINE.exec(line);
  if (!match) return false;
  const token = match[1];
  if (token === '-' || token.includes('@') || /^\d+$/.test(token)) return true;
  // Classic mboxo separator ("From MAILER-DAEMON Mon Jun 16 ... 2009"):
  // a bare token only counts when the rest of the line looks like a date,
  // so body lines like "From the team, welcome back" never split a message.
  return /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(line) && /\b(19|20)\d\d\b/.test(line);
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/**
 * Streaming headers-only mbox scan — the multi-GB path.
 *
 * Works on raw bytes: message bodies and attachments are searched only for
 * the next "\nFrom " separator and are never decoded, retained, or sent.
 * Only each header block (capped) is decoded and classified, then folded
 * into the bounded aggregator. Peak memory is a couple of chunks plus one
 * header block, whether the mailbox is 10 MB or 10 GB — which is why users
 * never need to unzip, split, or recompress a Takeout archive first.
 */
export async function parseMboxStream(
  stream: ReadableStream<Uint8Array>,
  options: {
    source?: string;
    aggregator?: EmailStoryAggregator;
    onProgress?: (progress: MboxStreamProgress) => void;
  } = {},
): Promise<MboxStreamResult> {
  const aggregator = options.aggregator ?? createEmailStoryAggregator(options.source ?? 'import:email');
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  let buffer: Uint8Array = new Uint8Array(0);
  let state: 'start' | 'headers' | 'body' = 'start';
  let messages = 0;
  let bytesScanned = 0;

  const takeHeaderBlock = (start: number, end: number) => {
    const header = headerFromBlock(decoder.decode(buffer.subarray(start, end)));
    messages += 1;
    if (header) aggregator.add(header);
  };

  /** Consume as much of `buffer` as possible; returns bytes consumed. */
  const drain = (final: boolean): number => {
    let at = 0;
    for (;;) {
      const view = buffer.subarray(at);
      if (state === 'start') {
        const nl = view.indexOf(0x0a);
        if (nl === -1) {
          if (!final && view.length < 4096) break;
          state = 'headers';
          continue;
        }
        const firstLine = decoder.decode(view.subarray(0, nl));
        state = 'headers';
        if (isFromSeparatorLine(firstLine)) at += nl + 1;
        continue;
      }
      if (state === 'headers') {
        // Header block ends at a blank line (\n\n or \n\r\n).
        let end = -1;
        let skip = 0;
        for (let i = 0; i + 1 < view.length; i += 1) {
          if (view[i] !== 0x0a) continue;
          if (view[i + 1] === 0x0a) { end = i; skip = 2; break; }
          if (view[i + 1] === 0x0d && view[i + 2] === 0x0a) { end = i; skip = 3; break; }
        }
        if (end === -1) {
          if (view.length > MAX_HEADER_BYTES) {
            // Not really headers — treat the rest as a body to skip.
            state = 'body';
            continue;
          }
          if (final && view.length > 0) {
            takeHeaderBlock(at, at + view.length);
            at = buffer.length;
          }
          break;
        }
        takeHeaderBlock(at, at + end);
        at += end + skip;
        state = 'body';
        continue;
      }
      // body: search raw bytes for the next separator, decode nothing else.
      let found = -1;
      let searchFrom = 0;
      for (;;) {
        const idx = view.indexOf(0x0a, searchFrom);
        if (idx === -1) break;
        // Need "\nFrom " plus a token and its trailing space to decide.
        if (idx + 6 > view.length) {
          if (!final) { found = -2; }
          break;
        }
        if (
          view[idx + 1] === 0x46 && view[idx + 2] === 0x72 && view[idx + 3] === 0x6f &&
          view[idx + 4] === 0x6d && view[idx + 5] === 0x20
        ) {
          const lineEnd = view.indexOf(0x0a, idx + 1);
          if (lineEnd === -1) {
            if (!final && view.length - idx < 4096) { found = -2; break; }
            searchFrom = idx + 1;
            continue;
          }
          const line = decoder.decode(view.subarray(idx + 1, lineEnd));
          if (isFromSeparatorLine(line)) { found = idx; break; }
        }
        searchFrom = idx + 1;
      }
      if (found >= 0) {
        const lineEnd = view.indexOf(0x0a, found + 1);
        at += lineEnd + 1;
        state = 'headers';
        continue;
      }
      if (found === -2) {
        // Possible separator straddling the chunk boundary: keep the tail.
        const keepFrom = Math.max(0, view.length - 4096);
        at += keepFrom;
      } else if (!final) {
        // No separator in sight: discard all but a possible partial "\nFrom ".
        at += Math.max(0, view.length - 6);
      } else {
        at = buffer.length;
      }
      break;
    }
    return at;
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.length === 0) continue;
    bytesScanned += value.length;
    buffer = concatBytes(buffer, value);
    const consumed = drain(false);
    buffer = buffer.subarray(consumed);
    options.onProgress?.({ bytesScanned, messages });
  }
  drain(true);
  options.onProgress?.({ bytesScanned, messages });
  return { messages, headers: aggregator.kept, entries: aggregator.entries() };
}

export function parseEmailHistory(raw: string, source = 'import:email') {
  const headers = parseEmailHeaders(raw);
  const entries = emailHeadersToStories(headers, source);
  return { headers, entries };
}
