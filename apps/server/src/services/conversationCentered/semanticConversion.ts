// =====================================================
// SEMANTIC TO MEMORY CONVERSION SERVICE
// Purpose: Finalization layer that commits semantic understanding to memory artifacts
// This is the bridge between "what was said" and "what is remembered"
// =====================================================

import { logger } from '../../logger';
import type { ExtractedUnit } from '../../types/conversationCentered';
import { memoryService } from '../memoryService';
import { perceptionChatService } from '../perceptionChatService';
import { supabaseAdmin } from '../supabaseClient';
import type { TemporalPrecision, TemporalSource } from '../temporal/temporalEvidence';
import { isSoftArchived } from '../reviewableRecord';

export type ConversionContext = {
  userId: string;
  messageId: string;
  sessionId: string;
  utteranceId: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  // Phase B single-pass: message-level resolved entities (id+type+name). When
  // present, per-unit conversion reuses them instead of re-running
  // extractEntities + resolveEntities — the unit text is always a subset of the
  // message text, so the message set is a superset of the unit's entities.
  // `undefined` = message-level resolution did not run (fall back to per-unit);
  // `[]` = it ran and found nothing (no subject person, no extra LLM call).
  resolvedEntities?: Array<{ id: string; type: string; name: string }>;
  /** True when reprocessing a stored unit after the fact (journal backfill). */
  backfill?: boolean;
};

export type ConversionResult = {
  perceptionEntries: string[];
  journalEntries: string[];
  insights: string[];
};

// ── EXPERIENCE → journal floor ─────────────────────────────────────────────
// ONGOING experiences journal as patterns. A non-ongoing experience journals
// too when it carries an explicit grounded date — a calendar date stated in
// the content ("I graduated on June 5, 2024", "our wedding is 2027-09-12",
// "I moved here in 2019") or an occurrence date in unit metadata — so a dated
// life event from a fresh user lands in the journal/timeline instead of
// vanishing because it wasn't phrased as an ongoing pattern. Undated
// one-off experiences still do not journal here.

export type GroundedExperienceDate = {
  /** ISO calendar date (YYYY-MM-DD) handed to the journal writer. */
  date: string;
  /**
   * Inclusive end of the grounded period for month/year precision
   * ("June 2024" → 2024-06-30, "in 2019" → 2019-12-31). Null for
   * day-precision dates, which are their own end.
   */
  occurredEnd: string | null;
  temporalSource: TemporalSource;
  precision: TemporalPrecision;
  /** The wording/metadata key the date came from, for provenance. */
  expression: string;
};

export type ExperienceJournalDecision = {
  shouldJournal: boolean;
  reason: 'ongoing' | 'explicit_date' | 'decision' | 'dated_claim' | 'none';
  temporalScope: string;
  groundedDate: GroundedExperienceDate | null;
  /** DECISION units are intent, not confirmed occurrence. */
  planned?: boolean;
};

const TEMPORAL_SOURCES: ReadonlySet<string> = new Set([
  'user_corrected',
  'user_stated',
  'document_stated',
  'relative_expression',
  'context_inferred',
  'recording_fallback',
]);

const TEMPORAL_PRECISIONS: ReadonlySet<string> = new Set([
  'exact',
  'time_of_day',
  'date',
  'week',
  'month',
  'season',
  'quarter',
  'year',
  'approximate',
  'unknown',
]);

const MONTHS: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

function isoCalendarDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  // Reject overflow dates the calendar doesn't have (Feb 30 → Mar 2).
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Inclusive last day of a month/year-precision period starting at `date`. */
export function endOfPeriodIso(date: string, precision: TemporalPrecision): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (precision === 'year') return isoCalendarDate(year, 12, 31);
  if (precision === 'month') {
    // Day 0 of the next month is the last day of this one (leap-safe).
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return isoCalendarDate(year, month, lastDay);
  }
  return null;
}

