/**
 * Biography outputs — deterministic versions of a compiled lorebook.
 *
 * Honesty contract (see docs/biography-outputs.md):
 * - Every sentence of body text is copied verbatim from the user's compiled
 *   lorebook chapters. This module never calls a model and never invents
 *   facts; it only selects, excerpts, orders, and groups existing text.
 * - Headings, framing lines, and gap notes are templates, and are worded so
 *   they cannot be mistaken for facts about the person.
 * - Each section carries its provenance (source chapter + source refs) so
 *   the user can check every excerpt against their record before approving.
 * - Missing coverage is named as a gap ("Not in your lore yet"), never
 *   filled with plausible prose.
 * - Output is a draft. The user edits and approves it before download.
 *   "Print" means a PDF the user prints or keeps — LoreBook does not print
 *   or ship a physical book.
 */

export type BiographySourceChapter = {
  title: string;
  text: string;
  /** ISO date the chapter starts, if known. */
  start?: string;
  /** ISO date the chapter ends, if known. */
  end?: string;
  themes?: string[];
  /** Domain tags from source atoms, e.g. 'professional', 'family'. */
  domains?: string[];
  /** Provenance refs (journal/timeline/atom ids) behind this chapter. */
  sourceRefs?: string[];
  /** Named era this chapter belongs to, if the lore has one. */
  eraTitle?: string;
};

export type BiographyOutputKind =
  | 'full-memoir-outline'
  | 'short-bio'
  | 'professional-bio'
  | 'family-legacy'
  | 'era-chapter-book'
  | 'timeline';

export const BIOGRAPHY_OUTPUTS: Array<{
  kind: BiographyOutputKind;
  label: string;
  description: string;
}> = [
  {
    kind: 'full-memoir-outline',
    label: 'Full memoir outline',
    description: 'Every chapter as an outline entry — dates, themes, opening excerpt, and gaps to fill.',
  },
  {
    kind: 'short-bio',
    label: 'Short bio',
    description: 'A one-paragraph bio assembled from the opening line of each chapter, in order.',
  },
  {
    kind: 'professional-bio',
    label: 'Professional bio',
    description: 'Only chapters your lore tags as professional or education. Nothing else is pulled in.',
  },
  {
    kind: 'family-legacy',
    label: 'Family legacy',
    description: 'Only chapters your lore tags as family, relationships, or friendship — written to hand down.',
  },
  {
    kind: 'era-chapter-book',
    label: 'Era chapter book',
    description: 'The full chapter text, grouped by era (or by decade where no era is named yet).',
  },
  {
    kind: 'timeline',
    label: 'Timeline',
    description: 'Dated entries in chronological order, one opening line each.',
  },
];

export type BiographyOutputSection = {
  title: string;
  content: string;
  period?: { from: string; to?: string | null };
  /** Human-readable provenance for this section. */
  provenance: string;
};

export type BiographyOutput = {
  kind: BiographyOutputKind;
  title: string;
  sections: BiographyOutputSection[];
  markdown: string;
  /** Number of source chapters this version drew from. */
  sourceChapterCount: number;
  /** Explicit gaps: coverage the lore does not have yet. */
  gaps: string[];
};

const PROFESSIONAL_DOMAINS = ['professional', 'education'];
const FAMILY_DOMAINS = ['family', 'relationships', 'friendship'];

function cleanText(text: string): string {
  return text.replace(/\r\n/g, '\n').trim();
}

function firstSentence(text: string): string {
  const flat = cleanText(text).replace(/\s+/g, ' ');
  const match = flat.match(/^.*?[.!?](?=\s|$)/);
  return (match ? match[0] : flat).trim();
}

