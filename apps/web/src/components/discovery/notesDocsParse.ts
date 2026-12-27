/**
 * Notes / Docs import — Apple Notes, Notion, Obsidian, and Google Docs
 * exports (Markdown / plain text / HTML) become dated life stories,
 * parsed entirely in the browser.
 *
 * - User drops the export .zip as-is (only .md/.txt/.html members are read;
 *   attachments, app config such as .obsidian/, and trash are skipped
 *   unread) or a single note/doc file.
 * - Each note becomes one dated story: title and date (frontmatter /
 *   filename / heading / HTML title) preserved, undated notes stay
 *   undated, nothing invented. Long notes split under the import cap.
 * - HTML is reduced to text in the browser — scripts/styles are dropped,
 *   never executed or filed. Secret-shaped lines are dropped with the
 *   same rules as ChatGPT import.
 * - A pure-Markdown zip with no Notion/Obsidian markers still routes to
 *   the Mem importer (same note-per-file shape, import:mem); this parser
 *   claims zips with HTML/text notes or Notion/Obsidian markers.
 * - Provenance import:notes (client source 'notes').
 *
 * HONESTY: built from the documented export shapes and synthetic fixtures.
 * It has NOT yet been tested against real Apple Notes / Notion / Obsidian
 * / Google Docs exports. Preview-before-import is the safety net; the UI
 * says so.
 */

import { MAX_IMPORT_ENTRY_CHARS, type ImportLoreEntry } from './importLoreParse';
import { looksLikeSecret } from './chatgptHistoryParse';

export const NOTES_IMPORT_SOURCE = 'notes';

export type NotesFile = { name: string; text: string };

export type NotesParseResult = {
  entries: ImportLoreEntry[];
  notes: number;
  dated: number;
  droppedSecretLines: number;
};

const NOTE_MEMBER = /\.(md|markdown|txt|html|htm)$/i;

