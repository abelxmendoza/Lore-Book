/**
 * Project stitch candidates into canonical Omni items.
 * Collapses journal evidence under resolved events; marks unresolved dates.
 */

import {
  applyTemporalConfidenceCeiling,
  isImportOrRecoveryTag,
  TEMPORAL_CONFIDENCE_CEILINGS,
} from './temporalConfidenceCeilings';
import { detectTemporalContradiction } from './temporalContradiction';
import { evaluateTimelineEligibility } from './timelineSpeechActGate';
import type { TemporalPrecision, TemporalSource } from '../temporal/temporalEvidence';
import {
  canonicalTemporalFromLegacy,
  type CanonicalTemporalModel,
} from '../temporal/canonicalTemporalModel';
import { isReviewPending, isSoftArchived } from '../reviewableRecord';

export type ProjectionRole = 'canonical' | 'evidence' | 'unresolved' | 'excluded';
export type OccurrenceStatus = 'confirmed' | 'range' | 'unresolved';

export type CanonicalEventType =
  | 'activity'
  | 'social_event'
  | 'nightlife_event'
  | 'family_event'
  | 'work_session'
  | 'project_milestone'
  | 'career_milestone'
  | 'reflection'
  | 'system_activity'
  | 'external_context'
  | 'unknown';

export type ProjectableTimelineItem = {
  id: string;
  kind: 'moment' | 'event';
  sourceId: string;
  sortTime: string;
  title: string;
  body: string;
  sourceKind: 'journal_entry' | 'resolved_event' | 'timeline_event';
  sourceIds: string[];
  sourceType: string;
  tags?: string[];
  confidence?: number;
  timePrecision?: string;
  timeConfidence?: number;
  temporalSource?: string;
  occurredAt?: string | null;
  occurredEnd?: string | null;
  mentionedAt?: string | null;
  recordedAt?: string | null;
  knownFrom?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ProjectedTimelineItem = ProjectableTimelineItem & {
  timePrecision: string;
  timeConfidence: number;
  temporalSource: string;
  occurrenceStatus: OccurrenceStatus;
  projectionRole: ProjectionRole;
  canonicalEventType: CanonicalEventType;
  eligibilitySurface: string;
  speechAct: string;
  temporal: CanonicalTemporalModel;
};

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
}

export function inferCanonicalEventType(title: string, body: string, tags?: string[]): CanonicalEventType {
  const text = `${title} ${body}`;
  if ((tags ?? []).some((t) => /recovered|import/i.test(t))) return 'system_activity';
  if (/\b(?:recap|token|debug|testing the chat)\b/i.test(text)) return 'system_activity';
  if (/\b(?:world cup|weather)\b/i.test(text)) return 'external_context';
  if (/\b(?:interview|hired|onboarding|background[- ]?check|first day|job)\b/i.test(text)) {
    return 'career_milestone';
  }
  if (/\b(?:lore\s*book|coding|coded|distrokid|feature)\b/i.test(text)) return 'project_milestone';
  if (/\b(?:club|afters|rave|concert|show|dj)\b/i.test(text)) return 'nightlife_event';
  if (/\b(?:graduation|cousin|abuela|family|t[ií]o)\b/i.test(text)) return 'family_event';
  if (/\b(?:party|met |dinner|lunch)\b/i.test(text)) return 'social_event';
  if (/\b(?:feel|reflect|thinking)\b/i.test(text)) return 'reflection';
  if (/\b(?:went|visited|ran|gym|worked)\b/i.test(text)) return 'activity';
  return 'unknown';
}

