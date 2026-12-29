/**
 * Content-hash dedupe for journal ingest (2026-12-28 AnySignal audit).
 *
 * Root cause this fixes: `memoryService.saveEntry` — the write path behind
 * chat filing, manual entries, and the direct importers — had no
 * idempotency. Every chat session that re-stated a fact ("started a new
 * job at AnySignal…") created a new journal row plus a new
 * character_memories link, so one fact counted ~6 times in entity
 * references (39 AnySignal references, 14 of them duplicate rows).
 * The semantic-conversion path already deduped by content key
 * (`journalContentKey`); the direct path did not.
 *
 * Identity of a journaled fact here = sha256(normalized content) +
 * occurred-date bucket. Normalization is case/punctuation/whitespace/
 * accent-insensitive, so re-filings that differ only in formatting hash
 * identically. The bucket is precision-aware: a month-precision row
 * ("in December 2026") and a day-precision row inside that month are the
 * same bucket family; an undated row only dedupes against undated rows
 * (merging dated into undated would silently assert an occurrence date —
 * truth stays confirm-only, never inferred by dedupe).
 *
 * Merging NEVER deletes and never rewrites the keeper's content or date:
 * the keeper absorbs the provenance union (source message / unit /
 * utterance / session ids, sources, tags), losers are soft-archived via
 * metadata {archived, merged_into, archived_reason, archived_at} — the
 * same convention timelineDedupeRepairService uses, excluded by readers
 * via isSoftArchived — and character_memories links are repointed to the
 * keeper (or soft-archived when the keeper already has that link).
 *
 * This module is a pure leaf (no DB, no service imports) so both
 * memoryService and semanticConversion can use it without a cycle, and
 * the backfill planner is unit-testable without Supabase.
 */

import { createHash } from 'node:crypto';

/** Normalized text for duplicate detection: case/punctuation/space/accent-insensitive. */
export function normalizeJournalContent(content: string): string {
  return (content ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Trivially short entries ("yes", "went to the gym") repeat legitimately;
 * only sentence-sized normalized content is eligible for dedupe.
 */
export const MIN_DEDUPE_NORMALIZED_LENGTH = 20;

export function isDedupeEligible(content: string | null | undefined): boolean {
  return normalizeJournalContent(content ?? '').length >= MIN_DEDUPE_NORMALIZED_LENGTH;
}

/** sha256 of the normalized content. Stable across formatting-only edits. */
export function journalContentHash(content: string): string {
  return createHash('sha256').update(normalizeJournalContent(content)).digest('hex');
}

export const UNDATED_BUCKET = 'undated';

/**
 * Occurred-date bucket at the row's own precision:
 * year → YYYY, month → YYYY-MM, day/date/exact/approximate → YYYY-MM-DD,
 * missing/invalid occurrence → 'undated'.
 */
export function occurredBucket(
  occurredAt: string | null | undefined,
  precision?: string | null,
): string {
  const day = (occurredAt ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return UNDATED_BUCKET;
  if (precision === 'year') return day.slice(0, 4);
  if (precision === 'month') return day.slice(0, 7);
  return day;
}

/**
 * Two buckets name the same occurrence period when they are equal, or one
 * is a coarser period (YYYY / YYYY-MM) containing the other. 'undated'
 * only matches 'undated' — dedupe must never manufacture a date.
 */
export function bucketsCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === UNDATED_BUCKET || b === UNDATED_BUCKET) return false;
  const [coarse, fine] = a.length < b.length ? [a, b] : [b, a];
  return fine.startsWith(`${coarse}-`);
}

export type ContentDedupeKey = {
  hash: string;
  bucket: string;
};

export function contentDedupeKey(
  content: string,
  occurredAt: string | null | undefined,
  precision?: string | null,
): ContentDedupeKey {
  return { hash: journalContentHash(content), bucket: occurredBucket(occurredAt, precision) };
}

// ── provenance merge ────────────────────────────────────────────────────────

type Meta = Record<string, unknown>;

function metaOf(row: { metadata?: unknown }): Meta {
  return row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
    ? (row.metadata as Meta)
    : {};
}

function strArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && !!v)
    : [];
}

function unionStrings(...lists: Array<readonly string[]>): string[] {
  return [...new Set(lists.flatMap((l) => [...l]))];
}

/** Singular provenance id keys and the plural union key each folds into. */
const PROVENANCE_KEYS: Array<[singular: string, plural: string]> = [
  ['source_message_id', 'source_message_ids'],
  ['extracted_unit_id', 'extracted_unit_ids'],
  ['utterance_id', 'utterance_ids'],
  ['session_id', 'session_ids'],
];

function provenanceIds(meta: Meta, singular: string, plural: string): string[] {
  const one = typeof meta[singular] === 'string' && meta[singular] ? [meta[singular] as string] : [];
  return unionStrings(one, strArray(meta[plural]));
}

/**
 * Keeper metadata after absorbing one duplicate filing: provenance union,
 * source union, dedupe hit bookkeeping. Keeper's own content/date/truth
 * fields are untouched — this only records that the same fact was filed
 * again, and where from.
 */
