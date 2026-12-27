import { describe, expect, it } from 'vitest';
import {
  autobiographyFilename,
  autobiographyMetadata,
  withUnfinishedHeader,
} from './autobiographyDocument';

describe('autobiography document persistence', () => {
  it('marks saved drafts unfinished in filename, header, and metadata', () => {
    const input = {
      title: 'Example Life Story',
      markdown: 'A synthetic chapter.',
      kind: 'era-chapter-book',
      sourceBookTitle: 'Example Book',
      provenance: ['chapter:synthetic-1'],
      gaps: ['Undated chapter needs confirmation'],
    };
    expect(autobiographyFilename(input.title)).toBe('example-life-story-unfinished.md');
    expect(withUnfinishedHeader(input)).toContain('Status: unfinished draft');
    expect(autobiographyMetadata(input, '2026-12-27T00:00:00.000Z')).toMatchObject({
      document_category: 'autobiographies',
      autobiography_status: 'unfinished',
      provenance: ['chapter:synthetic-1'],
      lore_extraction: false,
      training_consent: false,
    });
  });
});