function honestTemporal(item: ProjectableTimelineItem): {
  precision: string;
  confidence: number;
  source: string;
  occurrenceStatus: OccurrenceStatus;
  /** The occurrence value this function actually decided on — the single
   *  source of truth for "what is this item's occurrence," so callers never
   *  need to re-derive it independently and risk drifting out of sync. */
  occurrence: string | null;
} {
  const tags = item.tags ?? [];
  const recovered = isImportOrRecoveryTag(tags);
  // A recording_fallback temporalSource means the caller already knows this
  // item has no real occurrence evidence — falling back to sortTime here
  // regardless (as this used to) let write-time leak back in as occurrence
  // whenever occurredAt was left undefined rather than explicitly null.
  //
  // But that guard must only apply when the caller left occurredAt genuinely
  // undefined ("I don't know, you figure it out"). When the caller already
  // made an explicit determination — including resolved_events rows, whose
  // start_time has no innocent default and is set by stitchedTimelineService
  // as occurredAt: cluster.time regardless of temporal_source — that
  // determination must be trusted. temporal_source on resolved_events
  // defaults to 'recording_fallback' at the schema level whenever the
  // ingestion pipeline never separately classified evidence, even when
  // start_time itself is a genuine extracted date; treating that default as
  // an unconditional veto silently unresolves real, dated events.
  // Import/recovery-tagged data stays an unconditional veto: that tag is a
  // deliberate "don't trust this row's dates" marker, not a schema default,
  // so an explicit occurredAt on a recovered row isn't trusted either.
  const recordingFallback = item.temporalSource === 'recording_fallback';
  const occurrence: string | null = recovered
    ? null
    : item.occurredAt !== undefined
      ? item.occurredAt
      : (recordingFallback ? null : item.sortTime);
  const trustedExplicitOccurrence = Boolean(occurrence) && !recovered;
  const rawSource = (
    recovered
      ? 'recording_fallback'
      : trustedExplicitOccurrence && recordingFallback
        ? 'context_inferred'
        : (item.temporalSource ?? 'context_inferred')
  ) as TemporalSource;
  const rawPrecision = (item.timePrecision ?? 'date') as TemporalPrecision;
  const rawConf = item.timeConfidence ?? item.confidence ?? 0.5;

  const capped = applyTemporalConfidenceCeiling({
    start: occurrence || null,
    end: item.occurredEnd ?? null,
    timezone: null,
    precision: recovered ? 'unknown' : rawPrecision,
    source: recovered ? 'recording_fallback' : rawSource,
    status: 'approximate',
    confidence: rawConf,
    expression: null,
  });

  const contradiction = detectTemporalContradiction({
    recordId: item.id,
    storedOccurrence: occurrence,
    title: item.title,
    summary: item.body,
    temporalSource: capped.source,
    tags,
  });

  if (
    contradiction
    || recovered
    // Only treat recording_fallback as unresolved when it actually resulted
    // in no occurrence value — `occurrence` above already carries the real
    // answer (explicit occurredAt wins over a merely-default source tag), so
    // re-deriving from capped.source here would undo that distinction.
    || !occurrence
    || (capped.precision === 'year' && !capped.end)
  ) {
    return {
      precision: capped.precision === 'exact' ? 'unknown' : capped.precision,
      confidence: Math.min(capped.confidence, TEMPORAL_CONFIDENCE_CEILINGS.IMPORT_RECOVERY),
      source: capped.source,
      occurrenceStatus: 'unresolved',
      // occurrenceStatus is the authoritative trust signal for this branch —
      // callers that gate on occurrenceStatus !== 'unresolved' already do the
      // right thing, so the raw value stays available here for audit/debug
      // rather than being redundantly nulled a second way.
      occurrence,
    };
  }

  if (
    capped.precision === 'week'
    || capped.precision === 'month'
    || capped.precision === 'season'
    || capped.precision === 'quarter'
    || capped.precision === 'approximate'
    || (capped.precision === 'year' && Boolean(capped.end))
    || capped.status === 'approximate'
  ) {
    return {
      precision: capped.precision,
      confidence: capped.confidence,
      source: capped.source,
      occurrenceStatus: 'range',
      occurrence,
    };
  }

  return {
    precision: capped.precision,
    confidence: capped.confidence,
    source: capped.source,
    occurrenceStatus: occurrence
      ? (capped.confidence >= 0.6 ? 'confirmed' : 'range')
      : 'unresolved',
    occurrence,
  };
}

/**
 * Project raw stitch items for Omni global feed.
 * - Prefer resolved_event over journal_entry for same day + similar title
 * - Exclude non-autobiographical speech acts from canonical list
 * - Mark temporally dishonest items as unresolved (still returned separately)
 */
