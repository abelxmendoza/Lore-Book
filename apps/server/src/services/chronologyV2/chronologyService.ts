import { logger } from '../../logger';
import type { MemoryEntry } from '../../types';
import { supabaseAdmin } from '../supabaseClient';
import { isReviewPending, isSoftArchived } from '../reviewableRecord';

export type TimePrecision = 'exact' | 'day' | 'month' | 'year' | 'approximate';

type ChronologyMemoryEntry = MemoryEntry & {
  end_time?: string | null;
  time_precision?: TimePrecision | null;
  time_confidence?: number | null;
};

export interface ChronologyEntry {
  id: string;
  user_id: string;
  journal_entry_id: string;
  start_time: string;
  end_time?: string | null;
  time_precision: TimePrecision;
  time_confidence: number;
  content: string;
  timeline_memberships: string[]; // Timeline IDs
  timeline_names?: string[]; // Timeline names (optional, populated by backend)
  /** Original Life Log source (chat, calendar, manual, etc.). */
  source_type?: string;
  /** Independent clocks used by the canonical temporal adapter. */
  recorded_at?: string | null;
  mentioned_at?: string | null;
  temporal_source?: string;
  tags?: string[];
  metadata?: Record<string, unknown> | null;
}

export interface ChronologyOverlap {
  entry1_id: string;
  entry2_id: string;
  overlap_start: string;
  overlap_end: string;
  overlap_duration_days: number;
}

export interface ChronologyConstraint {
  type: 'impossible_overlap' | 'contradiction' | 'gap' | 'precision_mismatch';
  entry_id?: string;
  entry_ids?: string[];
  message: string;
  severity: 'warning' | 'error';
}

export interface TimeBucket {
  year?: number;
  month?: string; // YYYY-MM format
  decade?: number;
  entry_count: number;
  entries: ChronologyEntry[];
}

function computeChronologyBuckets(startTime: Date): {
  year_bucket: number;
  month_bucket: string;
  decade_bucket: number;
} {
  const year = startTime.getUTCFullYear();
  const month = new Date(Date.UTC(year, startTime.getUTCMonth(), 1)).toISOString().slice(0, 10);
  return {
    year_bucket: year,
    month_bucket: month,
    decade_bucket: Math.floor(year / 10) * 10,
  };
}

export class ChronologyService {
  /**
   * Backfill chronology_index from journal_entries.
   * Needed for entries created before the sync trigger existed.
   */
  async backfillChronologyIndex(userId: string): Promise<number> {
    try {
      const { data: entries, error } = await supabaseAdmin
        .from('journal_entries')
        .select('id, user_id, date, end_time, time_precision, content, metadata')
        .eq('user_id', userId);

      if (error) {
        logger.error({ error, userId }, 'Failed to load journal entries for chronology backfill');
        return 0;
      }
      if (!entries?.length) return 0;

      const rows = entries.flatMap((entry: any) => {
        // No date means no occurrence index row. created_at remains recording
        // provenance and must never be promoted into event time here.
        if (!entry.date) return [];
        // A non-null date with an explicit recording_fallback tag (a
        // low-confidence write-time stamp, not real occurrence evidence —
        // see memoryService.saveEntry) must not backfill into the index as
        // if it were a dated occurrence either.
        const meta = (entry.metadata ?? {}) as Record<string, unknown>;
        if (meta.temporal_source === 'recording_fallback') return [];
        // Soft-archived duplicates stay out of the index backfill.
        if (isSoftArchived(meta)) return [];
        const startIso = entry.date;
        const buckets = computeChronologyBuckets(new Date(startIso));
        return [{
          user_id: userId,
          journal_entry_id: entry.id,
          start_time: startIso,
          end_time: entry.end_time ?? null,
          time_precision: entry.time_precision ?? 'unknown',
          ...buckets,
        }];
      });

      if (!rows.length) return 0;

      const { error: upsertError } = await supabaseAdmin
        .from('chronology_index')
        .upsert(rows, { onConflict: 'user_id,journal_entry_id' });

      if (upsertError) {
        logger.error({ error: upsertError, userId }, 'Failed to upsert chronology_index backfill');
        return 0;
      }

      logger.info({ userId, count: rows.length }, 'Backfilled chronology_index from journal_entries');
      return rows.length;
    } catch (error) {
      logger.error({ error, userId }, 'Error in backfillChronologyIndex');
      return 0;
    }
  }

