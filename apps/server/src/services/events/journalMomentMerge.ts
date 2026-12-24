/**
 * Journal moments for the Moments (Life Log) surface.
 *
 * GET /api/conversation/events historically read only `resolved_events`.
 * Chat-only users never populate that table — their dated facts live in
 * `journal_entries` (the same rows the timeline reads) — so Moments showed
 * 0 and search found nothing while the timeline showed their moments.
 *
 * This module is the pure read-time merge: dated, non-soft-archived,
 * non-review-pending journal entries become Event-shaped moments, deduped
 * against the resolved events already on the surface (and against extra
 * resolved rows the caller withholds, e.g. quarantined/archived ones, so a
 * journal twin cannot resurrect a hidden event) and against each other.
 * Nothing is written or deleted; soft-archived losers stay in the table for
 * provenance, exactly as the timeline dedupe repair leaves them.
 */

import { nearDuplicateText } from '../chronologyV2/timelineDedupeRepairService';
import { normalizeJournalContent } from '../conversationCentered/semanticConversion';
import { isReviewPending, isSoftArchived } from '../reviewableRecord';

export type JournalMomentRow = {
  id: string;
  content?: string | null;
  summary?: string | null;
  date?: string | null;
  end_time?: string | null;
  time_precision?: string | null;
  time_confidence?: number | null;
  tags?: string[] | null;
  source?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** The resolved-event fields dedupe reads; extra fields pass through. */
export type ResolvedMomentLike = {
  id: string;
  title?: string | null;
  summary?: string | null;
  start_time?: string | null;
  temporal_precision?: string | null;
  people?: string[] | null;
  locations?: string[] | null;
  activities?: string[] | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
};

/** Event shape the web Moments book expects (EventProfileCard `Event`). */
export type JournalMomentEvent = {
  id: string;
  title: string;
  summary: string | null;
  type: string | null;
  start_time: string | null;
  end_time: string | null;
  temporal_precision: string | null;
  temporal_status: string | null;
  confidence: number;
  people: string[];
  locations: string[];
  activities: string[];
  tags: string[];
  source_count: number;
  created_at: string;
  updated_at: string;
  metadata: Record<string, unknown>;
};

function meta(row: { metadata?: Record<string, unknown> | null }): Record<string, unknown> {
  return row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
}

function strArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
    : [];
}

