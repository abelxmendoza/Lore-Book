/**
 * Entity References — every story/memory that mentions or is attached to an
 * entity (person, place, organization, event, …), in chronology order.
 *
 * Pure aggregation: callers load rows, this module shapes them. Rules that
 * must never regress:
 *  - Occurred date wins; import/recording day is never presented as when
 *    something happened. Undated references sort last and say so.
 *  - Provenance is preserved verbatim (import:chatgpt, import:email,
 *    journal, document_upload, agent ingest, …) with a citation id back to
 *    the original entry where one exists.
 *  - Related entities carry a relationship label only when one is recorded;
 *    co-mention alone is labeled "co-mentioned", never an invented relation.
 *  - Archived entities are hidden from connected-AI (MCP) references; the
 *    owner still sees them in-app so the card can be restored.
 *  - Chronology grouping (chronologyGrouping): duplicate rows collapse,
 *    about-vs-mentioned tiers decide the date range, references group by
 *    era/year/month/weekend on occurred date only, contradictions flag.
 */

import {
  aboutTierRange,
  dedupeReferences,
  groupReferencesByTime,
  type ChronologyFlag,
  type EraRange,
  type ReferenceTier,
  type TimeGroup,
} from '../chronology/chronologyGrouping';

export type { ChronologyFlag, EraRange, ReferenceTier, TimeGroup };

export type ReferenceEntity = {
  id: string;
  name: string;
  type: string;
  aliases?: string[];
  handles?: Record<string, string>;
  archived?: boolean;
  identityWarnings?: string[];
};

export type ReferenceJournalRow = {
  id: string;
  content?: string | null;
  summary?: string | null;
  /** journal_entries.date — the occurred date for imported/dated lore. */
  date?: string | null;
  source?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  tags?: string[] | null;
  /**
   * Resolved occurrence clock (resolveJournalEntryClocks). When present it
   * wins over `date`: for chat/import rows `date` is recording time, and an
   * unresolved occurrence must stay undated — never the import day.
   * `undefined` means no resolver ran for this row.
   */
  resolvedOccurredAt?: string | null;
  occurrenceStatus?: 'confirmed' | 'range' | 'unresolved';
};

export type ReferenceSharedRef = {
  entry_id: string;
  date?: string;
  summary?: string;
  occurredAt?: string | null;
  occurrenceStatus?: 'confirmed' | 'range' | 'unresolved';
};

export type EntityReference = {
  /** Citation id back to the original entry (journal entry id when known). */
  citationId: string;
  title: string;
  excerpt: string;
  /** Occurred date (ISO/date string) or null when honestly undated. */
  occurredAt: string | null;
  dateLabel: string;
  /** Verbatim provenance, e.g. import:chatgpt. Never rewritten. */
  provenance: string;
  provenanceLabel: string;
  /** about = story is about this entity; mentioned = incidental anchor;
   *  linked-only = attached with no name in text. Range uses about only. */
  tier: ReferenceTier;
  tierScore: number;
  /** Duplicate rows collapsed into this reference (0 = unique). */
  duplicateCount: number;
  duplicateCitationIds: string[];
  /** All provenances of the collapsed duplicates, verbatim. */
  provenances: string[];
};

export type RelatedEntity = {
  id: string;
  name: string;
  type?: string;
  /** Recorded relationship label, or 'co-mentioned' — never guessed. */
  relation: string;
  sharedReferenceCount: number;
};

export type EntityReferencesResult = {
  entity: ReferenceEntity;
  references: EntityReference[];
  /** Unique references after content dedupe. */
  mentionCount: number;
  /** Rows before dedupe, so inflation stays visible, never hidden. */
  rawMentionCount: number;
  aboutCount: number;
  mentionedCount: number;
  /** Occurred-date groups (month granularity), undated last. */
  groups: Array<TimeGroup<EntityReference>>;
  /** Chronology contradictions/flags for owner confirm — never auto-fixed. */
  chronologyFlags: ChronologyFlag[];
  firstMentionedAt: string | null;
  lastMentionedAt: string | null;
  dateRangeLabel: string;
  relatedEntities: RelatedEntity[];
  emptyState: string | null;
};

const PROVENANCE_LABELS: Record<string, string> = {
  journal: 'Journal entry',
  document_upload: 'Uploaded document',
  'import:chatgpt': 'ChatGPT import',
  'import:claude': 'Claude import',
  'import:email': 'Email import',
  'import:linkedin': 'LinkedIn import',
  'import:spotify': 'Spotify import',
  'import:social:instagram': 'Instagram import',
  'import:social:facebook': 'Facebook import',
  'import:mem': 'Mem import',
  agent: 'Filed by a connected AI',
  mcp: 'Filed by a connected AI',
};