  /**
   * Get chronological order of all memories for a user
   * Optionally filter by timeline IDs
   */
  /**
   * Journal entries with no known occurrence date (journal_entries.date IS
   * NULL): X posts, passing thoughts, opinions, or talk about the future.
   * They are not in chronology_index on purpose. Returned here keyed by when
   * they were said (metadata.mentionedAt, else created_at) so a timeline can
   * show them as "said on" items without treating that time as occurrence.
   * start_time is the said-on time; temporal_source is always
   * 'recording_fallback'.
   */
  async getUndatedEntries(
    userId: string,
    startTime?: string,
    endTime?: string,
    limit = 500,
  ): Promise<ChronologyEntry[]> {
    // A post is synced after it is written, so created_at >= said-on time.
    // Filtering created_at >= start is therefore safe; the precise window
    // check on the said-on time happens below.
    let data: any[] | null = null;
    try {
      let query = supabaseAdmin
        .from('journal_entries')
        .select('id, user_id, content, source, tags, created_at, metadata, time_confidence')
        .eq('user_id', userId)
        .is('date', null)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (startTime) query = query.gte('created_at', startTime);
      const result = await query;
      if (result.error) throw result.error;
      data = result.data as any[] | null;
    } catch (error) {
      // The undated tray is supplementary: never fail a timeline over it.
      logger.warn({ error, userId }, 'Failed to load undated journal entries');
      return [];
    }
    const lower = startTime ? Date.parse(startTime) : -Infinity;
    const upper = endTime ? Date.parse(endTime) : Infinity;
    const rows: ChronologyEntry[] = [];
    for (const journal of (data ?? []) as any[]) {
      const metadata = (journal.metadata ?? {}) as Record<string, unknown>;
      if (isSoftArchived(metadata)) continue;
      const mentioned = typeof metadata.mentionedAt === 'string' ? metadata.mentionedAt : null;
      const saidAt = mentioned && Number.isFinite(Date.parse(mentioned)) ? mentioned : journal.created_at;
      const at = Date.parse(saidAt ?? '');
      if (!Number.isFinite(at) || at < lower || at > upper) continue;
      rows.push({
        id: `undated:${journal.id}`,
        user_id: journal.user_id,
        journal_entry_id: journal.id,
        start_time: new Date(at).toISOString(),
        end_time: null,
        time_precision: 'unknown' as TimePrecision,
        time_confidence: typeof journal.time_confidence === 'number' ? journal.time_confidence : 0.05,
        content: journal.content || '',
        source_type: journal.source || 'manual',
        recorded_at: journal.created_at ?? null,
        mentioned_at: new Date(at).toISOString(),
        temporal_source: 'recording_fallback',
        tags: journal.tags || [],
        metadata,
        timeline_memberships: [],
      });
    }
    return rows.sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  }

