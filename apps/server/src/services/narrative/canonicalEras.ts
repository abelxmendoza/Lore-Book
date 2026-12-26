/**
 * Canonical ordered era list — the one answer to "what chapters of my
 * life do you know?"
 *
 * Era/chapter rows accumulate from imports and rebuilds: duplicates,
 * newest-first display order, corrected titles in metadata, and chapter
 * names that reference playlists the user does not own (e.g. a followed
 * playlist mistaken for their own). Connected AIs stitching that together
 * from search results get a fragmented, sometimes wrong narrative.
 *
 * This builder produces a single chronological list: deduped eras,
 * corrected titles, chapters attached and ordered, only user-created
 * playlists, and excluded/not-owned names stripped from titles and
 * summaries. Pure function — no DB access — so it is unit-testable and
 * shared by the story API and the MCP `get_eras` tool.
 */

import { readCuration, type SpotifyPlaylistLink } from './eraStoryCuration';

export type CanonicalEraInput = {
  id: string;
  title: string;
  summary?: string | null;
  time_start: string | null;
  time_end: string | null;
  is_current?: boolean;
  significance_score?: number;
  confidence?: number;
  chapter_ids?: string[];
  themes?: string[];
  metadata?: Record<string, unknown> | null;
};

export type CanonicalChapterInput = {
  id: string;
  title: string;
  summary?: string | null;
  time_start: string | null;
  time_end: string | null;
  era_id?: string | null;
  confidence?: number;
  metadata?: Record<string, unknown> | null;
};

export type CanonicalChapter = {
  id: string;
  title: string;
  summary: string;
  time_start: string | null;
  time_end: string | null;
  playlists: SpotifyPlaylistLink[];
};

export type CanonicalEra = {
  /** 1-based position in chronological order. */
  position: number;
  id: string;
  title: string;
  summary: string;
  time_start: string | null;
  time_end: string | null;
  is_current: boolean;
  themes: string[];
  playlists: SpotifyPlaylistLink[];
  chapters: CanonicalChapter[];
  /** Row ids merged into this era as duplicates. */
  merged_duplicate_ids: string[];
};

export type CanonicalEraList = {
  eras: CanonicalEra[];
  era_count: number;
  /** Chapters not attached to any era, chronological. */
  unassigned_chapters: CanonicalChapter[];
  ordering: 'chronological';
};

/**
 * Playlist names confirmed NOT user-created that leaked into chapter
 * titles before own-only enforcement. Stripped from canonical output
 * unless the user has attached a playlist with that exact title and
 * attested they created it. Per-user exclusions live in
 * metadata.curation.excludedTitles.
 */
export const KNOWN_NOT_OWNED_PLAYLIST_TITLES = ['Red Beryl'];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Remove excluded names from a title/summary, tidying separators left behind. */
export function stripExcludedNames(text: string, excluded: string[]): string {
  let out = text ?? '';
  for (const name of excluded) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    out = out.replace(new RegExp(escapeRegExp(trimmed), 'gi'), '');
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–—:·|/]+|[\s\-–—:·|/]+$/g, '')
    .replace(/([\-\u2013\u2014:·|/])\s*([\-\u2013\u2014:·|/])/g, '$1')
    .trim();
}

function excludedFor(
  metadata: Record<string, unknown> | null | undefined,
  ownPlaylistTitles: string[],
): string[] {
  const own = new Set(ownPlaylistTitles.map((t) => t.trim().toLowerCase()));
  const fromCuration = readCuration(metadata ?? null).excludedTitles;
  return [...KNOWN_NOT_OWNED_PLAYLIST_TITLES, ...fromCuration].filter(
    (name) => !own.has(name.trim().toLowerCase()),
  );
}

function cleanTitle(
  rawTitle: string,
  metadata: Record<string, unknown> | null | undefined,
  playlists: SpotifyPlaylistLink[],
  timeStart: string | null,
  fallbackKind: 'era' | 'chapter',
): string {
  const curation = readCuration(metadata ?? null);
  const preferred = curation.correctedTitle ?? rawTitle ?? '';
  const cleaned = stripExcludedNames(
    preferred,
    excludedFor(metadata, playlists.map((p) => p.title)),
  );
  if (cleaned) return cleaned;
  const year = timeStart?.slice(0, 4);
  return year ? `${year} ${fallbackKind}` : `Untitled ${fallbackKind}`;
}

function cleanSummary(
  rawSummary: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
  playlists: SpotifyPlaylistLink[],
): string {
  const curation = readCuration(metadata ?? null);
  return stripExcludedNames(
    curation.correctedSummary ?? rawSummary ?? '',
    excludedFor(metadata, playlists.map((p) => p.title)),
  );
}