export function mergeProvenanceMetadata(
  keeperMeta: Meta,
  incomingMeta: Meta,
  incoming: { source?: string | null; entryId?: string | null; now?: Date } = {},
): Meta {
  const merged: Meta = { ...keeperMeta };
  for (const [singular, plural] of PROVENANCE_KEYS) {
    const ids = unionStrings(
      provenanceIds(keeperMeta, singular, plural),
      provenanceIds(incomingMeta, singular, plural),
    );
    if (ids.length) merged[plural] = ids;
  }
  const sources = unionStrings(
    strArray(keeperMeta.dedupe_sources),
    incoming.source ? [incoming.source] : [],
    strArray(incomingMeta.dedupe_sources),
  );
  if (sources.length) merged.dedupe_sources = sources;
  if (incoming.entryId) {
    merged.merged_entry_ids = unionStrings(strArray(keeperMeta.merged_entry_ids), [
      incoming.entryId,
    ]);
  }
  const hits = typeof keeperMeta.dedupe_hits === 'number' ? keeperMeta.dedupe_hits : 0;
  merged.dedupe_hits = hits + 1;
  merged.last_duplicate_at = (incoming.now ?? new Date()).toISOString();
  return merged;
}

export function isArchivedMeta(meta: Meta): boolean {
  return (
    meta.archived === true ||
    (typeof meta.merged_into === 'string' && meta.merged_into.length > 0)
  );
}

// ── ingest lookup ───────────────────────────────────────────────────────────

export type DedupeCandidateRow = {
  id: string;
  content?: string | null;
  date?: string | null;
  time_precision?: string | null;
  metadata?: unknown;
};

/**
 * First live row that is the same fact as `key`: same content hash
 * (stamped metadata, or computed for legacy rows that predate stamping)
 * and a compatible occurred bucket. Archived rows are never the keeper.
 */
export function findDuplicateCandidate<T extends DedupeCandidateRow>(
  rows: readonly T[],
  key: ContentDedupeKey,
): T | null {
  for (const row of rows) {
    const meta = metaOf(row);
    if (isArchivedMeta(meta)) continue;
    const rowHash =
      typeof meta.content_hash === 'string' && meta.content_hash
        ? meta.content_hash
        : journalContentHash(row.content ?? '');
    if (rowHash !== key.hash) continue;
    const rowBucket =
      typeof meta.occurred_bucket === 'string' && meta.occurred_bucket
        ? meta.occurred_bucket
        : occurredBucket(row.date, row.time_precision);
    if (bucketsCompatible(rowBucket, key.bucket)) return row;
  }
  return null;
}

// ── backfill planner ────────────────────────────────────────────────────────

export type BackfillJournalRow = DedupeCandidateRow & {
  user_id: string;
  tags?: string[] | null;
  source?: string | null;
  created_at?: string | null;
};

export type BackfillLinkRow = {
  id: string;
  user_id: string;
  character_id: string | null;
  journal_entry_id: string | null;
  metadata?: unknown;
};

export type RowPatch = Record<string, unknown>;

export type DedupeGroup = {
  userId: string;
  hash: string;
  bucket: string;
  keeperId: string;
  loserIds: string[];
};

export type BackfillPlan = {
  groups: DedupeGroup[];
  /** journal_entries updates (keeper provenance stamps + loser archives). */
  journalPatches: Array<{ id: string; userId: string; patch: RowPatch }>;
  /** character_memories updates (repoint to keeper, or archive duplicate link). */
  linkPatches: Array<{ id: string; userId: string; patch: RowPatch }>;
  stats: {
    scanned: number;
    eligible: number;
    alreadyArchived: number;
    duplicateGroups: number;
    rowsToArchive: number;
    linksToRepoint: number;
    linksToArchive: number;
  };
};

/**
 * Plan the one-time collapse of existing duplicate journal rows.
 * Pure and idempotent: archived rows are excluded, so planning over the
 * post-apply state yields zero groups. Keeper = earliest created_at
 * (earliest citation wins; ties break on id for determinism). Nothing is
 * deleted — losers and redundant links are soft-archived with provenance.
 */
