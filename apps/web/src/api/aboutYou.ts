import { fetchJson } from '../lib/api';

export interface AboutYouQuote {
  signalType: 'stated' | 'revealed' | 'disliked';
  source: 'journal' | 'chat';
  sourceId: string;
  snippet: string;
  occurredAt: string | null;
}
export interface AboutYouTopic {
  id: string;
  key: string;
  label: string;
  type: string;
  statedCount: number;
  revealedCount: number;
  dislikedCount: number;
  alignmentLabel: string;
  trend: number;
  sampleEvidence: AboutYouQuote[];
}
export interface AboutYouStatement { id: string; kind: string; text: string; quote: string }
export interface AboutYouGoal {
  id: string;
  title: string;
  status: string;
  topic: { label: string; revealedCount: number } | null;
}
export interface AboutYouReport {
  generatedAt: string | null;
  topics: AboutYouTopic[];
  statements: AboutYouStatement[];
  goals: AboutYouGoal[];
}
export type AboutYouLine = { kind: 'topic' | 'statement'; id: string };

/** Not cached: the server refreshes the report when new entries arrive. */
export const fetchAboutYou = () =>
  fetchJson<AboutYouReport>('/api/about-you', undefined, { cache: false });

export const setAboutYouLineHidden = (line: AboutYouLine, hidden: boolean) =>
  fetchJson<{ ok: true }>('/api/about-you/hide', {
    method: 'POST',
    body: JSON.stringify({ line, hidden }),
  });