export function projectCanonicalTimeline(items: ProjectableTimelineItem[]): {
  canonical: ProjectedTimelineItem[];
  unresolved: ProjectedTimelineItem[];
  excluded: ProjectedTimelineItem[];
  evidenceHidden: number;
} {
  const excluded: ProjectedTimelineItem[] = [];
  const unresolved: ProjectedTimelineItem[] = [];
  const working: ProjectedTimelineItem[] = [];

  const hardExcludeActs = new Set([
    'RECAP_REQUEST',
    'COMMAND',
    'CORRECTION',
    'QUESTION',
    'PRODUCT_FEEDBACK',
    'SYSTEM_DEBUGGING',
    'EMPTY',
    'EXTERNAL_CONTEXT',
  ]);

  for (const item of items) {
    const temporal = honestTemporal(item);
    const temporalModel = canonicalTemporalFromLegacy({
      id: item.sourceId,
      // honestTemporal already decided the occurrence value — re-deriving it
      // independently here (as this used to) is exactly how the two could
      // drift apart and mask a real start_time as unresolved.
      occurredAt: temporal.occurrence,
      occurredEnd: item.occurredEnd,
      mentionedAt: item.mentionedAt,
      recordedAt: item.recordedAt,
      knownFrom: item.knownFrom,
      validFrom: item.validFrom,
      validUntil: item.validUntil,
      precision: temporal.precision,
      source: temporal.source,
      status: temporal.occurrenceStatus === 'confirmed'
        ? 'anchored'
        : temporal.occurrenceStatus === 'range'
          ? 'approximate'
          : 'ambiguous',
      confidence: temporal.confidence,
      sourceLabel: item.sourceType,
    });
    const eligibility = evaluateTimelineEligibility({
      text: item.body || item.title,
      title: item.title,
      // Candidates reaching the canonical projector already came from a
      // structured chronology source. Requiring their generated summaries to
      // contain first-person grammar incorrectly drops legitimate events such
      // as "Camping trip" or calendar titles. Speech-act exclusions still run
      // first, so commands, recaps, debugging text, and corrections remain out.
      type: 'personal_event',
      tags: item.tags,
      metadata: item.metadata ?? null,
    });
    const canonicalEventType = inferCanonicalEventType(item.title, item.body, item.tags);

    const projected: ProjectedTimelineItem = {
      ...item,
      timePrecision: temporal.precision,
      timeConfidence: temporal.confidence,
      temporalSource: temporal.source,
      occurrenceStatus: temporal.occurrenceStatus,
      projectionRole: 'canonical',
      canonicalEventType,
      eligibilitySurface: eligibility.surface,
      speechAct: eligibility.speechAct,
      temporal: temporalModel,
      confidence: temporal.confidence,
    };

    // Hard speech-act rejects never appear on Omni (even as unresolved).
    if (hardExcludeActs.has(eligibility.speechAct)) {
      projected.projectionRole = 'excluded';
      excluded.push(projected);
      continue;
    }

    // Soft-archived duplicate merged into a keeper row: never surface.
    if (isSoftArchived(item.metadata)) {
      projected.projectionRole = 'excluded';
      excluded.push(projected);
      continue;
    }

    if (isReviewPending(item.metadata)) {
      projected.projectionRole = 'unresolved';
      unresolved.push(projected);
      continue;
    }

    // Temporal honesty first: recovered / Jan-1 fallbacks / year-only → tray.
    if (temporal.occurrenceStatus === 'unresolved' || eligibility.surface === 'NEEDS_REVIEW') {
      projected.projectionRole = 'unresolved';
      unresolved.push(projected);
      continue;
    }

    if (!eligibility.eligible || eligibility.surface === 'EXCLUDED') {
      projected.projectionRole = 'excluded';
      excluded.push(projected);
      continue;
    }

    if (eligibility.surface === 'REFLECTION_LAYER' || eligibility.surface === 'PROJECT_TIMELINE') {
      if (canonicalEventType === 'system_activity' || canonicalEventType === 'external_context') {
        projected.projectionRole = 'excluded';
        excluded.push(projected);
        continue;
      }
    }

    working.push(projected);
  }

  // Dedupe identical facts within each source kind first: re-filing the
  // same facts (and backfilling the originals) journals the same text+date
  // twice under different row ids. Same normalized text + same grounded
  // period (day, or month/year for period precision) is one moment; keep
  // the highest-confidence copy and union the source ids.
  // Round 6: identical twins survived when copies disagreed on precision
  // (month copy keyed 2025-06, day/approximate copy keyed 2025-06-15) or
  // one copy was recording-dated. Merge on identical normalized text when
  // periods overlap (coarse contains fine) or either copy carries no
  // grounded occurrence (recording_fallback / approximate / unknown).
  // Two grounded distinct days still stay separate (recurring events).
  const normText = (i: ProjectedTimelineItem) =>
    (i.body || i.title).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const periodRange = (i: ProjectedTimelineItem): { start: string; end: string; coarse: boolean } => {
    const day = dayKey(i.temporal.occurred.start ?? i.sortTime);
    if (i.timePrecision === 'month' || i.timePrecision === 'season')
      return { start: `${day.slice(0, 7)}-01`, end: `${day.slice(0, 7)}-31`, coarse: true };
    if (i.timePrecision === 'year')
      return { start: `${day.slice(0, 4)}-01-01`, end: `${day.slice(0, 4)}-12-31`, coarse: true };
    return { start: day, end: day, coarse: false };
  };
  const ungrounded = (i: ProjectedTimelineItem) =>
    i.temporalSource === 'recording_fallback' ||
    i.timePrecision === 'approximate' || i.timePrecision === 'unknown' ||
    (i.timeConfidence ?? 1) < 0.3;
  const nearDup = (a: ProjectedTimelineItem, b: ProjectedTimelineItem) => {
    const tok=(t:string)=>new Set(t.split(' ').filter(w=>w.length>=4));
    const A=tok(normText(a)),B=tok(normText(b));
    if(A.size<4||B.size<4) return false;
    const ov=[...A].filter(w=>B.has(w)).length;
    return ov>=4 && ov/Math.min(A.size,B.size)>=0.6;
  };
  const sameIdenticalFact = (a: ProjectedTimelineItem, b: ProjectedTimelineItem) => {
    const text = normText(a);
    if (!text || (text !== normText(b) && !nearDup(a,b))) return false;
    const pa = periodRange(a); const pb = periodRange(b);
    if (pa.start <= pb.end && pb.start <= pa.end && (pa.coarse || pb.coarse || pa.start === pb.start)) return true;
    return text.length >= 24 && text === normText(b) && (ungrounded(a) || ungrounded(b));
  };
  const dedupeIdentical = (list: ProjectedTimelineItem[]): ProjectedTimelineItem[] => {
    const kept: ProjectedTimelineItem[] = [];
    for (const item of list) {
      const idx = kept.findIndex((k) => sameIdenticalFact(k, item));
      if (idx < 0) { kept.push(item); continue; }
      const existing = kept[idx]!;
      const score = (i: ProjectedTimelineItem) =>
        (ungrounded(i) ? 0 : 10) + (periodRange(i).coarse ? 2 : 0) + (i.timeConfidence ?? 0);
      const keep = score(item) > score(existing) ? item : existing;
      const drop = keep === item ? existing : item;
      keep.sourceIds = [...new Set([...keep.sourceIds, ...drop.sourceIds, drop.sourceId])];
      kept[idx] = keep;
    }
    return kept;
  };

  // Collapse journal moments under resolved events same day + title similarity
  const events = dedupeIdentical(working.filter((i) => i.sourceKind === 'resolved_event'));
  const journals = dedupeIdentical(working.filter((i) => i.sourceKind === 'journal_entry'));
  const others = dedupeIdentical(working.filter((i) => i.sourceKind === 'timeline_event'));

  const significantTokens = (title: string) =>
    normalizeTitle(title)
      .split(' ')
      .filter((w) => w.length >= 5 && !/^(about|after|before|during|with|from|their|there|these|those|would|could|should)$/.test(w));

  let evidenceHidden = 0;
  const keptJournals: ProjectedTimelineItem[] = [];
  for (const j of journals) {
    const jDay = dayKey(j.sortTime);
    const jTokens = new Set(significantTokens(`${j.title} ${j.body}`));
    // Stable-identity linkage is preferred and always wins outright when
    // present: journal_entries carries no back-reference into resolved_events
    // today (confirmed — no ingestion path populates one), so this is
    // currently a no-op in practice, but it's checked first and unconditionally
    // so a canonical event with real shared-source evidence is never
    // second-guessed by the text heuristic below.
    const sharedSource = events.some(
      (e) => e.sourceIds?.includes(j.sourceId) || j.sourceIds?.includes(e.sourceId),
    );
    // Fallback only: same-day text similarity. This must stay conservative —
    // a single shared 5+-letter word (e.g. "session") was previously enough
    // to collapse two genuinely distinct same-day events (two separate gym
    // visits with different people both mentioning "session"). Require
    // either an exact normalized title match, or *multiple* shared
    // significant tokens covering at least half of the smaller side's
    // vocabulary — a much weaker false-positive rate for "probably the same
    // moment" without any new data source.
    const looseEvent =
      !sharedSource &&
      events.find((e) => {
        if (dayKey(e.sortTime) !== jDay) return false;
        if (normalizeTitle(e.title) === normalizeTitle(j.title)) return true;
        const eTokens = significantTokens(`${e.title} ${e.body}`);
        if (eTokens.length === 0 || jTokens.size === 0) return false;
        const overlap = eTokens.filter((w) => jTokens.has(w)).length;
        const smallerSide = Math.min(eTokens.length, jTokens.size);
        return overlap >= 2 && overlap / smallerSide >= 0.5;
      });
    if (looseEvent || sharedSource) {
      // Preserve the hidden journal evidence on the canonical event: its
      // wording (often the only place a subject/place is named) must stay
      // searchable, or Generate for that subject finds 0 moments while the
      // event is visibly on the timeline.
      const host =
        looseEvent ||
        events.find(
          (e) => e.sourceIds?.includes(j.sourceId) || j.sourceIds?.includes(e.sourceId),
        );
      if (host) {
        host.sourceIds = [...new Set([...host.sourceIds, j.sourceId, ...j.sourceIds])];
        const evidenceText = (j.body || j.title).trim();
        if (evidenceText && !host.body.toLowerCase().includes(evidenceText.toLowerCase())) {
          host.body = host.body ? `${host.body} ${evidenceText}` : evidenceText;
        }
      }
      evidenceHidden += 1;
      continue;
    }
    keptJournals.push(j);
  }

  // timeline_events are a third copy of facts already journaled/resolved
  // (extraction writes both). They were never collapsed cross-source, so
  // one fact showed twice: journal keeper + timeline_event twin with a
  // generated title. Collapse under a same-period journal/event host on
  // shared-source identity or strong token overlap; period respects
  // month/year precision (a June month fact matches its June twin).
  const periodOf = (i: ProjectedTimelineItem) => {
    const day = dayKey(i.temporal.occurred.start ?? i.sortTime);
    return i.timePrecision === 'month' ? day.slice(0, 7) : i.timePrecision === 'year' ? day.slice(0, 4) : day;
  };
  const hosts = [...events, ...keptJournals];
  const keptOthers: ProjectedTimelineItem[] = [];
  for (const o of others) {
    const oTokens = new Set(significantTokens(`${o.title} ${o.body}`));
    const host = hosts.find((h) => {
      if (h.sourceIds?.includes(o.sourceId) || o.sourceIds?.includes(h.sourceId)) return true;
      const hp = periodOf(h); const op = periodOf(o);
      const samePeriod = hp === op || hp.startsWith(op) || op.startsWith(hp);
      if (!samePeriod) return false;
      if (normalizeTitle(h.title) === normalizeTitle(o.title)) return true;
      const hTokens = significantTokens(`${h.title} ${h.body}`);
      if (!hTokens.length || !oTokens.size) return false;
      const overlap = hTokens.filter((w) => oTokens.has(w)).length;
      return overlap >= 2 && overlap / Math.min(hTokens.length, oTokens.size) >= 0.5;
    });
    if (host) {
      host.sourceIds = [...new Set([...host.sourceIds, o.sourceId, ...o.sourceIds])];
      evidenceHidden += 1;
      continue;
    }
    keptOthers.push(o);
  }

  const canonical = sortByTime([...events, ...keptJournals, ...keptOthers]);
  // A recording-dated/unresolved copy of a canonical fact is evidence, not
  // a second moment (Harbor Mar 2025 + Dec 2026 refile twin).
  const visibleUnresolved = unresolved.filter((u) => {
    const host = canonical.find((c) => sameIdenticalFact(c, u));
    if (!host) return true;
    host.sourceIds = [...new Set([...host.sourceIds, ...u.sourceIds, u.sourceId])];
    evidenceHidden += 1;
    return false;
  });
  return { canonical, unresolved: visibleUnresolved, excluded, evidenceHidden };
}

function sortByTime(items: ProjectedTimelineItem[]): ProjectedTimelineItem[] {
  return [...items].sort(
    (a, b) => new Date(a.sortTime).getTime() - new Date(b.sortTime).getTime(),
  );
}

export function mapWebTimePrecision(
  precision: string,
): 'exact' | 'day' | 'month' | 'year' | 'approximate' {
  switch (precision) {
    case 'exact':
    case 'time_of_day':
      return 'exact';
    case 'date':
      return 'day';
    case 'month':
    case 'season':
    case 'quarter':
      return 'month';
    case 'year':
      return 'year';
    default:
      return 'approximate';
  }
}
