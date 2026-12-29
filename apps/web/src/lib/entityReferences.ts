/** Entity References API shape + pure display helpers (tested). */

export type EntityReferenceItem = {
  citationId: string;
  title: string;
  excerpt: string;
  occurredAt: string | null;
  dateLabel: string;
  provenance: string;
  provenanceLabel: string;
  tier?: 'about' | 'mentioned' | 'linked-only';
  tierScore?: number;
  duplicateCount?: number;
  duplicateCitationIds?: string[];
  provenances?: string[];
};

export type EntityReferenceGroup = {
  key: string;
  label: string;
  kind: 'era' | 'year' | 'month' | 'weekend' | 'undated';
  startAt: string | null;
  endAt: string | null;
  references: EntityReferenceItem[];
};

export type EntityReferencesData = {
  entity: {
    id: string;
    name: string;
    type: string;
    aliases?: string[];
    handles?: Record<string, string>;
    archived?: boolean;
    identityWarnings?: string[];
  };
  references: EntityReferenceItem[];
  mentionCount: number;
  rawMentionCount?: number;
  aboutCount?: number;
  mentionedCount?: number;
  groups?: EntityReferenceGroup[];
  chronologyFlags?: Array<{ kind: string; citationId?: string; detail: string }>;
  firstMentionedAt: string | null;
  lastMentionedAt: string | null;
  dateRangeLabel: string;
  relatedEntities: Array<{
    id: string;
    name: string;
    type?: string;
    relation: string;
    sharedReferenceCount: number;
  }>;
  emptyState: string | null;
};

export function referencesSummary(data: EntityReferencesData): string {
  if (data.mentionCount === 0) return 'No references yet';
  const noun = data.mentionCount === 1 ? 'reference' : 'references';
  return `${data.mentionCount} ${noun} · ${data.dateRangeLabel}`;
}

/** Chronology order: dated first (oldest → newest), undated last. */
export function sortReferences(
  references: EntityReferenceItem[],
): EntityReferenceItem[] {
  return [...references].sort((a, b) => {
    if (a.occurredAt && b.occurredAt) return a.occurredAt.localeCompare(b.occurredAt);
    if (a.occurredAt) return -1;
    if (b.occurredAt) return 1;
    return a.title.localeCompare(b.title);
  });
}

/**
 * Display groups in chronology order. Server groups (occurred-date only,
 * undated last) win; older payloads without groups fall back to grouping
 * by occurred year/month locally — never by import/recording day.
 */
export function referenceGroups(data: EntityReferencesData): EntityReferenceGroup[] {
  if (data.groups?.length) return data.groups;
  const byKey = new Map<string, EntityReferenceGroup>();
  for (const ref of sortReferences(data.references)) {
    const key = ref.occurredAt ? ref.occurredAt.slice(0, 7) : 'undated';
    const existing = byKey.get(key);
    if (existing) existing.references.push(ref);
    else
      byKey.set(key, {
        key,
        label: ref.occurredAt ? key : 'Undated',
        kind: ref.occurredAt ? 'month' : 'undated',
        startAt: ref.occurredAt ? `${key}-01` : null,
        endAt: null,
        references: [ref],
      });
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.kind === 'undated') return 1;
    if (b.kind === 'undated') return -1;
    return (a.startAt ?? '').localeCompare(b.startAt ?? '');
  });
}

/** About-tier references are the story; mentioned/linked-only collapse. */
export function splitByTier(references: EntityReferenceItem[]): {
  about: EntityReferenceItem[];
  mentioned: EntityReferenceItem[];
} {
  return {
    about: references.filter((r) => (r.tier ?? 'about') === 'about'),
    mentioned: references.filter((r) => (r.tier ?? 'about') !== 'about'),
  };
}
