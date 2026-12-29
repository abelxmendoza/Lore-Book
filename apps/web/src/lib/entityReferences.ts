/** Entity References API shape + pure display helpers (tested). */

export type EntityReferenceItem = {
  citationId: string;
  title: string;
  excerpt: string;
  occurredAt: string | null;
  dateLabel: string;
  provenance: string;
  provenanceLabel: string;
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
