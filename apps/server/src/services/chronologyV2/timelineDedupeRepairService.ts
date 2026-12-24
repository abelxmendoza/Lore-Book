/**
 * Timeline duplicate / precision / planned repair (round 4, slice A).
 *
 * Root cause this repairs: read-time dedupe (canonicalTimelineProjector) and
 * write-time content keys (semanticConversion, journalBackfillService) stop
 * NEW duplicates, but rows written before those guards — re-filing the same
 * facts created new extracted_units, so the same fact journaled twice under
 * different row ids, and extraction likewise produced duplicate
 * resolved_events — stay duplicated in the tables forever. Every surface
 * that does not run the projector (chronology_index counts, subject
 * compiler, search) still sees both copies.
 *
 * This service is the idempotent, owner-scoped repair:
 *   1. (optional) journal backfill from extracted_units — this is what
 *      journals a THOUGHT-typed dated plan ("decided to run a marathon in
 *      October 2027") that pre-round-3 backfill never selected.
 *   2. Date-precision repair: a month/year-precision fact must be stored at
 *      the UTC period start with the period end, and the precision column
 *      must agree with metadata. Writers that stored local-midnight or a
 *      placeholder day produced the "around May" (June 1 UTC read in
 *      Pacific) / Mar 3 → Mar 2 wobble. Metadata's calendar date
 *      (event_date / occurred_at, a YYYY-MM-DD string) is authoritative
 *      over the stored timestamp when they disagree.
 *   3. Planned repair: future-dated journal rows with decision/intent cues
 *      (or THOUGHT/DECISION unit provenance) that predate planned metadata
 *      get metadata.planned + occurrence_status='planned' + planned tags.
 *   4. Content-key dedupe merge for journal_entries and resolved_events:
 *      same normalized text + same/overlapping grounded period is one fact.
 *      The keeper absorbs the provenance union (extracted unit / message /
 *      utterance / session ids, tags, people/locations/activities); losers
 *      are soft-archived via metadata {archived, merged_into, ...} and are
 *      NEVER hard-deleted. Readers exclude soft-archived rows via
 *      isSoftArchived (reviewableRecord).
 *
 * Idempotent: archived rows are excluded from grouping, precision/planned
 * patches only fire when the stored value disagrees, and keeper provenance
 * unions include prior merges — a second run plans zero patches.
 */

import { logger } from '../../logger';
import { isReviewPending, isSoftArchived } from '../reviewableRecord';
import { supabaseAdmin } from '../supabaseClient';
import {
  endOfPeriodIso,
  normalizeJournalContent,
} from '../conversationCentered/semanticConversion';