/** A note/doc member inside an export zip (skips config, trash, forks). */
export function isNotesZipMember(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  if (base.startsWith('._') || name.includes('__MACOSX/')) return false;
  if (/(^|\/)\.obsidian\//.test(name) || /(^|\/)\.trash\//.test(name)) return false;
  return NOTE_MEMBER.test(base);
}

/**
 * Zip-level claim: HTML/text notes, an Obsidian vault (.obsidian/ config
 * present), or Notion's hashed filenames. A plain Markdown zip is left to
 * the Mem importer.
 */
export function looksLikeNotesZip(memberNames: string[]): boolean {
  if (memberNames.some((name) => /(^|\/)\.obsidian\//.test(name))) return true;
  if (memberNames.some((name) => /\.(html|htm|txt)$/i.test(name) && isNotesZipMember(name))) return true;
  // Notion exports suffix page titles with a 32-hex id.
  return memberNames.some((name) => /[0-9a-f]{32}\.(md|html)$/i.test(name));
}

export function isNotesFile(name: string): boolean {
  return /\.(html|htm|txt)$/i.test(name);
}

function validIsoDate(year: string, month: string, day: string): string | undefined {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function dateFromString(value: string): string | undefined {
  const match = value.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match ? validIsoDate(match[1], match[2], match[3]) : undefined;
}

function decodeEntities(value: string): string {
  // Single pass: &amp;lt; decodes to &lt; (literal), never double-unescaped.
  const named: Record<string, string> = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  };
  return value.replace(/&(#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = Number(body.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return named[body.toLowerCase()] ?? whole;
  });
}

/** HTML export -> { title, text }. Scripts/styles dropped, never filed. */
function htmlToText(html: string): { title?: string; text: string } {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const body = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script[^>]*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style[^>]*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return {
    title: title ? decodeEntities(title).replace(/\s+/g, ' ').trim() || undefined : undefined,
    text: decodeEntities(body)
      .split(/\n/)
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  };
}

type Frontmatter = { title?: string; date?: string; body: string };

function parseFrontmatter(text: string): Frontmatter {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { body: text };
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.+)$/);
    if (field) fields[field[1].toLowerCase()] = field[2].trim().replace(/^["']|["']$/g, '');
  }
  const rawDate =
    fields.date ?? fields.created ?? fields.created_at ?? fields.updated ?? fields.updated_at;
  return {
    title: fields.title || undefined,
    date: rawDate ? dateFromString(rawDate) : undefined,
    body: text.slice(match[0].length),
  };
}

function titleFromFilename(name: string): string | undefined {
  const base = (name.split('/').pop() ?? name).replace(NOTE_MEMBER, '');
  const cleaned = base
    .replace(/\s*[0-9a-f]{32}$/i, '') // Notion page-id suffix
    .replace(/^\d{4}[-_]\d{1,2}[-_]\d{1,2}[-_ ]*/, '')
    .trim();
  return cleaned && cleaned.toLowerCase() !== 'untitled' ? cleaned : undefined;
}

/** Split one note into cap-sized entries, title repeated per part. */
function splitNote(title: string | undefined, body: string): string[] {
  const full = title ? `${title}\n\n${body}` : body;
  if (full.length <= MAX_IMPORT_ENTRY_CHARS) return [full];
  const prefix = title ? `${title} (continued)\n\n` : '';
  const budget = MAX_IMPORT_ENTRY_CHARS - prefix.length;
  const pieces: string[] = [];
  for (const paragraph of body.split(/\n\s*\n/)) {
    let rest = paragraph.trim();
    while (rest.length > budget) {
      const cut = rest.lastIndexOf(' ', budget);
      const at = cut > budget / 2 ? cut : budget;
      pieces.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) pieces.push(rest);
  }
  const parts: string[] = [];
  let current = title ? `${title}\n\n` : '';
  for (const piece of pieces) {
    if (current.length + piece.length + 2 > MAX_IMPORT_ENTRY_CHARS && current.trim() !== title) {
      parts.push(current.trim());
      current = prefix;
    }
    current += `${piece}\n\n`;
  }
  if (current.trim() && current.trim() !== title) parts.push(current.trim());
  return parts.length > 0 ? parts : [full.slice(0, MAX_IMPORT_ENTRY_CHARS)];
}

export function parseNotesDocs(files: NotesFile[]): NotesParseResult {
  const entries: ImportLoreEntry[] = [];
  const seen = new Set<string>();
  let notes = 0;
  let dated = 0;
  let droppedSecretLines = 0;

  for (const file of files) {
    if (!isNotesZipMember(file.name)) continue;
    const raw = file.text.replace(/^\uFEFF/, '');
    let title: string | undefined;
    let date: string | undefined;
    let body: string;
    if (/\.(html|htm)$/i.test(file.name) || /^\s*<!doctype html|^\s*<html[\s>]/i.test(raw)) {
      const converted = htmlToText(raw);
      title = converted.title;
      body = converted.text;
    } else {
      const front = parseFrontmatter(raw);
      title = front.title;
      date = front.date;
      body = front.body.trim();
      const heading = body.match(/^\s*#\s+(.+?)\s*\r?\n/);
      if (heading) {
        title = title ?? heading[1].trim();
        body = body.slice(heading[0].length).trim();
      }
    }
    title = title ?? titleFromFilename(file.name);
    if (title && looksLikeSecret(title)) title = undefined;
    // Drop secret-shaped lines, keep the rest of the note.
    const keptLines: string[] = [];
    for (const line of body.split(/\n/)) {
      if (line.trim() && looksLikeSecret(line)) {
        droppedSecretLines += 1;
        continue;
      }
      keptLines.push(line);
    }
    body = keptLines.join('\n').trim();
    if (!body && !title) continue;
    const occurredAt = date ?? dateFromString(file.name) ?? (title ? dateFromString(title) : undefined);
    const dedupeKey = `${(title ?? '').toLowerCase()}|${occurredAt ?? ''}|${body.slice(0, 200).toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    notes += 1;
    if (occurredAt) dated += 1;
    for (const text of splitNote(title, body || title || '')) {
      entries.push({ text, occurredAt, source: NOTES_IMPORT_SOURCE });
    }
  }

  return { entries, notes, dated, droppedSecretLines };
}
