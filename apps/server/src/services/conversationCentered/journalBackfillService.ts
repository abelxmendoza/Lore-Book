// =====================================================
// JOURNAL BACKFILL FROM EXTRACTED UNITS
// Purpose: idempotently reprocess stored EXPERIENCE / DECISION / CLAIM
// units that never reached the journal (e.g. extracted before the journal
// floor covered dated decisions/claims, or conversion failed at ingest),
// through the existing semantic conversion. A unit counts as journaled
// when a journal_entries row carries metadata.extracted_unit_id = unit.id
// — the same provenance key conversion writes — so re-running is a no-op
// for units already journaled.
// =====================================================

import { logger } from '../../logger';
import type { ExtractedUnit } from '../../types/conversationCentered';
import { supabaseAdmin } from '../supabaseClient';
import { isSoftArchived } from '../reviewableRecord';

import {
  decideUnitJournal,
  journalContentKey,
  semanticConversionService,
  type ConversionContext,
  type ConversionResult,
} from './semanticConversion';

export const JOURNAL_BACKFILL_UNIT_TYPES = ['EXPERIENCE', 'DECISION', 'CLAIM', 'THOUGHT'] as const;

export type JournalBackfillSummary = {
  /** extracted_units rows examined. */
  scanned: number;
  /** Scanned units that already had a journal entry. */
  alreadyJournaled: number;
  /** Unjournaled units that pass the journal floor. */
  eligible: number;
  /** Units journaled by this run. */
  journaled: number;
  /** Eligible units conversion declined or failed to journal. */
  skipped: number;
  journalEntryIds: string[];
};

export type JournalBackfillContext = {
  messageId: string;
  sessionId: string;
};

export type JournalBackfillDeps = {
  loadJournaledUnitIds: (userId: string) => Promise<Set<string>>;
  /** journalContentKey set of already-journaled facts (refile-proof). */
  loadJournaledContentKeys?: (userId: string) => Promise<Set<string>>;
  loadUnitsPage: (userId: string, offset: number, limit: number) => Promise<ExtractedUnit[]>;
  loadContexts?: (
    userId: string,
    units: ExtractedUnit[],
  ) => Promise<Map<string, JournalBackfillContext>>;
  convert: (units: ExtractedUnit[], context: ConversionContext) => Promise<ConversionResult>;
};

export type JournalBackfillOptions = {
  pageSize?: number;
  maxPages?: number;
  /** Bound journal writes per run; the next run continues where this stopped. */
  maxConvert?: number;
  deps?: Partial<JournalBackfillDeps>;
};

/**
 * Units worth (re)processing: journal-floor types, not already journaled,
 * not deprecated, and passing the same decideUnitJournal floor live ingest
 * uses — backfill must not journal anything ingest would not.
 */
export function selectJournalBackfillCandidates(
  units: ExtractedUnit[],
  journaledUnitIds: Set<string>,
  journaledContentKeys: Set<string> = new Set(),
): ExtractedUnit[] {
  const seen = new Set<string>();
  const seenContent = new Set<string>();
  return units.filter((unit) => {
    if (!unit?.id || seen.has(unit.id)) return false;
    seen.add(unit.id);
    if (!(JOURNAL_BACKFILL_UNIT_TYPES as readonly string[]).includes(unit.type)) return false;
    if (journaledUnitIds.has(unit.id)) return false;
    if (unit.metadata?.deprecated === true) return false;
    const decision = decideUnitJournal(unit);
    if (!decision.shouldJournal) return false;
    // Same fact re-filed as a new unit (or present twice in the scan) must
    // journal once: dedupe on normalized text + grounded period, both
    // against existing journal entries and within this selection.
    const key = journalContentKey(
      unit.content,
      decision.groundedDate?.date,
      decision.groundedDate?.precision,
    );
    if (journaledContentKeys.has(key) || seenContent.has(key)) return false;
    seenContent.add(key);
    return true;
  });
}

async function loadJournaledUnitIds(userId: string): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('journal_entries')
    .select('unit_id:metadata->>extracted_unit_id, archived:metadata->>archived')
    .eq('user_id', userId)
    .not('metadata->>extracted_unit_id', 'is', null)
    .limit(10_000);
  if (error) throw error;
  const ids = new Set<string>();
  for (const row of data ?? []) {
    if ((row as { archived?: unknown }).archived === 'true') continue;
    const unitId = (row as { unit_id?: unknown }).unit_id;
    if (typeof unitId === 'string' && unitId) ids.add(unitId);
  }
  return ids;
}

async function loadJournaledContentKeys(userId: string): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin
    .from('journal_entries')
    .select('content, date, time_precision, metadata')
    .eq('user_id', userId)
    .limit(10_000);
  if (error) throw error;
  const keys = new Set<string>();
  for (const row of data ?? []) {
    const r = row as { content?: unknown; date?: unknown; time_precision?: unknown; metadata?: unknown };
    if (isSoftArchived(r.metadata)) continue;
    if (typeof r.content !== 'string' || !r.content) continue;
    const precision =
      r.time_precision === 'day' ? 'date' : (r.time_precision as string | undefined);
    keys.add(
      journalContentKey(r.content, typeof r.date === 'string' ? r.date : null, precision),
    );
  }
  return keys;
}