function unionStrings(...lists: string[][]): string[] {
  return [...new Set(lists.flat())];
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

// ── periods ─────────────────────────────────────────────────────────────────
// Mirrors timelineDedupeRepairService: same fine day agrees; a coarse
// period (month/year/…) agrees with a finer date inside it; two distinct
// fine days never agree, so recurring same-text moments stay separate.

type Period = { start: string; end: string; coarse: boolean } | null;

const DAY_RE = /^\d{4}-\d{2}-\d{2}/;

function dayOf(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const day = value.trim().slice(0, 10);
  return DAY_RE.test(day) && Number.isFinite(Date.parse(day)) ? day : null;
}

/** Calendar date carried in metadata (writer intent), if any. */
function metadataCalendarDay(m: Record<string, unknown>): string | null {
  for (const key of ['event_date', 'occurred_at', 'occurredAt', 'occurrence_date']) {
    const value = m[key];
    if (typeof value === 'string') {
      const day = dayOf(value);
      if (day) return day;
    }
  }
  return null;
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function periodOf(day: string | null, precision: string | null | undefined): Period {
  if (!day) return null;
  switch (precision) {
    case 'month': {
      const start = `${day.slice(0, 7)}-01`;
      const next = new Date(`${start}T00:00:00.000Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      return { start, end: addDays(next.toISOString().slice(0, 10), -1), coarse: true };
    }
    case 'year':
      return { start: `${day.slice(0, 4)}-01-01`, end: `${day.slice(0, 4)}-12-31`, coarse: true };
    case 'quarter': {
      const month = Number(day.slice(5, 7));
      const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
      const start = `${day.slice(0, 4)}-${String(startMonth).padStart(2, '0')}-01`;
      const next = new Date(`${start}T00:00:00.000Z`);
      next.setUTCMonth(next.getUTCMonth() + 3);
      return { start, end: addDays(next.toISOString().slice(0, 10), -1), coarse: true };
    }
    case 'season': {
      const next = new Date(`${day.slice(0, 7)}-01T00:00:00.000Z`);
      next.setUTCMonth(next.getUTCMonth() + 3);
      return { start: `${day.slice(0, 7)}-01`, end: addDays(next.toISOString().slice(0, 10), -1), coarse: true };
    }
    case 'week':
      return { start: day, end: addDays(day, 6), coarse: true };
    default:
      return { start: day, end: day, coarse: false };
  }
}

function periodsAgree(a: Period, b: Period): boolean {
  if (!a || !b) return false;
  if (a.start === b.start && a.end === b.end) return true;
  return a.start <= b.end && b.start <= a.end && (a.coarse || b.coarse);
}

function journalPeriod(row: JournalMomentRow): Period {
  const m = meta(row);
  const metaDay = metadataCalendarDay(m);
  const precision =
    row.time_precision ??
    (typeof m.time_precision === 'string'
      ? m.time_precision
      : typeof m.temporal_precision === 'string'
        ? m.temporal_precision
        : null);
  // Metadata names the calendar day the writer meant; the stored timestamp
  // may be a recording/placeholder day (same rule as the dedupe repair).
  if (metaDay && metaDay !== dayOf(row.date)) return periodOf(metaDay, 'day');
  return periodOf(dayOf(row.date), precision === 'day' ? 'date' : precision);
}

function resolvedPeriod(row: ResolvedMomentLike): Period {
  const m = meta(row);
  const metaDay = metadataCalendarDay(m);
  const precision =
    row.temporal_precision ??
    (typeof m.temporal_precision === 'string'
      ? m.temporal_precision
      : typeof m.time_precision === 'string'
        ? m.time_precision
        : null);
  if (metaDay && metaDay !== dayOf(row.start_time)) return periodOf(metaDay, 'day');
  return periodOf(dayOf(row.start_time), precision);
}

// ── duplicate identity ──────────────────────────────────────────────────────

type Fact = {
  /** Normalized comparison text. */
  text: string;
  period: Period;
  /** Stable provenance keys: same key = same fact, whatever the wording. */
  identityKeys: Set<string>;
};

function provenanceKeys(m: Record<string, unknown>, ownId: string): Set<string> {
  const keys = new Set<string>([`row:${ownId}`]);
  const unitId = m.extracted_unit_id;
  if (typeof unitId === 'string' && unitId) keys.add(`unit:${unitId}`);
  for (const key of ['journal_entry_id', 'source_entry_id', 'entry_id']) {
    const value = m[key];
    if (typeof value === 'string' && value) keys.add(`row:${value}`);
  }
  const merged = (m.merged_provenance ?? {}) as Record<string, unknown>;
  for (const id of [...strArray(m.dedupe_merged_ids), ...strArray(merged.merged_entry_ids)]) {
    keys.add(`row:${id}`);
  }
  return keys;
}

function journalFact(row: JournalMomentRow): Fact {
  return {
    text: normalizeJournalContent(`${row.summary ?? ''} ${row.content ?? ''}`),
    period: journalPeriod(row),
    identityKeys: provenanceKeys(meta(row), row.id),
  };
}

function resolvedFact(row: ResolvedMomentLike): Fact {
  return {
    text: normalizeJournalContent(`${row.title ?? ''} ${row.summary ?? ''}`),
    period: resolvedPeriod(row),
    identityKeys: provenanceKeys(meta(row), row.id),
  };
}

/**
 * One fact, two copies by text: identical substantial text, or a
 * near-duplicate paraphrase in an agreeing period. Exact text with one
 * ungrounded side still merges when substantial (the timeline repair's
 * grounded + recording-dated twin rule). Shared provenance identity is
 * checked separately against a global key set, since it holds across
 * periods.
 */
function sameTextFact(a: Fact, b: Fact): boolean {
  if (!a.text || !b.text) return false;
  if (a.text === b.text) {
    if (periodsAgree(a.period, b.period)) return true;
    return a.text.length >= 24 && (!a.period || !b.period);
  }
  return periodsAgree(a.period, b.period) && nearDuplicateText(a.text, b.text);
}

/**
 * Facts bucketed for comparison: fine-period facts by their month, coarse
 * or ungrounded facts in an always-checked list. A coarse candidate can
 * agree with fine facts in any month of its span, so it checks everything.
 * This keeps the merge off the O(journal × events) near-duplicate path on
 * a hot endpoint.
 */
class FactIndex {
  private byMonth = new Map<string, Fact[]>();
  private always: Fact[] = [];
  private all: Fact[] = [];
  readonly identityKeys = new Set<string>();

  add(fact: Fact): void {
    this.all.push(fact);
    for (const key of fact.identityKeys) this.identityKeys.add(key);
    if (!fact.period || fact.period.coarse) {
      this.always.push(fact);
    } else {
      const month = fact.period.start.slice(0, 7);
      this.byMonth.set(month, [...(this.byMonth.get(month) ?? []), fact]);
    }
  }

  hasDuplicateOf(candidate: Fact): boolean {
    for (const key of candidate.identityKeys) {
      if (this.identityKeys.has(key)) return true;
    }
    const comparable =
      !candidate.period || candidate.period.coarse
        ? this.all
        : [...this.always, ...(this.byMonth.get(candidate.period.start.slice(0, 7)) ?? [])];
    return comparable.some((fact) => sameTextFact(candidate, fact));
  }
}

// ── journal row → Event shape ───────────────────────────────────────────────

function deriveTitle(row: JournalMomentRow, m: Record<string, unknown>): string {
  const metaTitle = typeof m.title === 'string' ? m.title.trim() : '';
  if (metaTitle) return metaTitle;
  const summary = (row.summary ?? '').trim();
  if (summary && summary.length <= 120) return summary;
  const text = (row.content ?? summary).trim().replace(/\s+/g, ' ');
  const sentence = /^[^.!?]+[.!?]?/.exec(text)?.[0]?.trim() ?? text;
  if (sentence.length <= 90) return sentence;
  const cut = sentence.slice(0, 90);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function isoStart(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return `${trimmed}T00:00:00.000Z`;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : null;
}

export function journalRowToMomentEvent(row: JournalMomentRow): JournalMomentEvent {
  const m = meta(row);
  const content = (row.content ?? '').trim();
  const summaryText = (row.summary ?? '').trim();
  const precisionRaw =
    row.time_precision ??
    (typeof m.time_precision === 'string'
      ? m.time_precision
      : typeof m.temporal_precision === 'string'
        ? m.temporal_precision
        : null);
  const metaConfidence = typeof m.confidence === 'number' ? m.confidence : null;
  const confidence = clamp01(
    metaConfidence ?? (typeof row.time_confidence === 'number' ? row.time_confidence : 0.8),
  );
  const type =
    (typeof m.event_type === 'string' && m.event_type.trim()) ||
    (typeof m.type === 'string' && m.type.trim()) ||
    'moment';
  const createdAt = row.created_at ?? isoStart(row.date) ?? new Date(0).toISOString();

  return {
    // Prefixed so no consumer mistakes this for a resolved_events row id;
    // the bare journal id rides in metadata.journal_entry_id.
    id: `journal:${row.id}`,
    title: deriveTitle(row, m),
    summary: content || summaryText || null,
    type,
    start_time: isoStart(row.date),
    end_time: isoStart(row.end_time),
    temporal_precision: precisionRaw === 'day' ? 'date' : (precisionRaw ?? 'date'),
    temporal_status: typeof m.temporal_status === 'string' ? m.temporal_status : null,
    confidence,
    // Journal metadata links people by name and/or character id ("Me" is
    // the user, not a co-participant). Ids are resolved to names by the
    // caller, which owns entity lookup; names pass through untouched.
    people: unionStrings(
      strArray(m.character_names),
      strArray(m.people),
      strArray(m.character_ids),
    ).filter((name) => name.toLowerCase() !== 'me'),
    locations: unionStrings(
      strArray(m.location_names),
      strArray(m.locations),
      strArray(m.location_ids),
    ),
    activities: unionStrings(strArray(m.activity_names), strArray(m.activities)),
    tags: strArray(row.tags),
    source_count: 1,
    created_at: createdAt,
    updated_at: row.updated_at ?? createdAt,
    metadata: {
      ...m,
      created_via: 'journal_entry',
      source: 'journal_entry',
      journal_entry_id: row.id,
    },
  };
}

/** Dated, live journal rows that can surface as moments. */
export function isJournalMomentRow(row: JournalMomentRow): boolean {
  if (!row.id) return false;
  if (!dayOf(row.date)) return false;
  if (!(row.content ?? '').trim() && !(row.summary ?? '').trim()) return false;
  const m = meta(row);
  if (isSoftArchived(m)) return false;
  // Display surfaces hide review-pending rows (reviewableRecord policy);
  // the timeline does the same, so Moments and timeline counts agree.
  if (isReviewPending(m)) return false;
  return true;
}

function keeperRank(row: JournalMomentRow): number {
  const confidence = typeof row.time_confidence === 'number' ? row.time_confidence : 0.5;
  return confidence * 1000 + Math.min((row.content ?? '').length, 500) / 500;
}

/**
 * Merge journal moments into the resolved events for display.
 *
 * `resolvedEvents` are returned as-is (extra fields preserved);
 * `options.dedupeAgainst` adds resolved rows that are withheld from the
 * response (quarantined, user-archived, soft-archived duplicates) purely
 * as dedupe blockers. Result is sorted newest-first, undated last —
 * the order GET /events already promised.
 */
export function mergeJournalMoments<T extends ResolvedMomentLike>(
  resolvedEvents: T[],
  journalRows: JournalMomentRow[],
  options: { dedupeAgainst?: ResolvedMomentLike[] } = {},
): Array<T | JournalMomentEvent> {
  const blockers = new FactIndex();
  for (const event of resolvedEvents) blockers.add(resolvedFact(event));
  for (const event of options.dedupeAgainst ?? []) blockers.add(resolvedFact(event));

  // Within-journal dedupe: keep the strongest copy of each fact.
  const candidates = journalRows
    .filter(isJournalMomentRow)
    .sort((a, b) => {
      const byRank = keeperRank(b) - keeperRank(a);
      if (byRank !== 0) return byRank;
      const byCreated = String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
      if (byCreated !== 0) return byCreated;
      return a.id.localeCompare(b.id);
    });

  const kept = new FactIndex();
  const moments: JournalMomentEvent[] = [];
  for (const row of candidates) {
    const fact = journalFact(row);
    if (blockers.hasDuplicateOf(fact)) continue;
    if (kept.hasDuplicateOf(fact)) continue;
    kept.add(fact);
    moments.push(journalRowToMomentEvent(row));
  }

  const merged: Array<T | JournalMomentEvent> = [...resolvedEvents, ...moments];
  const startMs = (event: T | JournalMomentEvent): number => {
    const ms = Date.parse(event.start_time ?? '');
    return Number.isFinite(ms) ? ms : -Infinity;
  };
  merged.sort((a, b) => {
    const byStart = startMs(b) - startMs(a);
    if (byStart !== 0) return byStart;
    const byCreated = String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
    if (byCreated !== 0) return byCreated;
    return a.id.localeCompare(b.id);
  });
  return merged;
}