  async getChronologicalOrder(
    userId: string,
    startTime?: string,
    endTime?: string,
    timelineIds?: string[],
    options: { includeReviewPending?: boolean } = {},
  ): Promise<ChronologyEntry[]> {
    try {
      const runQuery = async () => {
        let query = supabaseAdmin
          .from('chronology_index')
          .select(`
            *,
            journal_entries!inner(id, content, user_id, source, tags, date, created_at, metadata, time_confidence)
          `)
          .eq('user_id', userId)
          .order('start_time', { ascending: true });

        if (startTime) {
          query = query.gte('start_time', startTime);
        }
        if (endTime) {
          query = query.lte('start_time', endTime);
        }

        return query;
      };

      let { data, error } = await runQuery();

      if (error) {
        logger.error({ error, userId }, 'Failed to get chronological order');
        throw error;
      }

      // Journal entries may exist without index rows (pre-trigger data, or
      // rows written while the sync trigger was absent). Backfilling only
      // when the index is EMPTY left later journal entries permanently
      // invisible once any index row existed — compare counts instead.
      let needsBackfill = !data?.length;
      if (!needsBackfill && !startTime && !endTime) {
        try {
          const { count } = await supabaseAdmin
            .from('journal_entries')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .not('date', 'is', null)
            // Archived duplicates keep index rows but are filtered on read;
            // do not count them as missing-from-index forever.
            .or('metadata->>archived.is.null,metadata->>archived.neq.true');
          needsBackfill = typeof count === 'number' && count > (data?.length ?? 0);
        } catch {
          // Count check is best-effort; the indexed rows still serve.
        }
      }
      if (needsBackfill) {
        const backfilled = await this.backfillChronologyIndex(userId);
        if (backfilled > 0) {
          ({ data, error } = await runQuery());
          if (error) {
            logger.error({ error, userId }, 'Failed to get chronological order after backfill');
            throw error;
          }
        }
      }

      // Get timeline memberships for each entry
      const entryIds = (data || []).map((row: any) => row.journal_entry_id);
      const memberships = await this.getTimelineMembershipsForEntries(userId, entryIds);

      // Get timeline names for all unique timeline IDs
      const allTimelineIds = new Set<string>();
      Object.values(memberships).forEach((ids: string[]) => {
        ids.forEach(id => allTimelineIds.add(id));
      });
      const timelineNames = await this.getTimelineNames(userId, Array.from(allTimelineIds));

      // Filter by timeline IDs if provided
      let filteredData = (data || []).filter((row: any) => {
        const metadata = row.journal_entries?.metadata;
        if (isSoftArchived(metadata)) return false;
        return options.includeReviewPending || !isReviewPending(metadata);
      });
      if (timelineIds && timelineIds.length > 0) {
        filteredData = filteredData.filter((row: any) => {
          const entryMemberships = memberships[row.journal_entry_id] || [];
          return entryMemberships.some((tid: string) => timelineIds.includes(tid));
        });
      }

      return filteredData.map((row: any) => {
        const journal = row.journal_entries ?? {};
        const metadata = (journal.metadata ?? {}) as Record<string, unknown>;
        const sourceType = journal.source || 'manual';
        // journal_entries.time_confidence (populated at save time by
        // memoryService — see MemoryEntry.time_confidence) is the real signal
        // for whether `date` is occurrence evidence or a write-time fallback.
        // Previously this read `row.time_confidence`, a column that does not
        // exist on chronology_index (nor was it joined from journal_entries),
        // so it was always undefined and silently treated as full confidence
        // (1.0) regardless of source — the exact gap the temporal-authority
        // audit flagged: a manual entry defaulted to 'user_stated' even when
        // its date was a silent now() stamp.
        const timeConfidence = typeof journal.time_confidence === 'number' ? journal.time_confidence : 1.0;
        const inferredTemporalSource =
          typeof metadata.temporal_source === 'string'
            ? metadata.temporal_source
            : timeConfidence < 0.3
              ? 'recording_fallback'
              : /calendar|document|photo/i.test(sourceType)
                ? 'document_stated'
                : /chat|conversation|import/i.test(sourceType)
                  ? 'recording_fallback'
                  : 'user_stated';
        return {
        id: row.id,
        user_id: row.user_id,
        journal_entry_id: row.journal_entry_id,
        start_time: row.start_time,
        end_time: row.end_time,
        time_precision: row.time_precision,
        time_confidence: timeConfidence,
        content: journal.content || '',
        source_type: sourceType,
        recorded_at: journal.created_at ?? null,
        mentioned_at:
          typeof metadata.mentionedAt === 'string'
            ? metadata.mentionedAt
            : /chat|conversation/i.test(sourceType)
              ? journal.created_at ?? null
              : null,
        temporal_source: inferredTemporalSource,
        tags: journal.tags || [],
        metadata,
        timeline_memberships: memberships[row.journal_entry_id] || [],
        timeline_names: (memberships[row.journal_entry_id] || []).map((tid: string) => timelineNames[tid] || 'Unknown Timeline')
        };
      });
    } catch (error) {
      logger.error({ error, userId }, 'Error in getChronologicalOrder');
      throw error;
    }
  }