export function planContentHashBackfill(
  rows: readonly BackfillJournalRow[],
  links: readonly BackfillLinkRow[] = [],
  now: Date = new Date(),
): BackfillPlan {
  const stats: BackfillPlan['stats'] = {
    scanned: rows.length,
    eligible: 0,
    alreadyArchived: 0,
    duplicateGroups: 0,
    rowsToArchive: 0,
    linksToRepoint: 0,
    linksToArchive: 0,
  };

  // Group live, eligible rows by (user, hash), then cluster by bucket
  // compatibility so a month-precision row absorbs its day-precision twins
  // but two different months never merge.
  type Keyed = { row: BackfillJournalRow; hash: string; bucket: string };
  const byHash = new Map<string, Keyed[]>();
  for (const row of rows) {
    const meta = metaOf(row);
    if (isArchivedMeta(meta)) {
      stats.alreadyArchived += 1;
      continue;
    }
    if (!isDedupeEligible(row.content)) continue;
    stats.eligible += 1;
    const key = contentDedupeKey(row.content ?? '', row.date, row.time_precision);
    const mapKey = `${row.user_id}|${key.hash}`;
    const list = byHash.get(mapKey) ?? [];
    list.push({ row, ...key });
    byHash.set(mapKey, list);
  }

  const groups: DedupeGroup[] = [];
  const journalPatches: BackfillPlan['journalPatches'] = [];
  const keeperByLoser = new Map<string, string>();
  const keeperRows = new Map<string, BackfillJournalRow>();

  for (const list of byHash.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => {
      const byCreated = String(a.row.created_at ?? '').localeCompare(
        String(b.row.created_at ?? ''),
      );
      return byCreated !== 0 ? byCreated : a.row.id.localeCompare(b.row.id);
    });
    const clusters: Keyed[][] = [];
    for (const item of sorted) {
      const cluster = clusters.find((c) => bucketsCompatible(c[0]!.bucket, item.bucket));
      if (cluster) cluster.push(item);
      else clusters.push([item]);
    }
    for (const cluster of clusters) {
      if (cluster.length < 2) continue;
      const [keeper, ...losers] = cluster as [Keyed, ...Keyed[]];
      groups.push({
        userId: keeper.row.user_id,
        hash: keeper.hash,
        bucket: keeper.bucket,
        keeperId: keeper.row.id,
        loserIds: losers.map((l) => l.row.id),
      });
      keeperRows.set(keeper.row.id, keeper.row);
      stats.duplicateGroups += 1;
      stats.rowsToArchive += losers.length;

      // Keeper absorbs provenance + tags from every loser; stamp the hash
      // so future ingest lookups hit the indexed metadata path.
      let keeperMeta: Meta = {
        ...metaOf(keeper.row),
        content_hash: keeper.hash,
        occurred_bucket: keeper.bucket,
      };
      let keeperTags = strArray(keeper.row.tags);
      for (const loser of losers) {
        keeperByLoser.set(loser.row.id, keeper.row.id);
        keeperMeta = mergeProvenanceMetadata(keeperMeta, metaOf(loser.row), {
          source: loser.row.source,
          entryId: loser.row.id,
          now,
        });
        keeperTags = unionStrings(keeperTags, strArray(loser.row.tags));
        journalPatches.push({
          id: loser.row.id,
          userId: loser.row.user_id,
          patch: {
            metadata: {
              ...metaOf(loser.row),
              content_hash: loser.hash,
              occurred_bucket: loser.bucket,
              archived: true,
              merged_into: keeper.row.id,
              archived_reason: 'duplicate_content_hash',
              archived_at: now.toISOString(),
            },
          },
        });
      }
      journalPatches.push({
        id: keeper.row.id,
        userId: keeper.row.user_id,
        patch: { metadata: keeperMeta, tags: keeperTags },
      });
    }
  }

  // character_memories: a loser's links move to the keeper so entity
  // references keep the fact once. If the keeper already links that
  // character, the redundant link is soft-archived, never deleted
  // (unique (user_id, character_id, journal_entry_id) also forbids a
  // blind repoint).
  const linkPatches: BackfillPlan['linkPatches'] = [];
  const keeperCharacters = new Map<string, Set<string>>();
  for (const link of links) {
    if (!link.journal_entry_id || !link.character_id) continue;
    if (isArchivedMeta(metaOf(link))) continue;
    if (!keeperRows.has(link.journal_entry_id)) continue;
    const set = keeperCharacters.get(link.journal_entry_id) ?? new Set<string>();
    set.add(link.character_id);
    keeperCharacters.set(link.journal_entry_id, set);
  }
  for (const link of links) {
    if (!link.journal_entry_id) continue;
    const keeperId = keeperByLoser.get(link.journal_entry_id);
    if (!keeperId) continue;
    if (isArchivedMeta(metaOf(link))) continue;
    const existing = keeperCharacters.get(keeperId) ?? new Set<string>();
    if (link.character_id && existing.has(link.character_id)) {
      stats.linksToArchive += 1;
      linkPatches.push({
        id: link.id,
        userId: link.user_id,
        patch: {
          metadata: {
            ...metaOf(link),
            archived: true,
            merged_into: keeperId,
            archived_reason: 'duplicate_content_hash',
            archived_at: now.toISOString(),
          },
        },
      });
    } else {
      if (link.character_id) existing.add(link.character_id);
      keeperCharacters.set(keeperId, existing);
      stats.linksToRepoint += 1;
      linkPatches.push({
        id: link.id,
        userId: link.user_id,
        patch: {
          journal_entry_id: keeperId,
          metadata: {
            ...metaOf(link),
            repointed_from: link.journal_entry_id,
            repointed_reason: 'duplicate_content_hash',
            repointed_at: now.toISOString(),
          },
        },
      });
    }
  }

  return { groups, journalPatches, linkPatches, stats };
}
