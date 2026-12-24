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
 *
 * Round 10: live Moments showed each dated fact twice (7 = 3 dated × 2 +
 * 1 undated) while the timeline showed the canonical 3 + 1. The twins are
 * paraphrase / recording-dated copies: one copy carries the occurrence
 * date, the other was re-filed on the recording day. They survived here
 * because (a) a recording copy's stored day was treated as a grounded
 * fine-day period (approximate/unknown precision, low time confidence,
 * recording_fallback provenance, and explicit textual dates contradicting
 * the stored day were all ignored), so periods never agreed; (b) the
 * paraphrase rule required agreeing periods even for an ungrounded copy;
 * (c) month bucketing then never even compared a Dec-2026 recording copy
 * against its Mar-2025 occurrence copy; and (d) comparing only the
 * concatenated summary+content / title+summary text diluted token
 * containment below the near-duplicate threshold. Ungrounded copies now
 * carry no period, paraphrases merge against them, text variants are
 * compared pairwise, and the grounded copy is always the keeper.
 */

import { extractTextualDateClaims } from '../chronologyAuthority/temporalContradiction';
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
  temporal_confidence?: number | null;
  confidence?: number | null;
  temporal_source?: string | null;
  source_count?: number | null;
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

function effectivePrecision(
  columnPrecision: string | null | undefined,
  m: Record<string, unknown>,
): string | null {
  if (columnPrecision) return columnPrecision;
  if (typeof m.time_precision === 'string') return m.time_precision;
  if (typeof m.temporal_precision === 'string') return m.temporal_precision;
  return null;
}

const MONTH_YEAR_CLAIM_RE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+((?:19|20)\d{2})\b/gi;
const MONTH_NUMBER: Record<string, string> = {
  january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
  july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
};

/**
 * The text itself names when the fact happened and it is not the stored
 * day ("started at Harbor Clinic on March 3, 2025" stored 2026-12-22, the
 * re-filing/recording day; "moved in June 2025" stored Dec 2026). The
 * stored day is then a recording date, not an occurrence claim — the copy
 * is ungrounded for dedupe. Only a single distinct claim counts: text
 * naming several dates is narrating, not dating itself.
 */
function textualDateContradictsStoredDay(rawTexts: string[], storedDay: string | null): boolean {
  if (!storedDay) return false;
  const text = rawTexts.join('\n');
  const hints = new Set(
    extractTextualDateClaims(text).dayHints.map(
      (h) => `${h.year}-${String(h.month).padStart(2, '0')}-${String(h.day).padStart(2, '0')}`,
    ),
  );
  if (hints.size === 1) return [...hints][0] !== storedDay;
  if (hints.size > 1) return false;
  const monthYears = new Set<string>();
  for (const match of text.matchAll(MONTH_YEAR_CLAIM_RE)) {
    monthYears.add(`${match[2]}-${MONTH_NUMBER[match[1]!.toLowerCase()]}`);
  }
  return monthYears.size === 1 && [...monthYears][0] !== storedDay.slice(0, 7);
}

function lowConfidence(...values: unknown[]): boolean {
  return values.some((v) => typeof v === 'number' && v < 0.3);
}

/**
 * A copy with no grounded occurrence claim (mirrors the dedupe repair's
 * recording-dated rule and the timeline projector's ungrounded rule):
 * approximate/unknown precision, low time confidence, explicit
 * recording_fallback provenance, or text that dates the fact to a
 * different day than the stored one. Its stored day is when it was
 * recorded/re-filed, so it must not veto a merge with the grounded copy.
 */
function journalPeriod(row: JournalMomentRow, rawTexts: string[]): Period {
  const m = meta(row);
  const metaDay = metadataCalendarDay(m);
  const precision = effectivePrecision(row.time_precision, m);
  const storedDay = dayOf(row.date);
  // Metadata names the calendar day the writer meant; the stored timestamp
  // may be a recording/placeholder day (same rule as the dedupe repair).
  // A metadata day also grounds an otherwise approximate copy.
  if (metaDay && metaDay !== storedDay) return periodOf(metaDay, 'day');
  if (metaDay) return periodOf(metaDay, precision === 'day' ? 'date' : precision);
  if (
    precision === 'approximate' ||
    precision === 'unknown' ||
    lowConfidence(row.time_confidence, m.time_confidence) ||
    m.temporal_source === 'recording_fallback' ||
    m.temporalSource === 'recording_fallback' ||
    textualDateContradictsStoredDay(rawTexts, storedDay)
  ) {
    return null;
  }
  return periodOf(storedDay, precision === 'day' ? 'date' : precision);
}