/** Explicit calendar date stated in the unit content, most specific first. */
function groundedDateFromContent(content: string): GroundedExperienceDate | null {
  const text = content ?? '';
  const monthAlt = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  const found = (
    match: RegExpExecArray | null,
    date: string | null,
    precision: TemporalPrecision,
  ): GroundedExperienceDate | null =>
    match && date
      ? {
          date,
          occurredEnd: endOfPeriodIso(date, precision),
          temporalSource: 'user_stated',
          precision,
          expression: match[0],
        }
      : null;

  // 2024-06-05
  let match = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(text);
  let hit = found(match, match && isoCalendarDate(+match[1], +match[2], +match[3]), 'date');
  if (hit) return hit;

  // June 5, 2024 / Jun 5th 2024
  match = new RegExp(`\\b(${monthAlt})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'i').exec(text);
  hit = found(
    match,
    match && isoCalendarDate(+match[3], MONTHS[match[1].toLowerCase()], +match[2]),
    'date',
  );
  if (hit) return hit;

  // 5 June 2024
  match = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthAlt})\\.?\\s+(\\d{4})\\b`, 'i').exec(text);
  hit = found(
    match,
    match && isoCalendarDate(+match[3], MONTHS[match[2].toLowerCase()], +match[1]),
    'date',
  );
  if (hit) return hit;

  // 06/05/2024 (month/day/year)
  match = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(text);
  hit = found(match, match && isoCalendarDate(+match[3], +match[1], +match[2]), 'date');
  if (hit) return hit;

  // in June 2024 — month precision
  match = new RegExp(`\\b(?:in|during)\\s+(${monthAlt})\\.?\\s+(\\d{4})\\b`, 'i').exec(text);
  hit = found(
    match,
    match && isoCalendarDate(+match[2], MONTHS[match[1].toLowerCase()], 1),
    'month',
  );
  if (hit) return hit;

  // Bare June 2024 — month precision ("I graduated June 2024", "June 2024
  // was when we moved"). A month name + year is an explicit period claim;
  // a bare year alone still is not (see below).
  match = new RegExp(`\\b(${monthAlt})\\.?\\s+(\\d{4})\\b`, 'i').exec(text);
  hit = found(
    match,
    match && isoCalendarDate(+match[2], MONTHS[match[1].toLowerCase()], 1),
    'month',
  );
  if (hit) return hit;

  // in 2019 — year precision. Case-insensitive: importer stories open
  // with sentence-initial "In 2009, my email history shows …", which a
  // lowercase-only pattern never grounded (journal date fell back to
  // import day).
  match = /\b(?:in|during)\s+((?:19|20)\d{2})\b/i.exec(text);
  hit = found(match, match && isoCalendarDate(+match[1], 1, 1), 'year');
  if (hit) return hit;

  return null;
}