  /**
   * Detect overlapping memories
   */
  async detectOverlaps(userId: string, entryId?: string): Promise<ChronologyOverlap[]> {
    try {
      // Get all entries with time ranges
      let query = supabaseAdmin
        .from('chronology_index')
        .select('*')
        .eq('user_id', userId)
        .not('end_time', 'is', null);

      if (entryId) {
        query = query.eq('journal_entry_id', entryId);
      }

      const { data, error } = await query;

      if (error) {
        logger.error({ error, userId }, 'Failed to detect overlaps');
        throw error;
      }

      const entries = (data || []).filter(
        (e: any) => e.start_time && e.end_time
      ) as Array<{
        journal_entry_id: string;
        start_time: string;
        end_time: string;
      }>;

      const overlaps: ChronologyOverlap[] = [];

      // Check all pairs for overlaps
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          const entry1 = entries[i];
          const entry2 = entries[j];

          const overlap = this.calculateOverlap(
            entry1.start_time,
            entry1.end_time,
            entry2.start_time,
            entry2.end_time
          );

          if (overlap) {
            overlaps.push({
              entry1_id: entry1.journal_entry_id,
              entry2_id: entry2.journal_entry_id,
              overlap_start: overlap.start,
              overlap_end: overlap.end,
              overlap_duration_days: overlap.durationDays
            });
          }
        }
      }