export function provenanceLabel(provenance: string): string {
  if (PROVENANCE_LABELS[provenance]) return PROVENANCE_LABELS[provenance];
  if (provenance.startsWith('import:')) {
    const rest = provenance.slice('import:'.length).replace(/[:_-]+/g, ' ').trim();
    return rest ? `${rest[0].toUpperCase()}${rest.slice(1)} import` : 'Import';
  }
  return provenance || 'Source not recorded';
}

/** Provenance from a journal row: metadata first, then source column. */
export function rowProvenance(row: ReferenceJournalRow): string {
  const meta = row.metadata ?? {};
  for (const key of ['provenance', 'source', 'import_source', 'origin']) {
    const value = meta[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (typeof row.source === 'string' && row.source.trim()) return row.source.trim();
  return 'journal';
}

function validDate(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const time = Date.parse(trimmed);
  if (Number.isNaN(time)) return null;
  // Reject impossible/future occurred dates rather than presenting them.
  if (time > Date.now() + 24 * 60 * 60 * 1000) return null;
  return trimmed;
}

/**
 * Occurred date for a row. journal_entries.date carries the occurred date
 * for dated lore; metadata.occurredAt wins when present. created_at is the
 * recording/import day and is deliberately NOT used here.
 */
export function rowOccurredAt(row: ReferenceJournalRow): string | null {
  // Resolved temporal clock wins: unresolved stays undated even when
  // journal_entries.date holds the recording/import day, and a canonical
  // occurrence date beats the raw journal date.
  if (row.occurrenceStatus === 'unresolved') return null;
  if (row.resolvedOccurredAt !== undefined) return validDate(row.resolvedOccurredAt);
  const meta = row.metadata ?? {};
  for (const key of ['occurredAt', 'occurred_at', 'event_date', 'eventDate']) {
    const value = meta[key];
    if (typeof value === 'string') {
      const parsed = validDate(value);
      if (parsed) return parsed;
    }
  }
  return validDate(row.date);
}

/**
 * Boundary-aware name match: "Ann" matches "Ann," / "Ann's" but never
 * "Joanne" or "Annabelle". Substring matching attaches unrelated stories
 * to an entity, so reference selection and co-mention detection both use
 * this instead of includes/ilike alone.
 */
export function matchesNameBoundary(text: string, name: string): boolean {
  const trimmed = name.trim();
  if (!text || !trimmed) return false;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
}

function excerptOf(row: ReferenceJournalRow): string {
  const text = (row.summary?.trim() || row.content?.trim() || '').replace(/\s+/g, ' ');
  return text.length > 280 ? `${text.slice(0, 277)}…` : text;
}

function titleOf(row: ReferenceJournalRow, fallback: string): string {
  const summary = row.summary?.trim();
  if (summary) return summary.length > 120 ? `${summary.slice(0, 117)}…` : summary;
  const firstLine = row.content?.trim().split('\n')[0]?.trim();
  if (firstLine) return firstLine.length > 120 ? `${firstLine.slice(0, 117)}…` : firstLine;
  return fallback;
}

export function buildEntityReferences(input: {
  entity: ReferenceEntity;
  journalRows?: ReferenceJournalRow[];
  sharedRefs?: ReferenceSharedRef[];
  /** Recorded relationships only: label comes from the record, not a guess. */
  relationships?: Array<{ id: string; name: string; type?: string; relation: string }>;
  /** Roster for co-mention detection: exact name/alias matches only. */
  roster?: Array<{ id: string; name: string; aliases?: string[]; type?: string }>;
  /** Canonical eras for grouping; outside-era refs fall back to year. */
  eras?: EraRange[];
  groupBy?: 'era' | 'year' | 'month' | 'weekend';
  limit?: number;
}): EntityReferencesResult {
  const byCitation = new Map<string, Omit<EntityReference, 'tier' | 'tierScore' | 'duplicateCount' | 'duplicateCitationIds' | 'provenances'>>();

  for (const row of input.journalRows ?? []) {
    if (!row.id || byCitation.has(row.id)) continue;
    const occurredAt = rowOccurredAt(row);
    const provenance = rowProvenance(row);
    byCitation.set(row.id, {
      citationId: row.id,
      title: titleOf(row, `Reference to ${input.entity.name}`),
      excerpt: excerptOf(row),
      occurredAt,
      dateLabel: occurredAt ? occurredAt.slice(0, 10) : 'Undated',
      provenance,
      provenanceLabel: provenanceLabel(provenance),
    });
  }

  // Identity-derived shared memories that have no journal row hydrated
  // (event moments etc.) still count as references, with their occurred
  // date only — unresolved occurrence stays undated, never import day.
  for (const ref of input.sharedRefs ?? []) {
    const key = ref.entry_id;
    if (!key) continue;
    const existing = byCitation.get(key);
    if (existing) {
      // Preserve the identity loader's resolved occurrence clock: an
      // unresolved shared ref clears a recording-day journal date, and a
      // canonical occurredAt replaces it.
      if (ref.occurrenceStatus === 'unresolved') {
        existing.occurredAt = null;
        existing.dateLabel = 'Undated';
      } else {
        const resolved = validDate(ref.occurredAt);
        if (resolved) {
          existing.occurredAt = resolved;
          existing.dateLabel = resolved.slice(0, 10);
        }
      }
      continue;
    }
    const occurredAt =
      ref.occurrenceStatus === 'unresolved'
        ? null
        : validDate(ref.occurredAt) ?? validDate(ref.date);
    byCitation.set(key, {
      citationId: key,
      title: ref.summary?.trim() || `Reference to ${input.entity.name}`,
      excerpt: ref.summary?.trim() || '',
      occurredAt,
      dateLabel: occurredAt ? occurredAt.slice(0, 10) : 'Undated',
      provenance: 'journal',
      provenanceLabel: provenanceLabel('journal'),
    });
  }

  // Chronology: collapse duplicate rows, tier about vs mentioned, and
  // compute the range from the about tier only so tangential mentions
  // (housing near work, prior role "before X") cannot fake a long span.
  const rawMentionCount = byCitation.size;
  const entityNames = [input.entity.name, ...(input.entity.aliases ?? [])];
  const { references, flags: dedupeFlags } = dedupeReferences(
    [...byCitation.values()],
    entityNames,
  );
  const range = aboutTierRange(references);
  const firstMentionedAt = range.firstAt;
  const lastMentionedAt = range.lastAt;
  const dateRangeLabel = range.rangeLabel;
  const chronologyFlags = [...dedupeFlags, ...range.flags];
  const groups = groupReferencesByTime(
    references,
    input.groupBy ?? (input.eras?.length ? 'era' : 'month'),
    input.eras ?? [],
  );

  // Related: recorded relationships first (label from the record), then
  // exact-name co-mentions in reference text labeled 'co-mentioned'.
  const related = new Map<string, RelatedEntity>();
  for (const rel of input.relationships ?? []) {
    if (!rel.id || rel.id === input.entity.id || !rel.relation?.trim()) continue;
    related.set(rel.id, {
      id: rel.id,
      name: rel.name,
      type: rel.type,
      relation: rel.relation.trim(),
      sharedReferenceCount: 0,
    });
  }
  const haystacks = references.map((r) => `${r.title} ${r.excerpt}`);
  for (const person of input.roster ?? []) {
    if (!person.id || person.id === input.entity.id) continue;
    const names = [person.name, ...(person.aliases ?? [])]
      .map((n) => n?.trim())
      .filter((n): n is string => Boolean(n) && n.length >= 3);
    if (names.length === 0) continue;
    const shared = haystacks.filter((h) =>
      names.some((n) => matchesNameBoundary(h, n)),
    ).length;
    if (shared === 0) continue;
    const existing = related.get(person.id);
    if (existing) {
      existing.sharedReferenceCount = shared;
    } else {
      related.set(person.id, {
        id: person.id,
        name: person.name,
        type: person.type,
        relation: 'co-mentioned',
        sharedReferenceCount: shared,
      });
    }
  }

  const limit = input.limit && input.limit > 0 ? input.limit : references.length;
  return {
    entity: input.entity,
    references: references.slice(0, limit),
    mentionCount: references.length,
    rawMentionCount,
    aboutCount: references.filter((r) => r.tier === 'about').length,
    mentionedCount: references.filter((r) => r.tier !== 'about').length,
    groups,
    chronologyFlags,
    firstMentionedAt,
    lastMentionedAt,
    dateRangeLabel,
    relatedEntities: [...related.values()].sort(
      (a, b) => b.sharedReferenceCount - a.sharedReferenceCount || a.name.localeCompare(b.name),
    ),
    emptyState:
      references.length === 0
        ? `No references yet. References appear when ${input.entity.name} is mentioned in a journal entry, a story, or an import (ChatGPT, email, social, events…) — Wisp 👻 files them here with their date and source.`
        : null,
  };
}

/**
 * Connected-AI gate: archived entities' references are hidden from MCP,
 * mirroring search_entities excludeArchived. Owner in-app view unaffected.
 */
export function referencesVisibleToConnectedAi(entity: ReferenceEntity): boolean {
  return entity.archived !== true;
}
