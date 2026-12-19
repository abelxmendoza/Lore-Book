/**
 * Parsing for the "Import your lore" surface.
 *
 * Accepts either:
 * - plain text / markdown: one memory or life event per paragraph
 *   (blank-line separated), or
 * - a JSON array: strings, or objects with text (and optional
 *   occurredAt / occurred_at / date, source).
 */

export type ImportLoreEntry = {
  text: string;
  occurredAt?: string;
  source?: string;
};

export const MAX_IMPORT_ENTRIES = 200;
export const MAX_IMPORT_ENTRY_CHARS = 20_000;

export type ParseImportResult =
  | { ok: true; entries: ImportLoreEntry[]; format: 'paragraphs' | 'json' }
  | { ok: false; error: string };

function entryFromJsonItem(item: unknown): ImportLoreEntry | null {
  if (typeof item === 'string') {
    const text = item.trim();
    return text ? { text } : null;
  }
  if (item && typeof item === 'object') {
    const obj = item as Record<string, unknown>;
    const rawText = obj.text ?? obj.content ?? obj.memory ?? obj.story;
    if (typeof rawText !== 'string' || !rawText.trim()) return null;
    const occurred = obj.occurredAt ?? obj.occurred_at ?? obj.date;
    return {
      text: rawText.trim(),
      occurredAt: typeof occurred === 'string' ? occurred : undefined,
      source: typeof obj.source === 'string' ? obj.source : undefined,
    };
  }
  return null;
}

export function parseImportLoreInput(raw: string): ParseImportResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Paste some lore first — nothing to import yet.' };

  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        error: 'That looks like JSON but did not parse. Fix the JSON, or paste plain paragraphs instead.',
      };
    }
    if (!Array.isArray(parsed)) {
      return { ok: false, error: 'JSON imports must be an array of entries.' };
    }
    const entries = parsed
      .map(entryFromJsonItem)
      .filter((e): e is ImportLoreEntry => e !== null);
    if (entries.length === 0) {
      return {
        ok: false,
        error: 'No readable entries in that JSON — use strings or objects with a "text" field.',
      };
    }
    return { ok: true, entries, format: 'json' };
  }

  const entries = trimmed
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((text) => ({ text }));
  if (entries.length === 0) {
    return { ok: false, error: 'Paste some lore first — nothing to import yet.' };
  }
  return { ok: true, entries, format: 'paragraphs' };
}

/** Split entries into request-sized batches (server cap per request). */
export function chunkImportEntries(
  entries: ImportLoreEntry[],
  size: number = MAX_IMPORT_ENTRIES,
): ImportLoreEntry[][] {
  const chunks: ImportLoreEntry[][] = [];
  for (let i = 0; i < entries.length; i += size) {
    chunks.push(entries.slice(i, i + size));
  }
  return chunks;
}
