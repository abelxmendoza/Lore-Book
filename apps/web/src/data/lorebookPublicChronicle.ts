/** Public LoreBook chronicle content for the marketing Lore page (no auth required). */

export interface PublicMilestone {
  id: string;
  title: string;
  summary: string;
  monthLabel: string;
  significance: 1 | 2 | 3 | 4 | 5;
}

export interface PublicChapter {
  id: string;
  title: string;
  eraLabel: string;
  summary: string;
}

export interface PublicVision {
  version: number;
  label: string;
  vision: string;
  dateLabel: string;
}

export const LOREBOOK_VISIONS: PublicVision[] = [
  {
    version: 1,
    label: 'Version 1 Vision',
    vision: 'Soulcast AI explored how chat, journaling, and reflection could turn lived experiences into memories you could revisit.',
    dateLabel: 'Apr 2025',
  },
  {
    version: 2,
    label: 'Version 2 Vision',
    vision: 'Lorekeeper began as an AI journaling platform and started organizing entries into chapters, people, and places.',
    dateLabel: 'Nov 2025',
  },
  {
    version: 3,
    label: 'Version 3 Vision',
    vision: 'Narrative intelligence operating system — every person, place, and story earns a living biography from evidence.',
    dateLabel: 'May 2026',
  },
];

export const LOREBOOK_CHAPTERS: PublicChapter[] = [
  {
    id: 'idea',
    title: 'The Idea Era',
    eraLabel: 'Chapter 1',
    summary: 'Before LoreBook, Soulcast AI explored memory and reflection through plain-English conversations with ChatGPT. The idea of keeping and revisiting what you shared carried into Lorekeeper.',
  },
  {
    id: 'memory',
    title: 'Memory Era',
    eraLabel: 'Chapter 2',
    summary: 'Ingestion, retrieval, and entity linking establish continuity.',
  },
  {
    id: 'identity',
    title: 'Identity Era',
    eraLabel: 'Chapter 3',
    summary: 'Identity integrity and provenance — no silent merges, every claim has evidence.',
  },
  {
    id: 'narrative',
    title: 'Narrative Era',
    eraLabel: 'Chapter 4',
    summary: 'Story engines, life arcs, and custody surfaces turn evidence into narrative.',
  },
  {
    id: 'social',
    title: 'Social Intelligence Era',
    eraLabel: 'Chapter 5',
    summary: 'Agents, kinship, and self-history — LoreBook understands relationships and its own story.',
  },
];

export const LOREBOOK_TIMELINE: PublicMilestone[] = [
  {
    id: 'soulcast-ai',
    title: 'Soulcast AI',
    summary: 'An early ChatGPT experiment in journaling, storytelling, and reflection. The April blueprint imagined a searchable record of meaningful moments, with space for private reflection.',
    monthLabel: 'April 2025',
    significance: 5,
  },
  {
    id: 'autobiography-draft',
    title: 'The First Autobiography Draft',
    summary: 'The autobiography draft that helped inspire Lorekeeper was created on May 6, 2025.',
    monthLabel: 'May 2025',
    significance: 4,
  },
  {
    id: 'created',
    title: 'Lorekeeper Takes Shape',
    summary: 'The first recorded commit establishes an AI-powered journaling platform. The project eventually becomes LoreBook.',
    monthLabel: 'November 2025',
    significance: 5,
  },
  {
    id: 'memory',
    title: 'Chapters and Semantic Search',
    summary: 'Early commits add a chapter timeline, semantic search, and reflection.',
    monthLabel: 'November 2025',
    significance: 4,
  },
  {
    id: 'entities',
    title: 'People and Places Tracking',
    summary: 'The journal starts tracking recurring people and places.',
    monthLabel: 'November 2025',
    significance: 3,
  },
  {
    id: 'provenance',
    title: 'Provenance System Completed',
    summary: 'Every claim traces to evidence — corrections and cognition mutations.',
    monthLabel: 'February 2026',
    significance: 4,
  },
  {
    id: 'narrative',
    title: 'Narrative Story Engine',
    summary: 'Life arcs, chapters, and turning points synthesized from evidence.',
    monthLabel: 'April 2026',
    significance: 5,
  },
  {
    id: 'custody',
    title: 'What AI Knows Dashboard',
    summary: 'Identity custody — export everything the system holds with truth states.',
    monthLabel: 'May 2026',
    significance: 4,
  },
  {
    id: 'chronicle',
    title: 'LoreBook Chronicle',
    summary: 'LoreBook gains a living project history — milestones, vision, and self-narrative.',
    monthLabel: 'June 2026',
    significance: 5,
  },
];

export function significanceStars(n: number): string {
  const c = Math.min(5, Math.max(1, n));
  return '★'.repeat(c) + '☆'.repeat(5 - c);
}