      return overlaps;
    } catch (error) {
      logger.error({ error, userId }, 'Error in detectOverlaps');
      throw error;
    }
  }

  /**
   * Validate chronology for an entry
   */
  async validateChronology(entry: ChronologyMemoryEntry): Promise<ChronologyConstraint[]> {
    const constraints: ChronologyConstraint[] = [];

    try {
      // Check if entry has valid time data
      if (!entry.date) {
        constraints.push({
          type: 'gap',
          entry_id: entry.id,
          message: 'Entry missing date',
          severity: 'error'
        });
        return constraints;
      }

      // Check for impossible overlaps (e.g., two full-time jobs at same time)
      if (entry.end_time) {
        const overlaps = await this.detectOverlaps(entry.user_id, entry.id);
        
        // Filter for potentially problematic overlaps
        const problematic = overlaps.filter(o => {
          // Check if entries have conflicting metadata (e.g., both marked as full-time jobs)
          // This is a simplified check - could be enhanced with metadata analysis
          return o.overlap_duration_days > 30; // Overlap longer than 30 days
        });

        problematic.forEach(overlap => {
          constraints.push({
            type: 'impossible_overlap',
            entry_ids: [entry.id, overlap.entry1_id === entry.id ? overlap.entry2_id : overlap.entry1_id],
            message: `Potential impossible overlap detected (${overlap.overlap_duration_days} days)`,
            severity: 'warning'
          });
        });
      }

      // Check precision consistency
      if (entry.time_precision && entry.time_precision !== 'exact') {
        // If precision is approximate, confidence should be lower
        if (entry.time_confidence && entry.time_confidence > 0.8 && entry.time_precision === 'approximate') {
          constraints.push({
            type: 'precision_mismatch',
            entry_id: entry.id,
            message: 'High confidence with approximate precision may be inconsistent',
            severity: 'warning'
          });
        }
      }

      return constraints;
    } catch (error) {
      logger.error({ error, entryId: entry.id }, 'Error in validateChronology');
      return constraints;
    }
  }

  /**
   * Get memories grouped by time scale (buckets)
   */
  async getTimeBuckets(
    userId: string,
    resolution: 'decade' | 'year' | 'month' = 'year'
  ): Promise<TimeBucket[]> {
    try {
      let groupBy: string;
      let selectFields: string;

      switch (resolution) {
        case 'decade':
          groupBy = 'decade_bucket';
          selectFields = 'decade_bucket, COUNT(*) as entry_count';
          break;
        case 'year':
          groupBy = 'year_bucket';
          selectFields = 'year_bucket, COUNT(*) as entry_count';
          break;
        case 'month':
          groupBy = 'month_bucket';
          selectFields = 'month_bucket, COUNT(*) as entry_count';
          break;
        default:
          groupBy = 'year_bucket';
          selectFields = 'year_bucket, COUNT(*) as entry_count';
      }

      const { data, error } = await supabaseAdmin
        .from('chronology_index')
        .select(`
          ${groupBy},
          journal_entry_id,
          start_time,
          end_time,
          time_precision,
          journal_entries!inner(id, content)
        `)
        .eq('user_id', userId)
        .order(groupBy, { ascending: true });

      if (error) {
        logger.error({ error, userId }, 'Failed to get time buckets');
        throw error;
      }

      // Group by bucket
      const buckets = new Map<string, TimeBucket>();

      (data || []).forEach((row: any) => {
        const bucketKey = String(row[groupBy]);
        
        if (!buckets.has(bucketKey)) {
          buckets.set(bucketKey, {
            [resolution === 'decade' ? 'decade' : resolution === 'year' ? 'year' : 'month']: 
              resolution === 'month' ? bucketKey : parseInt(bucketKey),
            entry_count: 0,
            entries: []
          });
        }

        const bucket = buckets.get(bucketKey)!;
        bucket.entry_count++;
        bucket.entries.push({
          id: row.id,
          user_id: userId,
          journal_entry_id: row.journal_entry_id,
          start_time: row.start_time,
          end_time: row.end_time,
          time_precision: row.time_precision,
          time_confidence: 1.0,
          content: row.journal_entries?.content || '',
          timeline_memberships: []
        });
      });

      return Array.from(buckets.values());
    } catch (error) {
      logger.error({ error, userId }, 'Error in getTimeBuckets');
      throw error;
    }
  }

  /**
   * Get timeline memberships for entries
   */
  private async getTimelineMembershipsForEntries(
    userId: string,
    entryIds: string[]
  ): Promise<Record<string, string[]>> {
    if (entryIds.length === 0) {
      return {};
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('timeline_memberships')
        .select('journal_entry_id, timeline_id')
        .eq('user_id', userId)
        .in('journal_entry_id', entryIds);

      if (error) {
        logger.error({ error }, 'Failed to get timeline memberships');
        return {};
      }

      const memberships: Record<string, string[]> = {};
      (data || []).forEach((row: any) => {
        if (!memberships[row.journal_entry_id]) {
          memberships[row.journal_entry_id] = [];
        }
        memberships[row.journal_entry_id].push(row.timeline_id);
      });

      return memberships;
    } catch (error) {
      logger.error({ error }, 'Error getting timeline memberships');
      return {};
    }
  }

  /**
   * Get timeline names for timeline IDs
   */
  private async getTimelineNames(
    userId: string,
    timelineIds: string[]
  ): Promise<Record<string, string>> {
    if (timelineIds.length === 0) {
      return {};
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('timelines')
        .select('id, title')
        .eq('user_id', userId)
        .in('id', timelineIds);

      if (error) {
        logger.error({ error }, 'Failed to get timeline names');
        return {};
      }

      const names: Record<string, string> = {};
      (data || []).forEach((row: any) => {
        names[row.id] = row.title;
      });

      return names;
    } catch (error) {
      logger.error({ error }, 'Error getting timeline names');
      return {};
    }
  }

  /**
   * Calculate overlap between two time ranges
   */
  private calculateOverlap(
    start1: string,
    end1: string,
    start2: string,
    end2: string
  ): { start: string; end: string; durationDays: number } | null {
    const s1 = new Date(start1).getTime();
    const e1 = new Date(end1).getTime();
    const s2 = new Date(start2).getTime();
    const e2 = new Date(end2).getTime();

    const overlapStart = Math.max(s1, s2);
    const overlapEnd = Math.min(e1, e2);

    if (overlapStart < overlapEnd) {
      const durationMs = overlapEnd - overlapStart;
      const durationDays = durationMs / (1000 * 60 * 60 * 24);

      return {
        start: new Date(overlapStart).toISOString(),
        end: new Date(overlapEnd).toISOString(),
        durationDays
      };
    }

    return null;
  }
}

export const chronologyService = new ChronologyService();
