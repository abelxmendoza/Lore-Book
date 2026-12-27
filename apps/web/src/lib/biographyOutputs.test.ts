import { describe, expect, it } from 'vitest';
import {
  BIOGRAPHY_OUTPUTS,
  chaptersFromBiography,
  generateBiographyOutput,
  markdownToPdfSections,
  type BiographySourceChapter,
} from './biographyOutputs';

const CHAPTERS: BiographySourceChapter[] = [
  {
    title: 'First Job',
    text: 'I started at the workshop in 2015. The work taught me patience.',
    start: '2015-03-01',
    end: '2017-06-01',
    themes: ['work'],
    domains: ['professional'],
    sourceRefs: ['journal-1', 'journal-2'],
  },
  {
    title: 'Grandmother’s Kitchen',
    text: 'Sunday dinners held the family together. She told stories while she cooked.',
    start: '2008-01-01',
    end: '2012-01-01',
    domains: ['family'],
    sourceRefs: ['journal-3'],
  },
  {
    title: 'Undated Note',
    text: 'A fragment with no date attached to it at all.',
  },
];

const WHEN = new Date('2026-12-26T12:00:00Z');

describe('generateBiographyOutput', () => {
  it('offers all six versions', () => {
    expect(BIOGRAPHY_OUTPUTS.map((output) => output.kind)).toEqual([
      'full-memoir-outline',
      'short-bio',
      'professional-bio',
      'family-legacy',
      'era-chapter-book',
      'timeline',
    ]);
  });

  it('copies body text verbatim and carries provenance, inventing nothing', () => {
    const output = generateBiographyOutput('era-chapter-book', 'My Lore', CHAPTERS, WHEN);
    expect(output.markdown).toContain('I started at the workshop in 2015. The work taught me patience.');
    expect(output.markdown).toContain('Provenance: Source chapter: “First Job” · 2 source refs');
    expect(output.markdown).toContain('nothing here was invented to fill a gap');
    expect(output.markdown).toContain('LoreBook does not print or ship a physical book');
    expect(output.sourceChapterCount).toBe(3);
  });

  it('professional bio only pulls professional/education chapters', () => {
    const output = generateBiographyOutput('professional-bio', 'My Lore', CHAPTERS, WHEN);
    expect(output.markdown).toContain('First Job');
    expect(output.markdown).not.toContain('Grandmother’s Kitchen');
    expect(output.markdown).not.toContain('Sunday dinners');
  });

  it('family legacy only pulls family chapters, with template framing labeled', () => {
    const output = generateBiographyOutput('family-legacy', 'My Lore', CHAPTERS, WHEN);
    expect(output.markdown).toContain('Sunday dinners held the family together.');
    expect(output.markdown).not.toContain('workshop in 2015');
    expect(output.markdown).toContain('Framing note (template)');
  });

  it('names the gap instead of inventing a professional bio from untagged lore', () => {
    const untagged = CHAPTERS.map((chapter) => ({ ...chapter, domains: undefined }));
    const output = generateBiographyOutput('professional-bio', 'My Lore', untagged, WHEN);
    expect(output.markdown).toContain('Not in your lore yet');
    expect(output.gaps).toHaveLength(1);
    expect(output.markdown).not.toContain('workshop in 2015');
  });

  it('short bio is opening lines in chronological order', () => {
    const output = generateBiographyOutput('short-bio', 'My Lore', CHAPTERS, WHEN);
    const familyAt = output.markdown.indexOf('Sunday dinners held the family together.');
    const jobAt = output.markdown.indexOf('I started at the workshop in 2015.');
    expect(familyAt).toBeGreaterThan(-1);
    expect(jobAt).toBeGreaterThan(familyAt);
    expect(output.markdown).not.toContain('The work taught me patience.');
  });

  it('timeline sorts dated chapters and names undated ones as a gap', () => {
    const output = generateBiographyOutput('timeline', 'My Lore', CHAPTERS, WHEN);
    expect(output.sections[0].title).toContain('Grandmother’s Kitchen');
    expect(output.sections[output.sections.length - 1].title).toContain('Undated');
    expect(output.gaps.join(' ')).toContain('no date');
  });

  it('era book groups by decade when no era is named, and says so', () => {
    const output = generateBiographyOutput('era-chapter-book', 'My Lore', CHAPTERS, WHEN);
    expect(output.markdown).toContain('2000s (grouped by date');
    expect(output.markdown).toContain('2010s (grouped by date');
  });

  it('empty lore produces an honest gap, not a biography', () => {
    const output = generateBiographyOutput('full-memoir-outline', 'Empty', [], WHEN);
    expect(output.markdown).toContain('Not in your lore yet');
    expect(output.sourceChapterCount).toBe(0);
  });
});

describe('markdownToPdfSections', () => {
  it('reflects user edits made to the draft', () => {
    const output = generateBiographyOutput('timeline', 'My Lore', CHAPTERS, WHEN);
    const edited = output.markdown.replace('Sunday dinners held the family together.', 'Edited by me.');
    const sections = markdownToPdfSections(edited);
    expect(sections.map((section) => section.content).join('\n')).toContain('Edited by me.');
    expect(sections.length).toBeGreaterThan(1);
  });
});

describe('chaptersFromBiography', () => {
  it('unions atom domains and source refs into provenance', () => {
    const chapters = chaptersFromBiography({
      chapters: [
        {
          title: 'Chapter',
          text: 'Text.',
          timeSpan: { start: '2020-01-01', end: '2021-01-01' },
          timelineChapterIds: ['tl-1'],
          atoms: [
            { domains: ['professional'], sourceRefs: ['j-1'] },
            { domains: ['education', 'professional'], sourceRefs: ['j-2'] },
          ],
        },
      ],
    });
    expect(chapters[0].domains?.sort()).toEqual(['education', 'professional']);
    expect(chapters[0].sourceRefs?.sort()).toEqual(['j-1', 'j-2', 'tl-1']);
  });
});