function resolvedPeriod(row: ResolvedMomentLike, rawTexts: string[]): Period {
  const m = meta(row);
  const metaDay = metadataCalendarDay(m);
  const precision = effectivePrecision(row.temporal_precision, m);
  const storedDay = dayOf(row.start_time);
  if (metaDay && metaDay !== storedDay) return periodOf(metaDay, 'day');
  if (metaDay) return periodOf(metaDay, precision);
  // temporal_source defaults to recording_fallback at the schema level on
  // resolved_events even for genuine extracted dates, so that tag alone
  // does not unground a resolved copy — it needs a corroborating signal
  // (stored on its creation day, weak precision/confidence, or text that
  // dates the fact elsewhere).
  const recordingFallback =
    row.temporal_source === 'recording_fallback' || m.temporal_source === 'recording_fallback';
  if (
    precision === 'approximate' ||
    precision === 'unknown' ||
    lowConfidence(row.temporal_confidence, m.temporal_confidence) ||
    (recordingFallback && storedDay !== null && storedDay === dayOf(row.created_at)) ||
    textualDateContradictsStoredDay(rawTexts, storedDay)
  ) {
    return null;
  }
  return periodOf(storedDay, precision);
}

// ── duplicate identity ──────────────────────────────────────────────────────

type FactOwnerKind = 'resolved' | 'withheld' | 'journal';

type Fact = {
  /**
   * Normalized comparison text variants (content, summary, combined /
   * summary, title, combined). Comparing only the concatenation dilutes
   * token containment when each copy carries its own extra title/summary
   * wording, dropping true paraphrases below the near-duplicate bar.
   */
  texts: string[];
  /** Significant-token set per text variant, computed once per fact. */
  tokenSets: Array<Set<string>>;
  period: Period;
  /** Stored day falls inside the period (display date is the fact date). */
  storedDayInPeriod: boolean;
  /** User-authored/corrected copy: never displaced by a journal twin. */
  protectedKeeper: boolean;
  ownerKind: FactOwnerKind;
  ownerId: string;
  /** Stable provenance keys: same key = same fact, whatever the wording. */
  identityKeys: Set<string>;
};

function textVariants(...parts: Array<string | null | undefined>): string[] {
  const present = parts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
  const variants = [...present, present.join(' ')].map((p) => normalizeJournalContent(p));
  return [...new Set(variants.filter((v) => v.length > 0))];
}

function storedDayInPeriod(storedDay: string | null, period: Period): boolean {
  return Boolean(storedDay && period && period.start <= storedDay && storedDay <= period.end);
}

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
  const rawTexts = [row.content ?? '', row.summary ?? ''];
  const period = journalPeriod(row, rawTexts);
  const texts = textVariants(row.content, row.summary);
  return {
    texts,
    tokenSets: texts.map(significantTokens),
    period,
    storedDayInPeriod: storedDayInPeriod(dayOf(row.date), period),
    protectedKeeper: false,
    ownerKind: 'journal',
    ownerId: row.id,
    identityKeys: provenanceKeys(meta(row), row.id),
  };
}

function resolvedFact(row: ResolvedMomentLike, ownerKind: FactOwnerKind = 'resolved'): Fact {
  const m = meta(row);
  const rawTexts = [row.title ?? '', row.summary ?? ''];
  const period = resolvedPeriod(row, rawTexts);
  const texts = textVariants(row.summary, row.title);
  return {
    texts,
    tokenSets: texts.map(significantTokens),
    period,
    storedDayInPeriod: storedDayInPeriod(dayOf(row.start_time), period),
    protectedKeeper:
      m.created_via === 'user_posted' ||
      row.temporal_source === 'user_corrected' ||
      row.temporal_source === 'user_stated',
    ownerKind,
    ownerId: row.id,
    identityKeys: provenanceKeys(m, row.id),
  };
}

const SHORT_TOKEN_STOP = new Set([
  'the', 'and', 'with', 'from', 'that', 'this', 'into', 'about', 'after', 'before',
  'during', 'their', 'there', 'would', 'could', 'should', 'have', 'been', 'were',
  'will', 'just', 'also', 'then', 'than', 'them', 'they', 'your', 'yours', 'mine', 'ours',
]);

function significantTokens(text: string): Set<string> {
  return new Set(text.split(' ').filter((w) => w.length >= 4 && !SHORT_TOKEN_STOP.has(w)));
}