function excerpt(text: string, maxChars: number): string {
  const flat = cleanText(text).replace(/\s+/g, ' ');
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : maxChars).trim()}…`;
}

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function periodLabel(chapter: BiographySourceChapter): string | null {
  const from = formatDate(chapter.start);
  const to = formatDate(chapter.end);
  if (from && to) return from === to ? from : `${from} – ${to}`;
  return from ?? to;
}

function provenanceFor(chapter: BiographySourceChapter): string {
  const refs = chapter.sourceRefs?.filter(Boolean) ?? [];
  const base = `Source chapter: “${chapter.title}”`;
  return refs.length > 0
    ? `${base} · ${refs.length} source ref${refs.length === 1 ? '' : 's'} (${refs.slice(0, 3).join(', ')}${refs.length > 3 ? ', …' : ''})`
    : `${base} · no source refs recorded on this chapter`;
}

function sortedChapters(chapters: BiographySourceChapter[]): BiographySourceChapter[] {
  return [...chapters]
    .filter((chapter) => chapter.title.trim() && cleanText(chapter.text))
    .sort((a, b) => {
      const aTime = a.start ? new Date(a.start).getTime() : Number.POSITIVE_INFINITY;
      const bTime = b.start ? new Date(b.start).getTime() : Number.POSITIVE_INFINITY;
      return aTime - bTime;
    });
}

function chaptersInDomains(
  chapters: BiographySourceChapter[],
  domains: string[]
): BiographySourceChapter[] {
  return chapters.filter((chapter) =>
    (chapter.domains ?? []).some((domain) => domains.includes(domain.toLowerCase()))
  );
}

function gapSection(title: string, gap: string): BiographyOutputSection {
  return {
    title,
    content: `Not in your lore yet: ${gap}\n\nAdd or tag lore for this, recompile your lorebook, and regenerate — this draft will not fill the gap with invented detail.`,
    provenance: 'Gap note (template) — no source chapter backs this section.',
  };
}

function buildSections(
  kind: BiographyOutputKind,
  chapters: BiographySourceChapter[]
): { sections: BiographyOutputSection[]; gaps: string[] } {
  const gaps: string[] = [];

  if (chapters.length === 0) {
    const gap = 'this lorebook has no compiled chapters with text yet.';
    return { sections: [gapSection('Nothing to generate from yet', gap)], gaps: [gap] };
  }

  switch (kind) {
    case 'full-memoir-outline': {
      const sections = chapters.map((chapter, index) => {
        const lines = [
          `Opening: ${excerpt(chapter.text, 280)}`,
        ];
        if (chapter.themes?.length) lines.push(`Themes: ${chapter.themes.join(', ')}`);
        if (cleanText(chapter.text).length < 280) {
          lines.push('Gap: this chapter is short in your lore — more detail would strengthen it.');
          gaps.push(`Chapter “${chapter.title}” is short in your lore.`);
        }
        return {
          title: `Chapter ${index + 1}: ${chapter.title}`,
          content: lines.join('\n\n'),
          period: chapter.start ? { from: chapter.start, to: chapter.end ?? null } : undefined,
          provenance: provenanceFor(chapter),
        };
      });
      return { sections, gaps };
    }

    case 'short-bio': {
      const sentences: string[] = [];
      let words = 0;
      for (const chapter of chapters) {
        const sentence = firstSentence(chapter.text);
        if (!sentence) continue;
        sentences.push(sentence);
        words += sentence.split(/\s+/).length;
        if (words >= 180) break;
      }
      if (chapters.length < 3) {
        gaps.push('Only a few chapters exist, so this short bio covers a thin slice of your lore.');
      }
      return {
        sections: [
          {
            title: 'Short bio (draft)',
            content: sentences.join(' '),
            provenance: `Opening line of ${sentences.length} source chapter${sentences.length === 1 ? '' : 's'}, verbatim and in chronological order. Edit freely — the wording is your lore's, the arrangement is a draft.`,
          },
        ],
        gaps,
      };
    }

    case 'professional-bio': {
      const tagged = chaptersInDomains(chapters, PROFESSIONAL_DOMAINS);
      if (tagged.length === 0) {
        const gap = 'no chapter in this lorebook is tagged professional or education.';
        return { sections: [gapSection('Professional bio', gap)], gaps: [gap] };
      }
      return {
        sections: tagged.map((chapter) => ({
          title: chapter.title,
          content: excerpt(chapter.text, 600),
          period: chapter.start ? { from: chapter.start, to: chapter.end ?? null } : undefined,
          provenance: provenanceFor(chapter),
        })),
        gaps,
      };
    }

    case 'family-legacy': {
      const tagged = chaptersInDomains(chapters, FAMILY_DOMAINS);
      if (tagged.length === 0) {
        const gap = 'no chapter in this lorebook is tagged family, relationships, or friendship.';
        return { sections: [gapSection('Family legacy', gap)], gaps: [gap] };
      }
      const sections: BiographyOutputSection[] = [
        {
          title: 'For the people who come after',
          content:
            'This is a draft assembled from the family chapters of your lore, in your record’s own words. Edit it into the version you want to hand down — add what only you know, and cut anything that is not theirs to carry.',
          provenance: 'Framing note (template) — not a fact about anyone.',
        },
        ...tagged.map((chapter) => ({
          title: chapter.title,
          content: cleanText(chapter.text),
          period: chapter.start ? { from: chapter.start, to: chapter.end ?? null } : undefined,
          provenance: provenanceFor(chapter),
        })),
      ];
      return { sections, gaps };
    }

    case 'era-chapter-book': {
      const groups = new Map<string, BiographySourceChapter[]>();
      for (const chapter of chapters) {
        let key = chapter.eraTitle?.trim();
        if (!key) {
          const year = chapter.start ? new Date(chapter.start).getFullYear() : NaN;
          key = Number.isNaN(year)
            ? 'Undated chapters'
            : `${Math.floor(year / 10) * 10}s (grouped by date — name your eras to rename this)`;
        }
        const group = groups.get(key) ?? [];
        group.push(chapter);
        groups.set(key, group);
      }
      const sections: BiographyOutputSection[] = [];
      for (const [era, eraChapters] of groups) {
        for (const chapter of eraChapters) {
          sections.push({
            title: `${era} — ${chapter.title}`,
            content: cleanText(chapter.text),
            period: chapter.start ? { from: chapter.start, to: chapter.end ?? null } : undefined,
            provenance: provenanceFor(chapter),
          });
        }
      }
      return { sections, gaps };
    }

    case 'timeline': {
      const dated = chapters.filter((chapter) => chapter.start && formatDate(chapter.start));
      const undated = chapters.filter((chapter) => !dated.includes(chapter));
      if (undated.length > 0) {
        gaps.push(`${undated.length} chapter${undated.length === 1 ? ' has' : 's have'} no date and ${undated.length === 1 ? 'is' : 'are'} listed at the end.`);
      }
      const sections = [...dated, ...undated].map((chapter) => ({
        title: `${periodLabel(chapter) ?? 'Undated'} — ${chapter.title}`,
        content: firstSentence(chapter.text),
        period: chapter.start ? { from: chapter.start, to: chapter.end ?? null } : undefined,
        provenance: provenanceFor(chapter),
      }));
      return { sections, gaps };
    }
  }
}