async function loadUnitsPage(
  userId: string,
  offset: number,
  limit: number,
): Promise<ExtractedUnit[]> {
  const { data, error } = await supabaseAdmin
    .from('extracted_units')
    .select(
      'id, utterance_id, user_id, type, content, confidence, temporal_context, entity_ids, created_at, metadata',
    )
    .eq('user_id', userId)
    .in('type', [...JOURNAL_BACKFILL_UNIT_TYPES])
    .is('superseded_at', null)
    .order('created_at', { ascending: true })
    .range(offset, offset + limit - 1);
  if (error) throw error;
  return (data ?? []) as ExtractedUnit[];
}

/**
 * Recover message/session provenance: extracted_units.utterance_id →
 * utterances.message_id → conversation_messages.session_id (chat_messages
 * fallback). Missing links degrade to empty provenance, never block journaling.
 */
async function loadContexts(
  userId: string,
  units: ExtractedUnit[],
): Promise<Map<string, JournalBackfillContext>> {
  const contexts = new Map<string, JournalBackfillContext>();
  try {
    const utteranceIds = [...new Set(units.map((unit) => unit.utterance_id).filter(Boolean))];
    if (utteranceIds.length === 0) return contexts;
    const { data: utterances } = await supabaseAdmin
      .from('utterances')
      .select('id, message_id')
      .eq('user_id', userId)
      .in('id', utteranceIds);
    const messageByUtterance = new Map<string, string>();
    for (const row of utterances ?? []) {
      if (row.id && row.message_id) messageByUtterance.set(String(row.id), String(row.message_id));
    }
    const messageIds = [...new Set(messageByUtterance.values())];
    const sessionByMessage = new Map<string, string>();
    if (messageIds.length > 0) {
      for (const table of ['conversation_messages', 'chat_messages'] as const) {
        const missing = messageIds.filter((id) => !sessionByMessage.has(id));
        if (missing.length === 0) break;
        const { data: messages } = await supabaseAdmin
          .from(table)
          .select('id, session_id')
          .eq('user_id', userId)
          .in('id', missing);
        for (const row of messages ?? []) {
          if (row.id && row.session_id) sessionByMessage.set(String(row.id), String(row.session_id));
        }
      }
    }
    for (const unit of units) {
      const messageId = messageByUtterance.get(unit.utterance_id) ?? '';
      contexts.set(unit.id, {
        messageId,
        sessionId: sessionByMessage.get(messageId) ?? '',
      });
    }
  } catch (error) {
    logger.warn({ error, userId }, 'Journal backfill provenance lookup failed; continuing');
  }
  return contexts;
}

const defaultDeps: JournalBackfillDeps = {
  loadJournaledUnitIds,
  loadJournaledContentKeys,
  loadUnitsPage,
  loadContexts,
  convert: (units, context) => semanticConversionService.convertUnitsToMemoryArtifacts(units, context),
};

export async function backfillJournalFromExtractedUnits(
  userId: string,
  options: JournalBackfillOptions = {},
): Promise<JournalBackfillSummary> {
  const deps: JournalBackfillDeps = { ...defaultDeps, ...(options.deps ?? {}) };
  const pageSize = Math.max(1, options.pageSize ?? 500);
  const maxPages = Math.max(1, options.maxPages ?? 10);
  const maxConvert = Math.max(0, options.maxConvert ?? 100);
  const summary: JournalBackfillSummary = {
    scanned: 0,
    alreadyJournaled: 0,
    eligible: 0,
    journaled: 0,
    skipped: 0,
    journalEntryIds: [],
  };

  const journaledUnitIds = await deps.loadJournaledUnitIds(userId);
  const journaledContentKeys = deps.loadJournaledContentKeys
    ? await deps.loadJournaledContentKeys(userId).catch(() => new Set<string>())
    : new Set<string>();

  for (let page = 0; page < maxPages; page += 1) {
    if (summary.journaled >= maxConvert) break;
    const units = await deps.loadUnitsPage(userId, page * pageSize, pageSize);
    if (units.length === 0) break;
    summary.scanned += units.length;
    summary.alreadyJournaled += units.filter((unit) => journaledUnitIds.has(unit.id)).length;

    const candidates = selectJournalBackfillCandidates(units, journaledUnitIds, journaledContentKeys);
    summary.eligible += candidates.length;
    if (candidates.length > 0) {
      const contexts = deps.loadContexts
        ? await deps.loadContexts(userId, candidates)
        : new Map<string, JournalBackfillContext>();
      for (const unit of candidates) {
        if (summary.journaled >= maxConvert) break;
        const provenance = contexts.get(unit.id);
        const result = await deps.convert([unit], {
          userId,
          messageId: provenance?.messageId ?? '',
          sessionId: provenance?.sessionId ?? '',
          utteranceId: unit.utterance_id,
          backfill: true,
        });
        if (result.journalEntries.length > 0) {
          summary.journaled += 1;
          summary.journalEntryIds.push(...result.journalEntries);
          // Idempotent within the run even if the unit reappears on a later page.
          journaledUnitIds.add(unit.id);
          const decision = decideUnitJournal(unit);
          journaledContentKeys.add(
            journalContentKey(
              unit.content,
              decision.groundedDate?.date,
              decision.groundedDate?.precision,
            ),
          );
        } else {
          summary.skipped += 1;
        }
      }
    }
    if (units.length < pageSize) break;
  }

  logger.info({ userId, ...summary }, 'Journal backfill from extracted units complete');
  return summary;
}
