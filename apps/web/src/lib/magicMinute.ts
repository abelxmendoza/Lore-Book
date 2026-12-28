// 60-second magic onboarding: paste anything (or write a first journal
// entry) and instantly preview eras, chapters, and a biography opening.
// Pure/local: no network, no invented facts — preview uses only the
// user's own words, secrets dropped, chronology by occurred year/date,
// never import day. Nothing is saved until the user presses Next.
import { dropSecrets } from './strangerProof';

export interface MagicChapter { title: string; occurredAt: string; year: number; provenance: string }
export interface MagicEra { name: string; startYear: number; endYear: number; chapters: MagicChapter[] }
export interface MagicPreview {
  chapters: MagicChapter[]; eras: MagicEra[]; biographyPreview: string;
  droppedSecrets: number; provenance: string; isFirstJournal: boolean;
}

export const MAGIC_JOURNAL_PROMPTS = [
  'Where were you living, and what did an ordinary day look like?',
  'Who mattered most then — and what were you chasing?',
  'What changed everything? Start with the year.',
] as const;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const titleOf = (s: string) => {
  const t = clean(s.replace(/^(in\s+)?(19|20)\d{2}[:,\s-]*/i, ''));
  const words = t.split(' ').slice(0, 8).join(' ');
  return words ? words[0].toUpperCase() + words.slice(1) : 'First entry';
};

export function previewMagicMinute(raw: string, today = new Date().toISOString().slice(0, 10)): MagicPreview {
  const { text, dropped } = dropSecrets(raw ?? '');
  const pieces = text.split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9])/).map(clean).filter(p => p.length >= 8);
  const todayYear = Number(today.slice(0, 4));
  const chapters: MagicChapter[] = [];
  for (const piece of pieces.slice(0, 24)) {
    const iso = piece.match(/\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/);
    const yr = piece.match(/\b(19\d{2}|20\d{2})\b/);
    const year = iso ? Number(iso[1]) : yr ? Number(yr[1]) : todayYear;
    if (year > todayYear) continue; // future dates are not lore yet
    chapters.push({
      title: titleOf(piece),
      occurredAt: iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : year === todayYear && !yr ? today : `${year}-01-01`,
      year, provenance: 'journal:first-entry',
    });
  }
  if (!chapters.length && clean(text)) {
    chapters.push({ title: 'First entry', occurredAt: today, year: todayYear, provenance: 'journal:first-entry' });
  }
  chapters.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const eras: MagicEra[] = [];
  for (const ch of chapters) {
    const last = eras[eras.length - 1];
    if (last && ch.year - last.endYear <= 3) { last.endYear = ch.year; last.chapters.push(ch); }
    else eras.push({ name: '', startYear: ch.year, endYear: ch.year, chapters: [ch] });
  }
  for (const e of eras) e.name = e.startYear === e.endYear ? `${e.startYear} Era` : `${e.startYear}–${e.endYear} Era`;
  const first = chapters[0];
  const biographyPreview = first
    ? `Your story so far: ${chapters.map(c => `in ${c.year}, ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}`).join('; ')}. Wisp will weave the full biography from your lore — this preview uses only your words above.`
    : 'Write one true thing, with a year if you remember it, and Wisp will open your biography from it.';
  return { chapters, eras, biographyPreview, droppedSecrets: dropped, provenance: 'journal:first-entry', isFirstJournal: true };
}