/** Normalized text for duplicate detection: case/punctuation/space-insensitive. */
export function normalizeJournalContent(content: string): string {
  return (content ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Identity of a journaled fact independent of which extracted unit produced
 * it. Re-filing the same facts creates NEW extracted_units (new ids), so
 * provenance-by-unit-id alone journals the same fact twice; this key
 * (normalized text + grounded period) is what makes journal writes and
 * backfill idempotent across refile/backfill.
 */
export function journalContentKey(
  content: string,
  date: string | null | undefined,
  precision?: string | null,
): string {
  const day = (date ?? '').slice(0, 10);
  const period =
    precision === 'month' ? day.slice(0, 7) : precision === 'year' ? day.slice(0, 4) : day;
  return `${normalizeJournalContent(content)}|${period}`;
}

const PLANNED_CUES =
  /\b(decided|decision|plan(?:ning|ned|s)? to|intend|going to|gonna|will|goal|aim(?:ing)? to|scheduled to|signed up to)\b/i;

/**
 * Occurrence date carried in unit metadata/temporal_context. Only
 * occurrence-named keys count on their own; a bare `date` counts only when a
 * non-fallback temporal_source explicitly claims it as occurrence (a plain
 * `date` may just be when the message was recorded).
 */
function groundedDateFromMetadata(unit: ExtractedUnit): GroundedExperienceDate | null {
  const bags = [unit.metadata, unit.temporal_context].filter(
    (bag): bag is Record<string, unknown> =>
      typeof bag === 'object' && bag !== null,
  );
  for (const bag of bags) {
    const rawSource = typeof bag.temporal_source === 'string' ? bag.temporal_source : null;
    if (rawSource === 'recording_fallback') continue;
    const keys = ['occurred_at', 'occurredAt', 'event_date', 'eventDate', 'occurrence_date'];
    if (rawSource && TEMPORAL_SOURCES.has(rawSource)) keys.push('date');
    for (const key of keys) {
      const value = bag[key];
      if (typeof value !== 'string' || !value.trim()) continue;
      const parsed = Date.parse(value);
      if (!Number.isFinite(parsed)) continue;
      const iso = new Date(parsed).toISOString();
      const rawPrecision =
        typeof bag.time_precision === 'string'
          ? bag.time_precision
          : typeof bag.temporal_precision === 'string'
            ? bag.temporal_precision
            : null;
      const precision = (rawPrecision && TEMPORAL_PRECISIONS.has(rawPrecision)
        ? rawPrecision
        : 'date') as TemporalPrecision;
      const explicitEnd = ['occurred_end', 'occurredEnd', 'end_date']
        .map((endKey) => bag[endKey])
        .find((endValue): endValue is string => typeof endValue === 'string' && !!endValue.trim());
      const parsedEnd = explicitEnd ? Date.parse(explicitEnd) : NaN;
      return {
        date: iso.slice(0, 10),
        occurredEnd: Number.isFinite(parsedEnd)
          ? new Date(parsedEnd).toISOString().slice(0, 10)
          : endOfPeriodIso(iso.slice(0, 10), precision),
        temporalSource: (rawSource && TEMPORAL_SOURCES.has(rawSource)
          ? rawSource
          : 'user_stated') as TemporalSource,
        precision,
        expression: key,
      };
    }
  }
  return null;
}

export function explicitGroundedDateForExperience(
  unit: ExtractedUnit,
): GroundedExperienceDate | null {
  return groundedDateFromMetadata(unit) ?? groundedDateFromContent(unit.content ?? '');
}

export function inferExperienceTemporalScope(
  content: string,
): 'MOMENT' | 'PERIOD' | 'ONGOING' | 'UNKNOWN' {
  const lower = (content ?? '').toLowerCase();

  const ongoingPatterns = [
    /\b(get|gets|getting)\s+\w+ed\b/i, // "I get disrespected"
    /\b(always|often|usually|regularly|constantly|repeatedly)\b/i,
    /\b(keep|keeps|kept)\s+\w+ing\b/i, // "I keep getting..."
  ];
  if (ongoingPatterns.some((pattern) => pattern.test(lower))) {
    return 'ONGOING';
  }
  if (/\b(went|did|met|saw|visited|attended|completed)\b/.test(lower)) {
    return 'MOMENT';
  }
  return 'UNKNOWN';
}

export function decideExperienceJournal(unit: ExtractedUnit): ExperienceJournalDecision {
  const temporalScope =
    (typeof unit.metadata?.temporal_scope === 'string' && unit.metadata.temporal_scope) ||
    inferExperienceTemporalScope(unit.content ?? '');
  const groundedDate = explicitGroundedDateForExperience(unit);
  if (temporalScope === 'ONGOING') {
    return { shouldJournal: true, reason: 'ongoing', temporalScope, groundedDate };
  }
  if (groundedDate) {
    return { shouldJournal: true, reason: 'explicit_date', temporalScope, groundedDate };
  }
  return { shouldJournal: false, reason: 'none', temporalScope, groundedDate: null };
}

/**
 * Journal floor across unit types. EXPERIENCE keeps its ongoing/dated rules.
 * DECISION and CLAIM units journal only with an explicit grounded date —
 * "I decided to move in June 2024", "our wedding is September 12, 2027" are
 * dated life events that otherwise never reach the journal/timeline — while
 * undated decisions/claims stay out (they are intent/assertion, not events).
 * DECISION entries carry planned metadata: a decision is intent, not a
 * confirmed occurrence.
 */
export function decideUnitJournal(
  unit: ExtractedUnit,
  now: Date = new Date(),
): ExperienceJournalDecision {
  if (unit.metadata?.source === 'ai_interpretation') {
    return { shouldJournal: false, reason: 'none', temporalScope: 'UNKNOWN', groundedDate: null };
  }
  if (unit.type === 'EXPERIENCE') {
    const decision = decideExperienceJournal(unit);
    // A future-dated experience statement is a plan, not a confirmed
    // occurrence — journal it (so it appears) but label it planned.
    if (
      decision.shouldJournal &&
      decision.groundedDate &&
      decision.groundedDate.date > now.toISOString().slice(0, 10)
    ) {
      return { ...decision, planned: true, temporalScope: 'PLANNED' };
    }
    return decision;
  }
  // Extractors regularly type "I decided to run a marathon in October 2027"
  // as THOUGHT (the thought patterns literally include "decided"), which
  // used to drop future goals entirely. A THOUGHT with an explicit grounded
  // date AND decision/intent cues (or a future date) is a dated plan.
  if (unit.type === 'THOUGHT') {
    const groundedDate = explicitGroundedDateForExperience(unit);
    const future =
      groundedDate != null && groundedDate.date > now.toISOString().slice(0, 10);
    if (!groundedDate || (!future && !PLANNED_CUES.test(unit.content ?? ''))) {
      return { shouldJournal: false, reason: 'none', temporalScope: 'UNKNOWN', groundedDate: null };
    }
    return {
      shouldJournal: true,
      reason: 'decision',
      temporalScope: 'PLANNED',
      groundedDate,
      planned: true,
    };
  }
  if (unit.type === 'DECISION' || unit.type === 'CLAIM') {
    const groundedDate = explicitGroundedDateForExperience(unit);
    if (!groundedDate) {
      return { shouldJournal: false, reason: 'none', temporalScope: 'UNKNOWN', groundedDate: null };
    }
    const planned = unit.type === 'DECISION';
    return {
      shouldJournal: true,
      reason: planned ? 'decision' : 'dated_claim',
      temporalScope:
        (typeof unit.metadata?.temporal_scope === 'string' && unit.metadata.temporal_scope) ||
        (planned ? 'PLANNED' : 'UNKNOWN'),
      groundedDate,
      planned,
    };
  }
  return { shouldJournal: false, reason: 'none', temporalScope: 'UNKNOWN', groundedDate: null };
}

/**
 * Converts semantic units into memory artifacts
 * This is the finalization layer that commits understanding to memory
 */
export class SemanticConversionService {
  /**
   * Convert extracted units to memory artifacts
   */
  async convertUnitsToMemoryArtifacts(
    units: ExtractedUnit[],
    context: ConversionContext
  ): Promise<ConversionResult> {
    const result: ConversionResult = {
      perceptionEntries: [],
      journalEntries: [],
      insights: [],
    };

    for (const unit of units) {
      try {
        // PERCEPTION → perception_entries
        if (unit.type === 'PERCEPTION') {
          const perceptionIds = await this.convertPerceptionToEntry(unit, context);
          result.perceptionEntries.push(...perceptionIds);
        }

        // EXPERIENCE → journal_entries when ONGOING, or when it carries an
        // explicit grounded date (dated life event — see journal floor above).
        // DECISION / CLAIM → journal_entries only with a grounded date.
        // Skip journal entry creation for AI responses (they're interpretations, not facts)
        if (
          (unit.type === 'EXPERIENCE' || unit.type === 'DECISION' || unit.type === 'CLAIM' || unit.type === 'THOUGHT') &&
          unit.metadata?.source !== 'ai_interpretation'
        ) {
          const decision = decideUnitJournal(unit);
          if (decision.shouldJournal) {
            const entryId = await this.convertExperienceToEntry(unit, context, decision);
            if (entryId) {
              result.journalEntries.push(entryId);
            }
          }
        }

        // FEELING → insights (emotional markers)
        if (unit.type === 'FEELING') {
          const insightId = await this.convertFeelingToInsight(unit, context);
          if (insightId) {
            result.insights.push(insightId);
          }
        }

        // THOUGHT → insights (cognitive markers)
        if (unit.type === 'THOUGHT') {
          const insightId = await this.convertThoughtToInsight(unit, context);
          if (insightId) {
            result.insights.push(insightId);
          }
        }
      } catch (error) {
        logger.warn({ error, unitId: unit.id, unitType: unit.type }, 
          'Failed to convert unit to memory artifact (non-blocking)');
      }
    }

    return result;
  }

  /**
   * Convert PERCEPTION unit(s) to perception_entry rows. Delegates the actual
   * subject/content/source/sentiment/impact extraction to
   * perceptionChatService — the same LLM extraction that used to be reachable
   * only from the standalone Gossip Chat modal, now running automatically on
   * ordinary chat once the upstream classifier already flagged this unit as
   * perception-shaped. A hand-rolled regex ("by X" / "from X") used to do this
   * job and missed nearly everything that wasn't phrased that exact way.
   */
  private async convertPerceptionToEntry(
    unit: ExtractedUnit,
    context: ConversionContext
  ): Promise<string[]> {
    try {
      const extraction = await perceptionChatService.extractPerceptionsFromChat(
        context.userId,
        unit.content,
        context.conversationHistory ?? []
      );

      if (extraction.perceptions.length === 0) {
        logger.debug({ unitId: unit.id }, 'No perception content extracted from unit, skipping');
        return [];
      }

      // Fall back to the message-level resolved entities for any perception
      // the LLM's own character lookup didn't already resolve to a person.
      if (context.resolvedEntities?.length) {
        for (const perception of extraction.perceptions) {
          if (perception.subject_person_id) continue;
          const subjectLower = perception.subject_alias.toLowerCase();
          const hit = context.resolvedEntities.find(
            e => e.type === 'PERSON' && e.name && subjectLower.includes(e.name.toLowerCase())
          );
          if (hit) perception.subject_person_id = hit.id;
        }
      }

      const utteranceId = unit.utterance_id ?? context.utteranceId;
      const created = await perceptionChatService.createPerceptionsFromExtraction(
        context.userId,
        extraction,
        {
          source_message_id: context.messageId,
          utterance_id: utteranceId,
          session_id: context.sessionId,
          extracted_unit_id: unit.id,
        }
      );

      logger.info({
        userId: context.userId,
        unitId: unit.id,
        perceptionIds: created.map(p => p.id),
      }, 'Converted PERCEPTION unit to perception_entry');

      return created.map(p => p.id);
    } catch (error) {
      logger.error({ error, unitId: unit.id }, 'Failed to convert PERCEPTION to entry');
      return [];
    }
  }

  /**
   * Convert a journal-worthy unit (EXPERIENCE ongoing/dated, DECISION or
   * CLAIM with a grounded date) to a journal_entry. The entry writer
   * (memoryService.saveEntry) accepts an explicit occurrence `date` +
   * `temporalSource` + `occurrencePrecision`, which is what grounds the entry
   * on the timeline; the same facts are mirrored into metadata
   * (event_date / occurred_at / temporal_source / temporal_expression) for
   * readers that only look there.
   */
  private async convertExperienceToEntry(
    unit: ExtractedUnit,
    context: ConversionContext,
    decision: ExperienceJournalDecision
  ): Promise<string | null> {
    try {
      // Extract tags from content
      const tags = this.extractTags(unit.content);
      if (decision.reason === 'ongoing') tags.push('ongoing');
      else if (decision.reason === 'decision') tags.push('decision', 'planned', 'dated-event');
      else if (decision.reason === 'dated_claim') tags.push('dated-claim', 'dated-event');
      else tags.push('dated-event');

      // Fixed: Use unit's own utterance_id if available
      const utteranceId = unit.utterance_id ?? context.utteranceId;
      const grounded = decision.groundedDate;

      // Idempotent write: refile/backfill produce new extracted units for
      // the same fact, so unit-id provenance alone double-journals. If this
      // user already has a journal entry with the same normalized text and
      // grounded period (or this exact unit), reuse it instead of writing.
      const existingId = await this.findExistingJournalEntry(context.userId, unit, grounded);
      if (existingId) {
        logger.info(
          { userId: context.userId, entryId: existingId, unitId: unit.id },
          'Journal entry already exists for this fact; skipping duplicate write',
        );
        return existingId;
      }

      // Create journal entry
      const entry = await memoryService.saveEntry({
        userId: context.userId,
        content: unit.content,
        tags,
        source: 'chat',
        ...(grounded
          ? {
              date: grounded.date,
              ...(grounded.occurredEnd ? { occurredEnd: grounded.occurredEnd } : {}),
              temporalSource: grounded.temporalSource,
              occurrencePrecision: grounded.precision,
            }
          : {}),
        metadata: {
          temporal_scope: decision.temporalScope,
          journal_reason: decision.reason,
          unit_type: unit.type,
          ...(decision.planned
            ? { planned: true, occurrence_status: 'planned' }
            : {}),
          ...(context.backfill ? { journal_backfill: true } : {}),
          ...(grounded
            ? {
                event_date: grounded.date,
                occurred_at: grounded.date,
                ...(grounded.occurredEnd ? { occurred_end: grounded.occurredEnd } : {}),
                temporal_source: grounded.temporalSource,
                temporal_expression: grounded.expression,
                time_precision: grounded.precision,
              }
            : {}),
          source_message_id: context.messageId,
          utterance_id: utteranceId,
          session_id: context.sessionId,
          extracted_unit_id: unit.id,
          confidence: unit.confidence,
        },
      });

      logger.info({
        userId: context.userId,
        entryId: entry.id,
        reason: decision.reason,
        ...(grounded ? { eventDate: grounded.date } : {}),
        unitType: unit.type,
      }, 'Converted unit to journal_entry');

      return entry.id;
    } catch (error) {
      logger.error({ error, unitId: unit.id }, 'Failed to convert EXPERIENCE to entry');
      return null;
    }
  }

  private async findExistingJournalEntry(
    userId: string,
    unit: ExtractedUnit,
    grounded: GroundedExperienceDate | null,
  ): Promise<string | null> {
    try {
      const key = journalContentKey(unit.content, grounded?.date, grounded?.precision);
      let query = supabaseAdmin
        .from('journal_entries')
        .select('id, content, date, time_precision, metadata')
        .eq('user_id', userId);
      // Bound the scan: same calendar day when dated (period-precision rows
      // share the period start), exact content when undated/ongoing.
      query = grounded
        ? query.gte('date', `${grounded.date}T00:00:00.000Z`).lte(
            'date',
            `${grounded.occurredEnd ?? grounded.date}T23:59:59.999Z`,
          )
        : query.eq('content', unit.content);
      const { data, error } = await query.limit(50);
      if (error || !data) return null;
      for (const row of data as Array<Record<string, any>>) {
        const meta = (row.metadata ?? {}) as Record<string, unknown>;
        // A soft-archived duplicate is not the live copy of the fact.
        if (isSoftArchived(meta)) continue;
        if (meta.extracted_unit_id === unit.id) return String(row.id);
        const rowPrecision =
          typeof row.time_precision === 'string'
            ? row.time_precision === 'day'
              ? 'date'
              : row.time_precision
            : grounded?.precision;
        if (journalContentKey(String(row.content ?? ''), row.date, rowPrecision) === key) {
          return String(row.id);
        }
        // Period-precision duplicate stored at a different day in the period
        // (period-start vs period-end writers): same text + same month/year.
        if (
          grounded &&
          (grounded.precision === 'month' || grounded.precision === 'year') &&
          normalizeJournalContent(String(row.content ?? '')) ===
            normalizeJournalContent(unit.content) &&
          String(row.date ?? '').slice(0, grounded.precision === 'month' ? 7 : 4) ===
            grounded.date.slice(0, grounded.precision === 'month' ? 7 : 4)
        ) {
          return String(row.id);
        }
      }
      return null;
    } catch {
      // Lookup failure must never block journaling.
      return null;
    }
  }

  /**
   * Convert FEELING unit to insight
   */
  private async convertFeelingToInsight(
    unit: ExtractedUnit,
    context: ConversionContext
  ): Promise<string | null> {
    try {
      const intensity = this.inferIntensity(unit.content);

      // Fixed: Use unit's own utterance_id if available
      const utteranceId = unit.utterance_id ?? context.utteranceId;

      const { data: insight, error } = await supabaseAdmin
        .from('insights')
        .insert({
          user_id: context.userId,
          category: 'emotional_state',
          content: unit.content,
          intensity,
          metadata: {
            source_message_id: context.messageId,
            utterance_id: utteranceId,
            session_id: context.sessionId,
            extracted_unit_id: unit.id,
            unit_type: 'FEELING',
          },
          created_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (error) {
        throw error;
      }

      logger.debug({ 
        userId: context.userId, 
        insightId: insight.id 
      }, 'Converted FEELING unit to insight');

      return insight.id;
    } catch (error) {
      logger.warn({ error, unitId: unit.id }, 'Failed to convert FEELING to insight');
      return null;
    }
  }

  /**
   * Convert THOUGHT unit to insight
   */
  private async convertThoughtToInsight(
    unit: ExtractedUnit,
    context: ConversionContext
  ): Promise<string | null> {
    try {
      // Fixed: Use unit's own utterance_id if available
      const utteranceId = unit.utterance_id ?? context.utteranceId;

      const { data: insight, error } = await supabaseAdmin
        .from('insights')
        .insert({
          user_id: context.userId,
          category: 'cognitive_pattern',
          content: unit.content,
          metadata: {
            source_message_id: context.messageId,
            utterance_id: utteranceId,
            session_id: context.sessionId,
            extracted_unit_id: unit.id,
            unit_type: 'THOUGHT',
          },
          created_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (error) {
        throw error;
      }

      logger.debug({ 
        userId: context.userId, 
        insightId: insight.id 
      }, 'Converted THOUGHT unit to insight');

      return insight.id;
    } catch (error) {
      logger.warn({ error, unitId: unit.id }, 'Failed to convert THOUGHT to insight');
      return null;
    }
  }

  // ========== Helper Methods ==========

  /**
   * Infer temporal scope from content
   * Includes isOngoingPattern logic as fallback
   */
  private inferTemporalScope(content: string): 'MOMENT' | 'PERIOD' | 'ONGOING' | 'UNKNOWN' {
    return inferExperienceTemporalScope(content);
  }

  /**
   * Extract tags from content
   */
  private extractTags(content: string): string[] {
    const tags: string[] = [];
    const lower = content.toLowerCase();
    
    // Common tags
    if (lower.includes('family')) tags.push('family');
    if (lower.includes('work') || lower.includes('working')) tags.push('work');
    if (lower.includes('respect') || lower.includes('disrespect')) tags.push('respect');
    if (lower.includes('hand') || lower.includes('hands')) tags.push('hands-on-work');
    
    return tags;
  }

  /**
   * Infer emotional intensity (0.0 to 1.0)
   */
  private inferIntensity(content: string): number {
    const lower = content.toLowerCase();
    
    // High intensity markers
    if (/\b(extremely|incredibly|overwhelming|devastating|crushing)\b/.test(lower)) {
      return 0.9;
    }
    
    // Medium-high
    if (/\b(very|really|quite|pretty)\b/.test(lower)) {
      return 0.7;
    }
    
    // Medium
    if (/\b(somewhat|kind of|a bit)\b/.test(lower)) {
      return 0.5;
    }
    
    // Default medium
    return 0.6;
  }
}

export const semanticConversionService = new SemanticConversionService();
