/**
 * Mem (and other Markdown-notes) export parsing.
 *
 * Mem shuts down January 15, 2027; its export is Markdown notes — typically
 * a zip of one .md file per note, sometimes with YAML frontmatter. Before
 * this, a zip of .md notes fell through to the ChatGPT extractor and found
 * nothing. This parser turns each note into one dated lore entry (title
 * kept, date from frontmatter / filename / heading when present), parsed
 * entirely in the browser like every other importer. Long notes split by
 * paragraph so no entry exceeds the import cap. Nothing is invented: a
 * note with no discoverable date imports undated.
 */

import { MAX_IMPORT_ENTRY_CHARS, type ImportLoreEntry } from './importLoreParse';

// Client source is bare 'mem': the server adds the `import:` prefix itself
// (provenance import:mem), same convention as spotify-playlist.
export const MEM_IMPORT_SOURCE = 'mem';

export type MemMarkdownFile = { name: string; text: string };

/** A Markdown note inside an export zip (skips macOS resource forks). */
export function isMemMarkdownMember(name: string): boolean {
  const base = name.split('/').pop() ?? name;
  if (base.startsWith('._') || name.includes('__MACOSX/')) return false;
  return /\.(md|markdown)$/i.test(base);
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

function titleFromBody(body: string): { title?: string; rest: string } {
  const match = body.match(/^\s*#\s+(.+?)\s*\r?\n/);
  if (!match) return { rest: body.trim() };
  return { title: match[1].trim(), rest: body.slice(match[0].length).trim() };
}

function titleFromFilename(name: string): string | undefined {
  const base = (name.split('/').pop() ?? name).replace(/\.(md|markdown)$/i, '');
  const cleaned = base.replace(/^\d{4}[-_]\d{1,2}[-_]\d{1,2}[-_ ]*/, '').trim();
  return cleaned && cleaned.toLowerCase() !== 'untitled' ? cleaned : undefined;
}

/** Split one note's text into cap-sized entries, title repeated per part. */
function splitNote(title: string | undefined, body: string): string[] {
  const full = title ? `${title}\n\n${body}` : body;
  if (full.length <= MAX_IMPORT_ENTRY_CHARS) return [full];
  const prefix = title ? `${title} (continued)\n\n` : '';
  const budget = MAX_IMPORT_ENTRY_CHARS - prefix.length;
  // Hard-split oversized single paragraphs first (a 21k paragraph must not
  // become one rejected entry), preferring a whitespace boundary.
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

export function parseMemMarkdownNotes(files: MemMarkdownFile[]): {
  entries: ImportLoreEntry[];
  notes: number;
  dated: number;
} {
  const entries: ImportLoreEntry[] = [];
  let notes = 0;
  let dated = 0;
  for (const file of files) {
    if (!isMemMarkdownMember(file.name)) continue;
    const front = parseFrontmatter(file.text.replace(/^\uFEFF/, ''));
    const { title: headingTitle, rest } = titleFromBody(front.body);
    const body = rest.trim();
    if (!body && !headingTitle && !front.title) continue;
    notes += 1;
    const title = front.title ?? headingTitle ?? titleFromFilename(file.name);
    const occurredAt =
      front.date ?? dateFromString(file.name) ?? (headingTitle ? dateFromString(headingTitle) : undefined);
    if (occurredAt) dated += 1;
    for (const text of splitNote(title, body || title || '')) {
      entries.push({ text, occurredAt, source: MEM_IMPORT_SOURCE });
    }
  }
  return { entries, notes, dated };
}
