/**
 * Chronology curation for every integration source.
 *
 * Contract: import time is never event time; a post time is evidence, not
 * proof the event happened then; relative language ("last night", "this
 * weekend") produces a bounded range that needs user confirmation; and
 * contradictions are queued with provenance instead of overwritten.
 */

export type ChronologySource =
  | 'chat' | 'email' | 'social' | 'music' | 'maps' | 'events' | 'movies'
  | 'calendar' | 'photos' | 'notes' | 'github' | 'health' | 'messages'
  | 'travel' | 'journal' | 'manual';

export type ChronologyCandidate = {
  id: string;
  source: ChronologySource;
  /** When the thing happened, if the source states it. */
  occurredAt?: string;
  /** When it was posted/sent/recorded. */
  postedAt?: string;
  /** When LoreBook imported it. Never used as event time. */
  importedAt?: string;
  text?: string;
  subject?: string;
  predicate?: string;
  value?: string;
  provenance: string;
};

export type ChronologyDecision = {
  id: string;
  status: 'accepted' | 'needs_confirmation' | 'undated' | 'rejected';
  occurredAt: string | null;
  range: { from: string; to: string } | null;
  precision: 'exact' | 'day' | 'weekend' | 'unknown';
  confidence: number;
  provenance: string[];
  reasons: string[];
  contradictions: string[];
};

function validDate(value?: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // Reject impossible calendar dates that Date would roll over (2021-02-31).
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match && date.toISOString().slice(0, 10) !== `${match[1]}-${match[2]}-${match[3]}`) return null;
  if (date.getTime() > Date.now() + 86_400_000) return null;
  return date;
}

function dayRange(date: Date): { from: string; to: string } {
  const from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const to = new Date(from.getTime() + 86_400_000 - 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

function weekendBefore(posted: Date): { from: string; to: string } {
  const day = posted.getUTCDay();
  const saturday = new Date(Date.UTC(posted.getUTCFullYear(), posted.getUTCMonth(), posted.getUTCDate()));
  // Most recent Saturday on/before the post; Sunday posts keep that weekend.
  saturday.setUTCDate(saturday.getUTCDate() - ((day + 1) % 7));
  const sundayEnd = new Date(saturday.getTime() + 2 * 86_400_000 - 1);
  return { from: saturday.toISOString(), to: sundayEnd.toISOString() };
}

export function curateChronology(candidate: ChronologyCandidate): ChronologyDecision {
  const base = {
    id: candidate.id,
    provenance: [`${candidate.source}:${candidate.provenance}`],
    contradictions: [] as string[],
  };
  const occurred = validDate(candidate.occurredAt);
  if (candidate.occurredAt && !occurred) {
    return { ...base, status: 'rejected', occurredAt: null, range: null, precision: 'unknown', confidence: 0, reasons: ['occurredAt is impossible or in the future; never guessed'] };
  }
  if (occurred) {
    return { ...base, status: 'accepted', occurredAt: occurred.toISOString(), range: dayRange(occurred), precision: candidate.occurredAt!.includes('T') ? 'exact' : 'day', confidence: 0.95, reasons: ['source states occurredAt'] };
  }

  const posted = validDate(candidate.postedAt);
  const text = (candidate.text ?? '').toLowerCase();
  if (posted && /\b(this weekend|last weekend|weekend)\b/.test(text)) {
    return { ...base, status: 'needs_confirmation', occurredAt: null, range: weekendBefore(posted), precision: 'weekend', confidence: 0.55, reasons: ['weekend language relative to post date; exact day needs confirmation'] };
  }
  if (posted && /\b(last night|yesterday)\b/.test(text)) {
    const prior = new Date(posted.getTime() - 86_400_000);
    return { ...base, status: 'needs_confirmation', occurredAt: null, range: dayRange(prior), precision: 'day', confidence: 0.65, reasons: ['relative day language relative to post date; needs confirmation'] };
  }
  if (posted && (candidate.source === 'journal' || candidate.source === 'calendar' || candidate.source === 'events' || candidate.source === 'movies')) {
    return { ...base, status: 'accepted', occurredAt: posted.toISOString(), range: dayRange(posted), precision: 'day', confidence: 0.8, reasons: ['dated journal/calendar/event record'] };
  }
  if (posted) {
    return { ...base, status: 'needs_confirmation', occurredAt: null, range: dayRange(posted), precision: 'day', confidence: 0.4, reasons: ['post date is evidence only; event may predate the post'] };
  }
  return { ...base, status: 'undated', occurredAt: null, range: null, precision: 'unknown', confidence: 0, reasons: ['no occurred/posted date; import date is never event time'] };
}

export function curateChronologyBatch(candidates: ChronologyCandidate[]): ChronologyDecision[] {
  const decisions = candidates.map(curateChronology);
  const byClaim = new Map<string, ChronologyCandidate[]>();
  for (const candidate of candidates) {
    if (!candidate.subject || !candidate.predicate || !candidate.value) continue;
    const key = `${candidate.subject.toLowerCase()}|${candidate.predicate.toLowerCase()}`;
    byClaim.set(key, [...(byClaim.get(key) ?? []), candidate]);
  }
  for (const group of byClaim.values()) {
    const values = new Set(group.map((c) => c.value!.toLowerCase()));
    if (values.size < 2) continue;
    for (const candidate of group) {
      const decision = decisions.find((d) => d.id === candidate.id)!;
      decision.status = 'needs_confirmation';
      decision.confidence = Math.min(decision.confidence, 0.5);
      decision.contradictions.push(
        `conflicting ${candidate.predicate} values: ${[...values].join(' vs ')} — confirm which is current; history is kept, not overwritten`,
      );
      decision.provenance.push(...group.map((c) => `${c.source}:${c.provenance}`));
    }
  }
  return decisions.sort((a, b) => (a.range?.from ?? '9999').localeCompare(b.range?.from ?? '9999'));
}

/** Journal/time query: only accepted or confirmed-range entries answer "when". */
export function answerWhen(decisions: ChronologyDecision[], id: string): string {
  const decision = decisions.find((d) => d.id === id);
  if (!decision) return 'Not in your lore yet.';
  if (decision.status === 'accepted' && decision.occurredAt) {
    return `${decision.occurredAt.slice(0, 10)} (provenance: ${decision.provenance.join(', ')})`;
  }
  if (decision.range) {
    return `Between ${decision.range.from.slice(0, 10)} and ${decision.range.to.slice(0, 10)} — needs your confirmation (provenance: ${decision.provenance.join(', ')})`;
  }
  return 'Undated in your lore; import date does not count as event time.';
}