export function generateBiographyOutput(
  kind: BiographyOutputKind,
  bookTitle: string,
  sourceChapters: BiographySourceChapter[],
  generatedAt: Date = new Date()
): BiographyOutput {
  const chapters = sortedChapters(sourceChapters);
  const label = BIOGRAPHY_OUTPUTS.find((output) => output.kind === kind)?.label ?? kind;
  const title = `${bookTitle} — ${label}`;
  const { sections, gaps } = buildSections(kind, chapters);

  const header = [
    `# ${title}`,
    '',
    `Draft generated ${generatedAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })} from ${chapters.length} compiled lorebook chapter${chapters.length === 1 ? '' : 's'}.`,
    'Body text is copied from your compiled lore — nothing here was invented to fill a gap. ' +
      'Headings, framing lines, and gap notes are templates. Check each section against its provenance, ' +
      'edit, and approve before you share or print it. “Print” means this file as a PDF to print or keep; ' +
      'LoreBook does not print or ship a physical book.',
    '',
  ].join('\n');

  const body = sections
    .map((section) => {
      const period = section.period
        ? periodLabel({ title: section.title, text: '', start: section.period.from, end: section.period.to ?? undefined })
        : null;
      return [
        `## ${section.title}`,
        period ? `_${period}_` : null,
        section.content,
        `_Provenance: ${section.provenance}_`,
      ]
        .filter(Boolean)
        .join('\n\n');
    })
    .join('\n\n---\n\n');

  const gapsBlock =
    gaps.length > 0
      ? `\n\n---\n\n## Gaps in your lore\n\n${gaps.map((gap) => `- ${gap}`).join('\n')}\n`
      : '\n';

  return {
    kind,
    title,
    sections,
    markdown: `${header}\n${body}${gapsBlock}`,
    sourceChapterCount: chapters.length,
    gaps,
  };
}

/**
 * Split user-edited markdown back into PDF sections, so the PDF download
 * reflects the approved edits rather than the pre-edit draft.
 */
export function markdownToPdfSections(
  markdown: string
): Array<{ title: string; content?: string }> {
  const sections: Array<{ title: string; content?: string }> = [];
  let current: { title: string; lines: string[] } | null = null;

  for (const line of markdown.split('\n')) {
    const heading = line.match(/^##\s+(.*)$/);
    if (heading) {
      if (current) sections.push({ title: current.title, content: current.lines.join('\n').trim() });
      current = { title: heading[1].trim(), lines: [] };
    } else if (current && line.trim() !== '---') {
      current.lines.push(line);
    }
  }
  if (current) sections.push({ title: current.title, content: current.lines.join('\n').trim() });

  return sections.filter((section) => section.title);
}

/** Adapter: server Biography chapters → biography-output source chapters. */
export function chaptersFromBiography(biography: {
  chapters?: Array<{
    title: string;
    text?: string;
    timeSpan?: { start: string; end?: string };
    themes?: string[];
    timelineChapterIds?: string[];
    atoms?: Array<{ domains?: string[]; sourceRefs?: string[] }>;
    timelineHierarchy?: { eraId?: string };
  }>;
}): BiographySourceChapter[] {
  return (biography.chapters ?? []).map((chapter) => {
    const domains = new Set<string>();
    const sourceRefs = new Set<string>(chapter.timelineChapterIds ?? []);
    for (const atom of chapter.atoms ?? []) {
      for (const domain of atom.domains ?? []) domains.add(domain);
      for (const ref of atom.sourceRefs ?? []) sourceRefs.add(ref);
    }
    return {
      title: chapter.title,
      text: chapter.text ?? '',
      start: chapter.timeSpan?.start,
      end: chapter.timeSpan?.end,
      themes: chapter.themes,
      domains: [...domains],
      sourceRefs: [...sourceRefs],
    };
  });
}

/** Adapter: flattened memoir/demo sections → source chapters (no domain tags). */
export function chaptersFromSections(
  sections: Array<{
    title: string;
    content?: string;
    period?: { from: string; to?: string | null };
  }>
): BiographySourceChapter[] {
  return sections.map((section) => ({
    title: section.title,
    text: section.content ?? '',
    start: section.period?.from,
    end: section.period?.to ?? undefined,
  }));
}