function chronoKey(row: { time_start: string | null; time_end: string | null }): string {
  // Undated rows sort last; current/open-ended eras keep their start.
  return row.time_start ?? row.time_end ?? '9999-12-31';
}

function byChrono<T extends { time_start: string | null; time_end: string | null; title: string }>(
  a: T,
  b: T,
): number {
  const ka = chronoKey(a);
  const kb = chronoKey(b);
  if (ka !== kb) return ka.localeCompare(kb);
  return a.title.localeCompare(b.title);
}

function dedupeKey(era: CanonicalEraInput, title: string): string {
  const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const month = era.time_start?.slice(0, 7) ?? 'undated';
  return `${month}|${normTitle}`;
}

function mergePlaylists(
  lists: SpotifyPlaylistLink[][],
): SpotifyPlaylistLink[] {
  const seen = new Set<string>();
  const out: SpotifyPlaylistLink[] = [];
  for (const list of lists) {
    for (const p of list) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ ...p, sortOrder: out.length });
    }
  }
  return out;
}

export function buildCanonicalEraList(
  eras: CanonicalEraInput[],
  chapters: CanonicalChapterInput[] = [],
): CanonicalEraList {
  // Chapters first: clean + order once, attach by era_id / chapter_ids.
  const cleanedChapters = new Map<string, CanonicalChapter & { era_id?: string | null }>();
  for (const ch of chapters) {
    const playlists = readCuration(ch.metadata ?? null).playlists;
    cleanedChapters.set(ch.id, {
      id: ch.id,
      title: cleanTitle(ch.title, ch.metadata, playlists, ch.time_start, 'chapter'),
      summary: cleanSummary(ch.summary, ch.metadata, playlists),
      time_start: ch.time_start,
      time_end: ch.time_end,
      playlists,
      era_id: ch.era_id ?? null,
    });
  }

  // Dedupe eras: same start month + same cleaned title = same era.
  // Keep the strongest row (confidence, then significance); merge the
  // rest's chapter ids and playlists into it.
  type Working = {
    row: CanonicalEraInput;
    title: string;
    chapterIds: Set<string>;
    playlists: SpotifyPlaylistLink[];
    mergedIds: string[];
  };
  const byKey = new Map<string, Working>();
  for (const era of eras) {
    const playlists = readCuration(era.metadata ?? null).playlists;
    const title = cleanTitle(era.title, era.metadata, playlists, era.time_start, 'era');
    const key = dedupeKey(era, title);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        row: era,
        title,
        chapterIds: new Set(era.chapter_ids ?? []),
        playlists,
        mergedIds: [],
      });
      continue;
    }
    const strength = (r: CanonicalEraInput) =>
      (r.confidence ?? 0) * 1000 + (r.significance_score ?? 0);
    const winner = strength(era) > strength(existing.row) ? era : existing.row;
    const loser = winner === era ? existing.row : era;
    existing.mergedIds.push(loser.id);
    for (const id of era.chapter_ids ?? []) existing.chapterIds.add(id);
    existing.playlists = mergePlaylists([existing.playlists, playlists]);
    existing.row = winner;
    existing.title = cleanTitle(
      winner.title,
      winner.metadata,
      existing.playlists,
      winner.time_start,
      'era',
    );
  }

  const attachedChapterIds = new Set<string>();
  const canonical: CanonicalEra[] = [...byKey.values()]
    .sort((a, b) => byChrono({ ...a.row, title: a.title }, { ...b.row, title: b.title }))
    .map((working, index) => {
      const eraChapters = [...cleanedChapters.values()]
        .filter(
          (ch) =>
            ch.era_id === working.row.id ||
            working.mergedIds.includes(ch.era_id ?? '') ||
            working.chapterIds.has(ch.id),
        )
        .sort(byChrono)
        .map(({ era_id: _eraId, ...ch }) => ch);
      for (const ch of eraChapters) attachedChapterIds.add(ch.id);
      return {
        position: index + 1,
        id: working.row.id,
        title: working.title,
        summary: cleanSummary(working.row.summary, working.row.metadata, working.playlists),
        time_start: working.row.time_start,
        time_end: working.row.time_end,
        is_current: working.row.is_current === true,
        themes: working.row.themes ?? [],
        playlists: working.playlists,
        chapters: eraChapters,
        merged_duplicate_ids: working.mergedIds,
      };
    });

  const unassigned = [...cleanedChapters.values()]
    .filter((ch) => !attachedChapterIds.has(ch.id))
    .sort(byChrono)
    .map(({ era_id: _eraId, ...ch }) => ch);

  return {
    eras: canonical,
    era_count: canonical.length,
    unassigned_chapters: unassigned,
    ordering: 'chronological',
  };
}