export type JournalRepairRow = {
  id: string;
  content: string;
  date: string | null;
  end_time?: string | null;
  time_precision?: string | null;
  time_confidence?: number | null;
  tags?: string[] | null;
  source?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ResolvedRepairRow = {
  id: string;
  title: string;
  summary?: string | null;
  start_time: string | null;
  end_time?: string | null;
  temporal_precision?: string | null;
  temporal_confidence?: number | null;
  confidence?: number | null;
  tags?: string[] | null;
  people?: string[] | null;
  locations?: string[] | null;
  activities?: string[] | null;
  source_fingerprint?: string | null;
  source_message_id?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type TimelineEventRepairRow = {
  id: string; title: string; description?: string | null;
  event_date?: string | null; occurred_at?: string | null;
  confidence?: number | null; tags?: string[] | null;
  source_id?: string | null; created_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type RowPatch = Record<string, unknown>;

export type DedupeGroupPlan = {
  keeperId: string;
  loserIds: string[];
};

export type TimelineRepairSummary = {
  dryRun: boolean;
  journalScanned: number;
  resolvedScanned: number;
  journalDuplicateGroups: number;
  journalArchived: number;
  resolvedDuplicateGroups: number;
  resolvedArchived: number;
  precisionRepaired: number;
  plannedRepaired: number;
  chronologyIndexSynced: number;
  timelineEventsScanned: number;
  timelineEventsArchived: number;
  timelineDuplicateGroups: number;
  journalBackfill: unknown | null;
  journalBackfillError: string | null;
  groups: { journal: DedupeGroupPlan[]; resolved: DedupeGroupPlan[]; timelineEvents: DedupeGroupPlan[] };
};

export type TimelineRepairStore = {
  loadJournal: (userId: string) => Promise<JournalRepairRow[]>;
  loadResolved: (userId: string) => Promise<ResolvedRepairRow[]>;
  loadTimelineEvents?: (userId: string) => Promise<TimelineEventRepairRow[]>;
  updateTimelineEvent?: (userId: string, id: string, patch: RowPatch) => Promise<void>;
  updateJournal: (userId: string, id: string, patch: RowPatch) => Promise<void>;
  updateResolved: (userId: string, id: string, patch: RowPatch) => Promise<void>;
  upsertChronologyIndex: (rows: RowPatch[]) => Promise<void>;
  backfillJournal?: (userId: string) => Promise<unknown>;
};

export type TimelineRepairOptions = {
  dryRun?: boolean;
  /** Run journal backfill first (THOUGHT planned marathon repair). Default true. */
  includeJournalBackfill?: boolean;
  now?: Date;
  store?: Partial<TimelineRepairStore>;
};

// ── shared helpers ──────────────────────────────────────────────────────────

function meta(row: { metadata?: Record<string, unknown> | null }): Record<string, unknown> {
  return row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v) : [];
}

function unionStrings(...lists: Array<readonly string[] | undefined | null>): string[] {
  return [...new Set(lists.flatMap((l) => [...(l ?? [])]))];
}

const PLANNED_CUES =
  /\b(decided|decision|plan(?:ning|ned|s)? to|intend|going to|gonna|will|goal|aim(?:ing)? to|scheduled to|signed up to)\b/i;

/** Calendar date (YYYY-MM-DD) carried in metadata, if any. */
function metadataCalendarDate(m: Record<string, unknown>): string | null {
  for (const key of ['event_date', 'occurred_at', 'occurredAt', 'occurrence_date']) {
    const value = m[key];
    if (typeof value === 'string') {
      const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
      if (match) return match[1];
    }
  }
  return null;
}

function claimedPrecision(
  columnPrecision: string | null | undefined,
  m: Record<string, unknown>,
): string | null {
  const fromMeta =
    typeof m.time_precision === 'string'
      ? m.time_precision
      : typeof m.temporal_precision === 'string'
        ? m.temporal_precision
        : null;
  // Round 8 residual labels: a metadata day/date claim also beats a column
  // that drifted to exact/time_of_day (same writer-intent rule as month/year).
  if (
    fromMeta &&
    (fromMeta === 'day' || fromMeta === 'date') &&
    (columnPrecision === 'exact' || columnPrecision === 'time_of_day')
  ) {
    return 'day';
  }
  // Metadata is the writer's stated intent; the column is what drifted.
  // Prefer a coarse metadata claim over a finer column (month vs day), and
  // any metadata claim over a missing/approximate column.
  if (fromMeta && (fromMeta === 'month' || fromMeta === 'year')) return fromMeta;
  if (columnPrecision && columnPrecision !== 'approximate' && columnPrecision !== 'unknown') {
    return columnPrecision;
  }
  return fromMeta ?? columnPrecision ?? null;
}

type PrecisionRepair = {
  startIso: string;
  endIso: string | null;
  /** Column value: journal/chronology check constraint allows day, not date. */
  columnPrecision: string;
  /** Metadata value: temporal vocabulary uses date for day precision. */
  metadataPrecision: string;
  calendarDate: string;
};

/**
 * Decide the honest stored form for a dated row, or null when already right.
 * Month/year: UTC period start + period end. Day/date: UTC midnight of the
 * metadata calendar date (stored local-midnight timestamps shift the day
 * for UTC readers — Mar 3 Pacific midnight is Mar 3 08:00Z, and a UTC
 * midnight read in Pacific is Mar 2). Exact/time_of_day rows are real
 * timestamps and are never snapped.
 */
export function planPrecisionRepair(input: {
  storedStart: string | null;
  storedEnd?: string | null;
  columnPrecision?: string | null;
  metadata?: Record<string, unknown> | null;
}): PrecisionRepair | null {
  const { storedStart } = input;
  if (!storedStart) return null;
  const m = input.metadata ?? {};
  let precision = claimedPrecision(input.columnPrecision, m);
  // Round 8 residual labels: exact/time_of_day stored as a bare calendar
  // date or a naive (timezone-less) midnight is a date, not a clock time —
  // same schema-default shape as the UTC-midnight case below.
  if ((precision === 'exact' || precision === 'time_of_day') && /^\d{4}-\d{2}-\d{2}$/.test(storedStart)) {
    return {
      startIso: `${storedStart}T00:00:00.000Z`,
      endIso: input.storedEnd ?? null,
      columnPrecision: 'day',
      metadataPrecision: 'date',
      calendarDate: storedStart,
    };
  }
  if ((precision === 'exact' || precision === 'time_of_day') && /T00:00:00(\.\d+)?$/.test(storedStart)) {
    const naiveDay = storedStart.slice(0, 10);
    return {
      startIso: `${naiveDay}T00:00:00.000Z`,
      endIso: input.storedEnd ?? null,
      columnPrecision: 'day',
      metadataPrecision: 'date',
      calendarDate: naiveDay,
    };
  }
  if (precision === 'exact' || precision === 'time_of_day') {
    // Schema-default exact at UTC midnight is a calendar date, not a clock
    // time (Mar 3 stored, Mar 2 labeled). Snap to day precision.
    if (/T00:00:00(\.\d+)?(Z|\+00:00)$/.test(storedStart) && metadataCalendarDate(m)) precision='day';
    else if (/T00:00:00(\.\d+)?(Z|\+00:00)$/.test(storedStart)) {
      return {startIso:`${storedStart.slice(0,10)}T00:00:00.000Z`,endIso:input.storedEnd??null,columnPrecision:'day',metadataPrecision:'date',calendarDate:storedStart.slice(0,10)};
    } else return null;
  }
  const metaDate = metadataCalendarDate(m);
  // Round 6: metadata names the calendar day but precision drifted to
  // approximate/unknown/missing (refile copy stored at recording date).
  // The metadata day is authoritative; snap to it as day precision.
  if ((!precision || precision === 'approximate' || precision === 'unknown') && metaDate) {
    precision = 'day';
  }
  if (!precision) return null;
  const storedDay = storedStart.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(storedDay)) return null;

  if (precision === 'month' || precision === 'year') {
    const anchor = metaDate ?? storedDay;
    const periodStart =
      precision === 'month' ? `${anchor.slice(0, 7)}-01` : `${anchor.slice(0, 4)}-01-01`;
    const periodEnd = endOfPeriodIso(periodStart, precision);
    const startIso = `${periodStart}T00:00:00.000Z`;
    const endIso = periodEnd ? `${periodEnd}T23:59:59.999Z` : null;
    const alreadyRight =
      storedStart === startIso &&
      (input.columnPrecision ?? null) === precision &&
      (endIso === null || (input.storedEnd ?? null) === endIso) &&
      (!metaDate || metaDate === periodStart);
    if (alreadyRight) return null;
    return {
      startIso,
      endIso,
      columnPrecision: precision,
      metadataPrecision: precision,
      calendarDate: periodStart,
    };
  }

  if (precision === 'day' || precision === 'date') {
    // Only snap when metadata names the calendar day; without it the stored
    // timestamp may be a real time-of-day we must not flatten.
    if (!metaDate && (input.columnPrecision === 'exact' || input.columnPrecision === 'time_of_day')) {
      // Writer claimed day/date in metadata but the column drifted to exact
      // and no calendar-date field survived: the stored day is the honest
      // label, so repair the label instead of leaving exact on a date fact.
      return {
        startIso: `${storedDay}T00:00:00.000Z`,
        endIso: input.storedEnd ?? null,
        columnPrecision: 'day',
        metadataPrecision: 'date',
        calendarDate: storedDay,
      };
    }
    if (!metaDate) return null;
    const startIso = `${metaDate}T00:00:00.000Z`;
    const columnOk = input.columnPrecision === 'day' || input.columnPrecision === 'date';
    if (storedStart === startIso && columnOk) return null;
    return {
      startIso,
      endIso: input.storedEnd ?? null,
      columnPrecision: 'day',
      metadataPrecision: 'date',
      calendarDate: metaDate,
    };
  }

  return null;
}

function precisionPatchForJournal(row: JournalRepairRow): RowPatch | null {
  const repair = planPrecisionRepair({
    storedStart: row.date,
    storedEnd: row.end_time,
    columnPrecision: row.time_precision,
    metadata: meta(row),
  });
  if (!repair) return null;
  const m = { ...meta(row) };
  m.time_precision = repair.metadataPrecision;
  if ('event_date' in m) m.event_date = repair.calendarDate;
  if ('occurred_at' in m) m.occurred_at = repair.calendarDate;
  if (repair.endIso && ('occurred_end' in m || repair.columnPrecision !== 'day')) {
    m.occurred_end = repair.endIso.slice(0, 10);
  }
  m.precision_repaired_at = new Date().toISOString();
  return {
    date: repair.startIso,
    timestamp: repair.startIso,
    end_time: repair.endIso,
    time_precision: repair.columnPrecision,
    metadata: m,
  };
}

function precisionPatchForResolved(row: ResolvedRepairRow): RowPatch | null {
  const repair = planPrecisionRepair({
    storedStart: row.start_time,
    storedEnd: row.end_time,
    columnPrecision: row.temporal_precision,
    metadata: meta(row),
  });
  if (!repair) return null;
  const m = { ...meta(row) };
  m.temporal_precision = repair.metadataPrecision;
  m.time_precision = repair.metadataPrecision;
  if ('event_date' in m) m.event_date = repair.calendarDate;
  if ('occurred_at' in m) m.occurred_at = repair.calendarDate;
  m.precision_repaired_at = new Date().toISOString();
  return {
    start_time: repair.startIso,
    end_time: repair.endIso,
    temporal_precision: repair.metadataPrecision,
    metadata: m,
  };
}

// ── planned repair ──────────────────────────────────────────────────────────

export function planPlannedRepair(row: JournalRepairRow, now: Date): RowPatch | null {
  if (isSoftArchived(row.metadata)) return null;
  const m = meta(row);
  if (m.planned === true && m.occurrence_status === 'planned') return null;
  if (!row.date) return null;
  const day = row.date.slice(0, 10);
  if (day <= now.toISOString().slice(0, 10)) return null;
  const unitType = typeof m.unit_type === 'string' ? m.unit_type : null;
  const isPlan =
    unitType === 'THOUGHT' || unitType === 'DECISION' || PLANNED_CUES.test(row.content ?? '');
  if (!isPlan) return null;
  return {
    tags: unionStrings(row.tags ?? [], ['decision', 'planned', 'dated-event']),
    metadata: {
      ...m,
      planned: true,
      occurrence_status: 'planned',
      temporal_scope: 'PLANNED',
      planned_repaired_at: now.toISOString(),
    },
  };
}

// ── dedupe grouping ─────────────────────────────────────────────────────────

type Period = { start: string; end: string; coarse: boolean } | null;

function rowPeriod(date: string | null, precision: string | null | undefined): Period {
  if (!date) return null;
  const day = date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  if (precision === 'month') {
    return { start: `${day.slice(0, 7)}-01`, end: endOfPeriodIso(day, 'month') ?? day, coarse: true };
  }
  if (precision === 'year') {
    return { start: `${day.slice(0, 4)}-01-01`, end: `${day.slice(0, 4)}-12-31`, coarse: true };
  }
  return { start: day, end: day, coarse: false };
}

/**
 * Two copies of one fact: same normalized text and periods that agree.
 * Coarse-vs-fine inside the same period merges (month copy + placeholder-day
 * copy); two distinct fine days do not (recurring same-text events stay).
 * Both undated merges only on substantial identical text.
 */
function sameFact(aText: string, a: Period, bText: string, b: Period): boolean {
  if (!aText || aText !== bText) return false;
  if (!a && !b) return aText.length >= 24;
  // One grounded + one ungrounded/recording-dated copy of identical
  // substantial text is one fact (round 6 Harbor twin).
  if (!a || !b) return aText.length >= 24;
  if (a.start === b.start && a.end === b.end) return true;
  const overlaps = a.start <= b.end && b.start <= a.end;
  return overlaps && (a.coarse || b.coarse);
}

/** Extraction paraphrases one fact two ways ("Rosa, 58, called…" vs
 *  "My mother Rosa moved…"): exact-text keys miss, detector says 0 while
 *  timeline shows twins. Same/overlapping period + high token containment
 *  is one fact. */
const STOP=new Set(['the','and','with','from','that','this','into','about','after','before','during','their','there','would','could','should','have','been','were','will','just','also','then','than','them','they','your','yours','mine','ours']);
export function nearDuplicateText(a:string,b:string):boolean{
  const tok=(t:string)=>new Set(t.split(' ').filter(w=>w.length>=4&&!STOP.has(w)));
  const A=tok(a),B=tok(b);
  if(A.size<4||B.size<4) return false;
  const overlap=[...A].filter(w=>B.has(w)).length;
  return overlap>=4 && overlap/Math.min(A.size,B.size)>=0.6;
}
function periodsAgree(a:Period,b:Period):boolean{
  if(!a||!b) return false;
  if(a.start===b.start&&a.end===b.end) return true;
  return a.start<=b.end&&b.start<=a.end&&(a.coarse||b.coarse);
}
function groupDuplicates<T extends { id: string }>(
  rows: T[],
  textOf: (row: T) => string,
  periodOf: (row: T) => Period,
  extraIdentityOf: (row: T) => string | null,
): T[][] {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) && parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  for (const row of rows) parent.set(row.id, row.id);

  const byText = new Map<string, T[]>();
  const byIdentity = new Map<string, T[]>();
  for (const row of rows) {
    const text = textOf(row);
    if (text) byText.set(text, [...(byText.get(text) ?? []), row]);
    const identity = extraIdentityOf(row);
    if (identity) byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), row]);
  }
  // Near-duplicate paraphrases in same period (round 7 live twins).
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
    const a=rows[i]!,b=rows[j]!;
    if(periodsAgree(periodOf(a),periodOf(b))&&nearDuplicateText(textOf(a),textOf(b)))union(a.id,b.id);
  }
  for (const group of byText.values()) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i]!;
        const b = group[j]!;
        if (sameFact(textOf(a), periodOf(a), textOf(b), periodOf(b))) union(a.id, b.id);
      }
    }
  }
  // Stable provenance identity (same extracted unit / same source
  // fingerprint) is the same fact even if wording drifted slightly.
  for (const group of byIdentity.values()) {
    for (let i = 1; i < group.length; i += 1) union(group[0]!.id, group[i]!.id);
  }

  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const root = find(row.id);
    groups.set(root, [...(groups.get(root) ?? []), row]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

function provenanceOf(m: Record<string, unknown>): Record<string, string[]> {
  const prior = (m.merged_provenance ?? {}) as Record<string, unknown>;
  const pick = (keys: string[], priorKey: string): string[] =>
    unionStrings(
      keys.flatMap((k) => (typeof m[k] === 'string' && m[k] ? [m[k] as string] : [])),
      strArray(prior[priorKey]),
    );
  return {
    extracted_unit_ids: pick(['extracted_unit_id'], 'extracted_unit_ids'),
    source_message_ids: pick(['source_message_id'], 'source_message_ids'),
    utterance_ids: pick(['utterance_id'], 'utterance_ids'),
    session_ids: pick(['session_id'], 'session_ids'),
    merged_entry_ids: strArray(prior.merged_entry_ids),
  };
}

function mergedProvenance(
  keeper: { id: string; metadata?: Record<string, unknown> | null },
  losers: Array<{ id: string; metadata?: Record<string, unknown> | null }>,
): Record<string, string[]> {
  const all = [keeper, ...losers].map((r) => provenanceOf(meta(r)));
  const unionKey = (key: string) => unionStrings(...all.map((p) => p[key] ?? []));
  return {
    extracted_unit_ids: unionKey('extracted_unit_ids'),
    source_message_ids: unionKey('source_message_ids'),
    utterance_ids: unionKey('utterance_ids'),
    session_ids: unionKey('session_ids'),
    merged_entry_ids: unionStrings(unionKey('merged_entry_ids'), losers.map((l) => l.id)),
  };
}

function archivePatch(
  row: { metadata?: Record<string, unknown> | null },
  keeperId: string,
  now: Date,
): RowPatch {
  return {
    metadata: {
      ...meta(row),
      archived: true,
      merged_into: keeperId,
      archived_reason: 'duplicate_content_key',
      archived_at: now.toISOString(),
    },
  };
}

function keeperScore(input: {
  confidence: number;
  coarse: boolean;
  reviewPending: boolean;
  provenanceCount: number;
  createdAt: string | null;
}): number {
  return (
    (input.reviewPending ? 0 : 100) +
    (input.coarse ? 10 : 0) +
    input.confidence * 5 +
    Math.min(input.provenanceCount, 10)
  );
}

function pickKeeper<T extends { id: string; created_at?: string | null }>(
  group: T[],
  scoreOf: (row: T) => number,
): T {
  return [...group].sort((a, b) => {
    const byScore = scoreOf(b) - scoreOf(a);
    if (byScore !== 0) return byScore;
    const byCreated = String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
    if (byCreated !== 0) return byCreated;
    return a.id.localeCompare(b.id);
  })[0]!;
}

function journalPeriod(r: JournalRepairRow): Period {
  const m = meta(r);
  const metaDate = metadataCalendarDate(m);
  const storedDay = (r.date ?? '').slice(0, 10);
  const createdDay = (r.created_at ?? '').slice(0, 10);
  const recordingDated =
    !!storedDay && storedDay === createdDay &&
    ((r.time_confidence ?? 1) < 0.3 ||
      r.time_precision === 'approximate' || r.time_precision === 'unknown' ||
      (!!metaDate && metaDate !== storedDay));
  if (recordingDated && !metaDate) return null;
  if (metaDate && metaDate !== storedDay) return rowPeriod(metaDate, 'day');
  return rowPeriod(r.date, claimedPrecision(r.time_precision, m));
}

export function planJournalDedupe(
  rows: JournalRepairRow[],
  now: Date,
): { groups: DedupeGroupPlan[]; patches: Map<string, RowPatch> } {
  const active = rows.filter((r) => !isSoftArchived(r.metadata));
  const groups = groupDuplicates(
    active,
    (r) => normalizeJournalContent(r.content ?? ''),
    (r) => journalPeriod(r),
    (r) => {
      const unitId = meta(r).extracted_unit_id;
      return typeof unitId === 'string' && unitId ? `unit:${unitId}` : null;
    },
  );
  const patches = new Map<string, RowPatch>();
  const plans: DedupeGroupPlan[] = [];
  for (const group of groups) {
    const keeper = pickKeeper(group, (r) =>
      keeperScore({
        confidence: typeof r.time_confidence === 'number' ? r.time_confidence : 0.5,
        coarse: journalPeriod(r)?.coarse ?? false,
        reviewPending: isReviewPending(r.metadata),
        provenanceCount: Object.values(provenanceOf(meta(r))).flat().length,
        createdAt: r.created_at ?? null,
      }),
    );
    const losers = group.filter((r) => r.id !== keeper.id);
    plans.push({ keeperId: keeper.id, loserIds: losers.map((l) => l.id) });
    patches.set(keeper.id, {
      tags: unionStrings(...group.map((r) => r.tags ?? [])),
      metadata: {
        ...meta(keeper),
        merged_provenance: mergedProvenance(keeper, losers),
        dedupe_merged_ids: unionStrings(
          strArray(meta(keeper).dedupe_merged_ids),
          losers.map((l) => l.id),
        ),
        dedupe_repaired_at: now.toISOString(),
      },
    });
    for (const loser of losers) patches.set(loser.id, archivePatch(loser, keeper.id, now));
  }
  return { groups: plans, patches };
}

export function planResolvedDedupe(
  rows: ResolvedRepairRow[],
  now: Date,
): { groups: DedupeGroupPlan[]; patches: Map<string, RowPatch> } {
  const active = rows.filter((r) => !isSoftArchived(r.metadata));
  const textOf = (r: ResolvedRepairRow) => {
    const summary = normalizeJournalContent(r.summary ?? '');
    const title = normalizeJournalContent(r.title ?? '');
    // Summary is the fact text; title alone is identity only when there is
    // no summary to compare (generic shell titles must not merge events).
    return summary.length >= 12 ? `${title}|${summary}` : title.length >= 12 ? title : '';
  };
  const groups = groupDuplicates(
    active,
    textOf,
    (r) => rowPeriod(r.start_time, claimedPrecision(r.temporal_precision, meta(r))),
    (r) => (r.source_fingerprint ? `fingerprint:${r.source_fingerprint}` : null),
  );
  const patches = new Map<string, RowPatch>();
  const plans: DedupeGroupPlan[] = [];
  for (const group of groups) {
    const keeper = pickKeeper(group, (r) =>
      keeperScore({
        confidence:
          typeof r.temporal_confidence === 'number'
            ? r.temporal_confidence
            : typeof r.confidence === 'number'
              ? r.confidence
              : 0.5,
        coarse:
          rowPeriod(r.start_time, claimedPrecision(r.temporal_precision, meta(r)))?.coarse ??
          false,
        reviewPending: isReviewPending(r.metadata),
        provenanceCount:
          Object.values(provenanceOf(meta(r))).flat().length +
          (r.people?.length ?? 0) +
          (r.locations?.length ?? 0),
        createdAt: r.created_at ?? null,
      }),
    );
    const losers = group.filter((r) => r.id !== keeper.id);
    plans.push({ keeperId: keeper.id, loserIds: losers.map((l) => l.id) });
    const provenance = mergedProvenance(keeper, losers);
    if (keeper.source_message_id) {
      provenance.source_message_ids = unionStrings(provenance.source_message_ids, [
        keeper.source_message_id,
      ]);
    }
    for (const loser of losers) {
      if (loser.source_message_id) {
        provenance.source_message_ids = unionStrings(provenance.source_message_ids, [
          loser.source_message_id,
        ]);
      }
    }
    patches.set(keeper.id, {
      tags: unionStrings(...group.map((r) => r.tags ?? [])),
      people: unionStrings(...group.map((r) => r.people ?? [])),
      locations: unionStrings(...group.map((r) => r.locations ?? [])),
      activities: unionStrings(...group.map((r) => r.activities ?? [])),
      metadata: {
        ...meta(keeper),
        merged_provenance: provenance,
        dedupe_merged_ids: unionStrings(
          strArray(meta(keeper).dedupe_merged_ids),
          losers.map((l) => l.id),
        ),
        dedupe_repaired_at: now.toISOString(),
      },
    });
    for (const loser of losers) patches.set(loser.id, archivePatch(loser, keeper.id, now));
  }
  return { groups: plans, patches };
}

const sigTokens=(t:string)=>normalizeJournalContent(t).split(' ').filter(w=>w.length>=5);
/** timeline_events twins of journal facts (extraction writes both tables;
 *  resolved_events is empty for chat-only users, so this was the unscanned
 *  duplicate source). Soft-archive timeline_event losers only. */
export function planTimelineEventDedupe(
  rows: TimelineEventRepairRow[], journal: JournalRepairRow[], now: Date,
): { groups: DedupeGroupPlan[]; patches: Map<string, RowPatch> } {
  const patches=new Map<string,RowPatch>(); const plans:DedupeGroupPlan[]=[];
  const active=rows.filter(r=>!isSoftArchived(r.metadata));
  const journalActive=journal.filter(r=>!isSoftArchived(r.metadata));
  const archived=new Set<string>();
  for(const row of active){
    const date=row.occurred_at??row.event_date??null;
    const period=rowPeriod(date, claimedPrecision(null, meta(row)));
    const text=`${row.title??''} ${row.description??''}`;
    const tokens=new Set(sigTokens(text));
    const host=journalActive.find(j=>{
      if(row.source_id && (row.source_id===j.id || meta(j).extracted_unit_id===row.source_id)) return true;
      const jp=rowPeriod(j.date, claimedPrecision(j.time_precision, meta(j)));
      if(!period||!jp) return false;
      const same=period.start===jp.start||period.start.startsWith(jp.start.slice(0,7))&&jp.coarse||jp.start.startsWith(period.start.slice(0,7))&&period.coarse;
      if(!same) return false;
      const jt=sigTokens(j.content??'');
      if(!jt.length||!tokens.size) return false;
      const overlap=jt.filter(w=>tokens.has(w)).length;
      return overlap>=2 && overlap/Math.min(jt.length,tokens.size)>=0.5;
    });
    if(host){ archived.add(row.id); plans.push({keeperId:host.id,loserIds:[row.id]}); patches.set(row.id,archivePatch(row,host.id,now)); }
  }
  // within-table identical twins with no journal host
  const rest=active.filter(r=>!archived.has(r.id));
  const groups=groupDuplicates(rest,
    r=>normalizeJournalContent(`${r.title??''} ${r.description??''}`),
    r=>rowPeriod(r.occurred_at??r.event_date??null, claimedPrecision(null,meta(r))),
    r=>r.source_id?`source:${r.source_id}`:null);
  for(const g of groups){
    const keeper=pickKeeper(g,r=>r.confidence??0.5);
    const losers=g.filter(r=>r.id!==keeper.id);
    plans.push({keeperId:keeper.id,loserIds:losers.map(l=>l.id)});
    for(const l of losers) patches.set(l.id,archivePatch(l,keeper.id,now));
  }
  return {groups:plans,patches};
}

// ── store (Supabase default) ────────────────────────────────────────────────

const PAGE = 1000;
const MAX_ROWS = 20_000;

async function loadAll<T>(table: string, select: string, userId: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(select)
      .eq('user_id', userId)
      .order('created_at', { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

const defaultStore: TimelineRepairStore = {
  loadJournal: (userId) =>
    loadAll<JournalRepairRow>(
      'journal_entries',
      'id, content, date, end_time, time_precision, time_confidence, tags, source, created_at, metadata',
      userId,
    ),
  loadResolved: (userId) =>
    loadAll<ResolvedRepairRow>(
      'resolved_events',
      'id, title, summary, start_time, end_time, temporal_precision, temporal_confidence, confidence, tags, people, locations, activities, source_fingerprint, source_message_id, created_at, metadata',
      userId,
    ),
  loadTimelineEvents: (userId) =>
    loadAll<TimelineEventRepairRow>(
      'timeline_events',
      'id, title, description, event_date, occurred_at, confidence, tags, source_id, created_at, metadata',
      userId,
    ),
  updateTimelineEvent: async (userId, id, patch) => {
    const { error } = await supabaseAdmin.from('timeline_events').update(patch).eq('user_id', userId).eq('id', id);
    if (error) throw error;
  },
  updateJournal: async (userId, id, patch) => {
    const { error } = await supabaseAdmin
      .from('journal_entries')
      .update(patch)
      .eq('user_id', userId)
      .eq('id', id);
    if (error) throw error;
  },
  updateResolved: async (userId, id, patch) => {
    const { error } = await supabaseAdmin
      .from('resolved_events')
      .update(patch)
      .eq('user_id', userId)
      .eq('id', id);
    if (error) throw error;
  },
  upsertChronologyIndex: async (rows) => {
    if (rows.length === 0) return;
    const { error } = await supabaseAdmin
      .from('chronology_index')
      .upsert(rows, { onConflict: 'user_id,journal_entry_id' });
    if (error) throw error;
  },
  backfillJournal: async (userId) => {
    const { backfillJournalFromExtractedUnits } = await import(
      '../conversationCentered/journalBackfillService'
    );
    return backfillJournalFromExtractedUnits(userId);
  },
};

function chronologyIndexRow(userId: string, row: JournalRepairRow): RowPatch | null {
  if (!row.date || isSoftArchived(row.metadata)) return null;
  const start = new Date(row.date);
  if (!Number.isFinite(start.getTime())) return null;
  const precision = row.time_precision ?? 'approximate';
  return {
    user_id: userId,
    journal_entry_id: row.id,
    start_time: row.date,
    end_time: row.end_time ?? null,
    // chronology_index check constraint: exact|day|month|year|approximate
    time_precision: ['exact', 'day', 'month', 'year'].includes(precision)
      ? precision
      : 'approximate',
    year_bucket: start.getUTCFullYear(),
    month_bucket: `${row.date.slice(0, 7)}-01`,
    decade_bucket: Math.floor(start.getUTCFullYear() / 10) * 10,
  };
}

function mergePatch(existing: RowPatch | undefined, next: RowPatch): RowPatch {
  if (!existing) return next;
  const merged: RowPatch = { ...existing, ...next };
  const aMeta = (existing.metadata ?? {}) as Record<string, unknown>;
  const bMeta = (next.metadata ?? {}) as Record<string, unknown>;
  if (existing.metadata || next.metadata) merged.metadata = { ...aMeta, ...bMeta };
  if (Array.isArray(existing.tags) || Array.isArray(next.tags)) {
    merged.tags = unionStrings(
      strArray(existing.tags),
      strArray(next.tags),
    );
  }
  return merged;
}

function applyPatch<T extends { id: string }>(row: T, patch: RowPatch): T {
  return { ...row, ...patch } as T;
}

/**
 * Run the full repair for one user. Safe to re-run: a converged user plans
 * zero patches. Dry-run plans everything (except journal backfill, which
 * writes) and applies nothing.
 */
export async function repairTimelineDuplicates(
  userId: string,
  options: TimelineRepairOptions = {},
): Promise<TimelineRepairSummary> {
  const store: TimelineRepairStore = { ...defaultStore, ...(options.store ?? {}) };
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;

  let journalBackfill: unknown = null;
  let journalBackfillError: string | null = null;
  if (!dryRun && options.includeJournalBackfill !== false && store.backfillJournal) {
    try {
      journalBackfill = await store.backfillJournal(userId);
    } catch (error) {
      journalBackfillError = error instanceof Error ? error.message : String(error);
      logger.warn({ error, userId }, 'Timeline repair: journal backfill failed; continuing');
    }
  }

  const [journalRows, resolvedRows, timelineEventRows] = await Promise.all([
    store.loadJournal(userId),
    store.loadResolved(userId),
    store.loadTimelineEvents ? store.loadTimelineEvents(userId) : Promise.resolve([] as TimelineEventRepairRow[]),
  ]);

  const journalPatches = new Map<string, RowPatch>();
  const resolvedPatches = new Map<string, RowPatch>();
  let precisionRepaired = 0;
  let plannedRepaired = 0;

  // 1) Precision repair first, applied in-memory so dedupe keys use the
  //    honest period (a June month-copy stored as May 31 must group with
  //    its June twin, not May).
  const repairedJournal = journalRows.map((row) => {
    if (isSoftArchived(row.metadata)) return row;
    const patch = precisionPatchForJournal(row);
    if (!patch) return row;
    precisionRepaired += 1;
    journalPatches.set(row.id, mergePatch(journalPatches.get(row.id), patch));
    return applyPatch(row, patch);
  });
  const repairedResolved = resolvedRows.map((row) => {
    if (isSoftArchived(row.metadata)) return row;
    const patch = precisionPatchForResolved(row);
    if (!patch) return row;
    precisionRepaired += 1;
    resolvedPatches.set(row.id, mergePatch(resolvedPatches.get(row.id), patch));
    return applyPatch(row, patch);
  });

  // 2) Planned-metadata repair (future THOUGHT/DECISION rows).
  const plannedJournal = repairedJournal.map((row) => {
    const patch = planPlannedRepair(row, now);
    if (!patch) return row;
    plannedRepaired += 1;
    journalPatches.set(row.id, mergePatch(journalPatches.get(row.id), patch));
    return applyPatch(row, patch);
  });

  // 3) Content-key dedupe merge (soft-archive losers, union provenance).
  const journalDedupe = planJournalDedupe(plannedJournal, now);
  for (const [id, patch] of journalDedupe.patches) {
    journalPatches.set(id, mergePatch(journalPatches.get(id), patch));
  }
  const timelineDedupe = planTimelineEventDedupe(timelineEventRows, plannedJournal, now);
  const resolvedDedupe = planResolvedDedupe(repairedResolved, now);
  for (const [id, patch] of resolvedDedupe.patches) {
    resolvedPatches.set(id, mergePatch(resolvedPatches.get(id), patch));
  }

  // 4) chronology_index sync for active journal rows we touched. Archived
  //    losers keep their index row (never hard-delete) but readers filter
  //    them by journal metadata; backfill also skips archived rows.
  const finalJournal = new Map(plannedJournal.map((r) => [r.id, r]));
  for (const [id, patch] of journalPatches) {
    const row = finalJournal.get(id);
    if (row) finalJournal.set(id, applyPatch(row, patch));
  }
  const indexRows: RowPatch[] = [];
  for (const id of journalPatches.keys()) {
    const row = finalJournal.get(id);
    if (!row) continue;
    const indexRow = chronologyIndexRow(userId, row);
    if (indexRow) indexRows.push(indexRow);
  }

  if (!dryRun) {
    for (const [id, patch] of journalPatches) await store.updateJournal(userId, id, patch);
    for (const [id, patch] of resolvedPatches) await store.updateResolved(userId, id, patch);
    if (store.updateTimelineEvent) for (const [id, patch] of timelineDedupe.patches) await store.updateTimelineEvent(userId, id, patch);
    await store.upsertChronologyIndex(indexRows);
  }

  const summary: TimelineRepairSummary = {
    dryRun,
    journalScanned: journalRows.length,
    resolvedScanned: resolvedRows.length,
    journalDuplicateGroups: journalDedupe.groups.length,
    journalArchived: journalDedupe.groups.reduce((n, g) => n + g.loserIds.length, 0),
    resolvedDuplicateGroups: resolvedDedupe.groups.length,
    resolvedArchived: resolvedDedupe.groups.reduce((n, g) => n + g.loserIds.length, 0),
    precisionRepaired,
    plannedRepaired,
    chronologyIndexSynced: indexRows.length,
    timelineEventsScanned: timelineEventRows.length,
    timelineEventsArchived: timelineDedupe.groups.reduce((n,g)=>n+g.loserIds.length,0),
    timelineDuplicateGroups: timelineDedupe.groups.length,
    journalBackfill,
    journalBackfillError,
    groups: { journal: journalDedupe.groups, resolved: resolvedDedupe.groups, timelineEvents: timelineDedupe.groups },
  };
  logger.info({ userId, ...summary, groups: undefined }, 'Timeline dedupe repair complete');
  return summary;
}