/**
 * Near-duplicate paraphrase: the dedupe repair's threshold (≥4 shared
 * significant tokens covering ≥60% of the smaller side), plus the
 * short-fact case that threshold cannot see — a 3-token summary ("Marcus
 * graduated Vanguard") fully contained in its twin. A 3-token subset is
 * exact containment, not a loosened ratio: partial 3-of-5 overlaps
 * (distinct events sharing person/place) still stay apart.
 */
function nearDuplicateMomentTokens(A: Set<string>, B: Set<string>): boolean {
  const smaller = Math.min(A.size, B.size);
  if (smaller < 3) return false;
  const [small, large] = A.size <= B.size ? [A, B] : [B, A];
  let overlap = 0;
  for (const token of small) if (large.has(token)) overlap += 1;
  if (smaller === 3) return overlap === 3;
  return overlap >= 4 && overlap / smaller >= 0.6;
}

/**
 * One fact, two copies by text: identical text, or a near-duplicate
 * paraphrase, in an agreeing period — or with one ungrounded side, whose
 * stored day is a recording date and cannot veto the merge (the timeline
 * repair's grounded + recording-dated twin rule, extended to paraphrases:
 * extraction rewords the re-filed copy, so exact-text-only left it live).
 * Two grounded copies on distinct fine days never merge, so recurring
 * same-text moments stay separate. Shared provenance identity is checked
 * separately, since it holds across periods.
 */
