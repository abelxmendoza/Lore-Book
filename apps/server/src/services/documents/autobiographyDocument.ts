export const AUTOBIOGRAPHY_DOCUMENT_STATUS = 'unfinished' as const;

export type AutobiographyDocumentInput = {
  title: string;
  markdown: string;
  kind?: string;
  sourceBookTitle?: string;
  provenance?: string[];
  gaps?: string[];
};

export function autobiographyFilename(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${slug || 'autobiography'}-unfinished.md`;
}

export function autobiographyMetadata(input: AutobiographyDocumentInput, savedAt = new Date().toISOString()) {
  return {
    document_library_upload: true,
    document_category: 'autobiographies',
    document_category_source: 'manual',
    autobiography_status: AUTOBIOGRAPHY_DOCUMENT_STATUS,
    autobiography_kind: input.kind ?? 'autobiography-draft',
    source_book_title: input.sourceBookTitle ?? null,
    provenance: (input.provenance ?? []).slice(0, 100),
    gaps: (input.gaps ?? []).slice(0, 100),
    saved_at: savedAt,
    // Saving a draft is storage only: it does not extract lore, canonize
    // claims, approve the text, or grant training/replication consent.
    lore_extraction: false,
    training_consent: false,
  };
}

export function withUnfinishedHeader(input: AutobiographyDocumentInput): string {
  const body = input.markdown.trim();
  if (/^#.*\bunfinished\b/im.test(body.slice(0, 500))) return `${body}\n`;
  return `# ${input.title.trim()} — Unfinished\n\n> Status: unfinished draft. Provenance and gaps must be reviewed before approval or publication.\n\n${body}\n`;
}