function sameTextFact(a: Fact, b: Fact): boolean {
  const agree = periodsAgree(a.period, b.period);
  const oneUngrounded = !a.period || !b.period;
  if (!agree && !oneUngrounded) return false;
  for (let i = 0; i < a.texts.length; i += 1) {
    for (let j = 0; j < b.texts.length; j += 1) {
      const aText = a.texts[i]!;
      const bText = b.texts[j]!;
      if (aText === bText) {
        if (agree || aText.length >= 24) return true;
        continue;
      }
      if (nearDuplicateMomentTokens(a.tokenSets[i]!, b.tokenSets[j]!)) {
        // Across an ungrounded recording date, require substantial text so
        // a short generic phrase cannot swallow a distinct moment.
        if (agree || Math.min(aText.length, bText.length) >= 20) return true;
      }
    }
  }
  return false;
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
  private identityOwners = new Map<string, Fact>();

  add(fact: Fact): void {
    this.all.push(fact);
    for (const key of fact.identityKeys) {
      if (!this.identityOwners.has(key)) this.identityOwners.set(key, fact);
    }
    if (!fact.period || fact.period.coarse) {
      this.always.push(fact);
    } else {
      const month = fact.period.start.slice(0, 7);
      this.byMonth.set(month, [...(this.byMonth.get(month) ?? []), fact]);
    }
  }

  /** The indexed fact this candidate duplicates, by provenance or text. */
  findDuplicateOf(candidate: Fact): Fact | undefined {
    for (const key of candidate.identityKeys) {
      const owner = this.identityOwners.get(key);
      if (owner) return owner;
    }
    // Ungrounded/coarse facts sit in `always`, so a grounded candidate
    // still meets a recording-dated twin from another month, and an
    // ungrounded candidate checks everything.
    const comparable =
      !candidate.period || candidate.period.coarse
        ? this.all
        : [...this.always, ...(this.byMonth.get(candidate.period.start.slice(0, 7)) ?? [])];
    return comparable.find((fact) => sameTextFact(candidate, fact));
  }

  hasDuplicateOf(candidate: Fact): boolean {
    return this.findDuplicateOf(candidate) !== undefined;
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

/**
 * Keeper preference, strongest first: a grounded copy whose stored day is
 * the fact date beats a grounded copy stored on a placeholder/recording
 * day (metadata-dated), which beats an ungrounded recording copy — however
 * confident or long the recording copy is, keeping it would leave the
 * moment dated by when it was re-filed. Confidence/length break ties
 * within a tier.
 */
function keeperTier(fact: Fact): number {
  if (!fact.period) return 0;
  return fact.storedDayInPeriod ? 2 : 1;
}

function journalKeeperRank(row: JournalMomentRow, fact: Fact): number {
  const confidence = typeof row.time_confidence === 'number' ? row.time_confidence : 0.5;
  return keeperTier(fact) * 10_000 + confidence * 1000 + Math.min((row.content ?? '').length, 500) / 500;
}

function resolvedKeeperRank(row: ResolvedMomentLike, fact: Fact): number {
  const m = meta(row);
  const confidence =
    typeof row.temporal_confidence === 'number'
      ? row.temporal_confidence
      : typeof row.confidence === 'number'
        ? row.confidence
        : typeof m.confidence === 'number'
          ? m.confidence
          : 0.5;
  const textLength = (row.summary ?? '').length + (row.title ?? '').length;
  return (
    (fact.protectedKeeper ? 100_000 : 0) +
    keeperTier(fact) * 10_000 +
    confidence * 1000 +
    Math.min(typeof row.source_count === 'number' ? row.source_count : 0, 10) * 10 +
    Math.min(textLength, 500) / 500
  );
}

/**
 * Merge journal moments into the resolved events for display.
 *
 * Resolved events are returned as-is (extra fields preserved), except
 * duplicate copies of one fact collapse to the strongest keeper — a
 * grounded copy over a recording-dated/undated paraphrase twin — exactly
 * as journal copies do; otherwise a resolved-side twin pair would keep
 * Moments at twice the timeline's canonical count. A grounded journal
 * copy likewise displaces an ungrounded resolved twin (never a
 * user-posted/corrected one), so the surviving moment carries the
 * occurrence date, not the recording date.
 *
 * `options.dedupeAgainst` adds resolved rows that are withheld from the
 * response (quarantined, user-archived, soft-archived duplicates) purely
 * as dedupe blockers: a journal twin of a withheld row never resurfaces,
 * grounded or not. Result is sorted newest-first, undated last — the
 * order GET /events already promised.
 */
export function mergeJournalMoments<T extends ResolvedMomentLike>(
  resolvedEvents: T[],
  journalRows: JournalMomentRow[],
  options: { dedupeAgainst?: ResolvedMomentLike[] } = {},
): Array<T | JournalMomentEvent> {
  // Dedupe resolved copies among themselves, strongest keeper first.
  const resolvedEntries = resolvedEvents.map((event, index) => {
    const fact = resolvedFact(event);
    return { event, fact, index, rank: resolvedKeeperRank(event, fact) };
  });
  const keptResolvedIndex = new FactIndex();
  const keptResolved: typeof resolvedEntries = [];
  for (const entry of [...resolvedEntries].sort((a, b) => b.rank - a.rank || a.index - b.index)) {
    if (keptResolvedIndex.hasDuplicateOf(entry.fact)) continue;
    keptResolvedIndex.add(entry.fact);
    keptResolved.push(entry);
  }
  keptResolved.sort((a, b) => a.index - b.index);

  const withheldIndex = new FactIndex();
  for (const event of options.dedupeAgainst ?? []) withheldIndex.add(resolvedFact(event, 'withheld'));

  let resolvedIndex = keptResolvedIndex;
  const rebuildResolvedIndex = () => {
    resolvedIndex = new FactIndex();
    for (const entry of keptResolved) resolvedIndex.add(entry.fact);
  };

  // Within-journal dedupe: keep the strongest copy of each fact.
  const candidates = journalRows
    .filter(isJournalMomentRow)
    .map((row) => {
      const fact = journalFact(row);
      return { row, fact, rank: journalKeeperRank(row, fact) };
    })
    .sort((a, b) => {
      const byRank = b.rank - a.rank;
      if (byRank !== 0) return byRank;
      const byCreated = String(a.row.created_at ?? '').localeCompare(String(b.row.created_at ?? ''));
      if (byCreated !== 0) return byCreated;
      return a.row.id.localeCompare(b.row.id);
    });

  const kept = new FactIndex();
  const moments: JournalMomentEvent[] = [];
  for (const { row, fact } of candidates) {
    if (withheldIndex.hasDuplicateOf(fact)) continue;
    const resolvedTwin = resolvedIndex.findDuplicateOf(fact);
    if (resolvedTwin) {
      const displaces =
        fact.period !== null && resolvedTwin.period === null && !resolvedTwin.protectedKeeper;
      if (!displaces) continue;
      const at = keptResolved.findIndex((entry) => entry.fact === resolvedTwin);
      if (at >= 0) keptResolved.splice(at, 1);
      rebuildResolvedIndex();
    }
    if (kept.hasDuplicateOf(fact)) continue;
    kept.add(fact);
    moments.push(journalRowToMomentEvent(row));
  }

  const merged: Array<T | JournalMomentEvent> = [
    ...keptResolved.map((entry) => entry.event),
    ...moments,
  ];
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
