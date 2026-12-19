/**
 * Consolidate duplicate Moment cards (resolved_events rows) into one survivor.
 *
 * Mirrors the offline `mergeDuplicateResolvedEvents.ts` script's repoint logic
 * (same EVENT_REFS + event_unit_links handling) but exposed as a user-driven
 * single source→target merge, matching the shape of locationMergeService.
 */

import { logger } from '../logger';
import { clusterEligibleForPhysicalMerge } from './chronologyV2/duplicateMergePolicy';
import { clusterDuplicateEvents, type CanonicalizableEvent } from './chronologyV2/eventCanonicalization';
import { supabaseAdmin } from './supabaseClient';

export interface EventMergeReport {
  sourceId: string;
  sourceTitle: string;
  targetId: string;
  targetTitle: string;
}

type EventRow = {
  id: string;
  title: string | null;
  summary: string | null;
  start_time: string | null;
  end_time: string | null;
  confidence: number | null;
  people: string[] | null;
  locations: string[] | null;
  activities: string[] | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  significance_score: number | null;
};

const EVENT_COLUMNS =
  'id, title, summary, start_time, end_time, confidence, people, locations, activities, tags, metadata, significance_score';

// Every table referencing resolved_events.id (from live FK constraints). Kept
// in sync with the EVENT_REFS list in scripts/mergeDuplicateResolvedEvents.ts.
const EVENT_REFS: Array<{ table: string; column: string }> = [
  { table: 'event_mentions', column: 'event_id' },
  { table: 'event_records', column: 'resolved_event_id' },
  { table: 'event_confidence_snapshots', column: 'event_id' },
  { table: 'event_causal_links', column: 'cause_event_id' },
  { table: 'event_causal_links', column: 'effect_event_id' },
  { table: 'event_impacts', column: 'event_id' },
  { table: 'event_continuity_links', column: 'current_event_id' },
  { table: 'event_continuity_links', column: 'past_event_id' },
  { table: 'arc_event_links', column: 'resolved_event_id' },
  { table: 'event_meaning_cache', column: 'event_id' },
];

function mergeUniqueStrings(...lists: Array<string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const value of list ?? []) {
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function richerSummary(a: string | null, b: string | null): string | null {
  const aLen = a?.trim().length ?? 0;
  const bLen = b?.trim().length ?? 0;
  return bLen >= aLen ? b : a;
}

/** Row shape needed to find duplicate Moments (no embedding columns). */
export type EventDuplicateRow = {
  id: string;
  title: string | null;
  summary: string | null;
  start_time: string | null;
  created_at: string;
  people: string[] | null;
  locations: string[] | null;
  activities: string[] | null;
  metadata: Record<string, unknown> | null;
};

export type EventDuplicateGroup = {
  match_type: 'duplicate';
  canonical_name: string;
  reason?: string;
  events: Array<{ id: string; title: string | null; summary: string | null; start_time: string | null }>;
};

type ClusterableRow = CanonicalizableEvent & { row: EventDuplicateRow };

/**
 * Group likely-duplicate Moments for user review, using the same fingerprint
 * clustering and physical-merge policy as mergeDuplicateResolvedEvents.ts.
 * Clusters that policy would refuse to merge (e.g. cross-thread recaps) are
 * not offered. The cluster's canonical member is listed first.
 */
export function buildEventDuplicateGroups(rows: EventDuplicateRow[]): EventDuplicateGroup[] {
  const clusterable: ClusterableRow[] = rows.map((row) => ({
    id: row.id,
    title: row.title ?? '',
    summary: row.summary ?? '',
    // Unanchored events fall back to recording time for proximity purposes.
    time: row.start_time ?? row.created_at,
    peopleIds: row.people ?? [],
    locationIds: row.locations ?? [],
    activityIds: row.activities ?? [],
    row,
  }));

  const groups: EventDuplicateGroup[] = [];
  for (const cluster of clusterDuplicateEvents(clusterable)) {
    if (cluster.members.length < 2) continue;
    const eligibility = clusterEligibleForPhysicalMerge(
      cluster.members.map((m) => ({
        title: m.title,
        summary: m.summary,
        threadId: (m.row.metadata ?? {}).thread_id as string | undefined,
      })),
    );
    if (!eligibility.eligible) continue;
    const ordered = [...cluster.members].sort((a, b) =>
      a.id === cluster.canonicalId ? -1 : b.id === cluster.canonicalId ? 1 : 0,
    );
    groups.push({
      match_type: 'duplicate',
      canonical_name: cluster.title,
      reason: eligibility.reason,
      events: ordered.map((m) => ({
        id: m.row.id,
        title: m.row.title,
        summary: m.row.summary,
        start_time: m.row.start_time,
      })),
    });
  }
  return groups;
}

class EventMergeService {
  async findDuplicateGroups(userId: string): Promise<EventDuplicateGroup[]> {
    const { data, error } = await supabaseAdmin
      .from('resolved_events')
      .select('id, title, summary, start_time, created_at, people, locations, activities, metadata')
      .eq('user_id', userId);
    if (error) throw new Error(`Failed to load moments: ${error.message}`);
    return buildEventDuplicateGroups((data ?? []) as EventDuplicateRow[]);
  }

  /**
   * Repoint one referencing column from a duplicate to the survivor. A bulk
   * update can violate a unique constraint when the survivor already has an
   * equivalent reference — in that case the duplicate's references are
   * redundant and are deleted instead.
   */
  private async repointRefs(table: string, column: string, sourceId: string, targetId: string): Promise<void> {
    const { error } = await supabaseAdmin
      .from(table)
      .update({ [column]: targetId })
      .eq(column, sourceId);
    if (error && /duplicate|unique/i.test(error.message ?? '')) {
      const { error: deleteError } = await supabaseAdmin.from(table).delete().eq(column, sourceId);
      if (deleteError) {
        logger.warn({ deleteError, table, column, sourceId }, '[EventMerge] ref cleanup failed');
      }
    } else if (error) {
      logger.warn({ error, table, column, sourceId }, '[EventMerge] ref repoint failed');
    }
  }

  private async repointUnitLinks(sourceId: string, targetId: string): Promise<void> {
    const { data: links, error } = await supabaseAdmin
      .from('event_unit_links')
      .select('unit_id')
      .eq('event_id', sourceId);
    if (error) {
      logger.warn({ error, sourceId }, '[EventMerge] unit link read failed');
      return;
    }
    for (const link of (links ?? []) as Array<{ unit_id: string }>) {
      await supabaseAdmin
        .from('event_unit_links')
        .upsert({ event_id: targetId, unit_id: link.unit_id }, { onConflict: 'event_id,unit_id', ignoreDuplicates: true });
    }
    const { error: deleteError } = await supabaseAdmin.from('event_unit_links').delete().eq('event_id', sourceId);
    if (deleteError) {
      logger.warn({ deleteError, sourceId }, '[EventMerge] unit link cleanup failed');
    }
  }

  async merge(
    userId: string,
    sourceId: string,
    targetId: string,
    opts: { reason?: string; preserveTarget?: boolean } = {},
  ): Promise<EventMergeReport> {
    if (sourceId === targetId) {
      throw new Error('Cannot merge a moment into itself');
    }

    const [{ data: sourceData, error: sourceErr }, { data: targetData, error: targetErr }] = await Promise.all([
      supabaseAdmin.from('resolved_events').select(EVENT_COLUMNS).eq('id', sourceId).eq('user_id', userId).maybeSingle(),
      supabaseAdmin.from('resolved_events').select(EVENT_COLUMNS).eq('id', targetId).eq('user_id', userId).maybeSingle(),
    ]);
    if (sourceErr) throw new Error(`Failed to load source moment: ${sourceErr.message}`);
    if (targetErr) throw new Error(`Failed to load target moment: ${targetErr.message}`);

    const source = sourceData as EventRow | null;
    const target = targetData as EventRow | null;
    if (!source) throw new Error('Source moment not found');
    if (!target) throw new Error('Target moment not found');

    const preserveTarget = opts.preserveTarget ?? true;
    const title = preserveTarget ? target.title ?? source.title : source.title ?? target.title;
    const summary = richerSummary(target.summary, source.summary);
    const people = mergeUniqueStrings(target.people, source.people);
    const locations = mergeUniqueStrings(target.locations, source.locations);
    const activities = mergeUniqueStrings(target.activities, source.activities);
    const tags = mergeUniqueStrings(target.tags, source.tags);
    const confidence = Math.max(target.confidence ?? 0, source.confidence ?? 0);
    const significanceScore =
      target.significance_score != null || source.significance_score != null
        ? Math.max(target.significance_score ?? 0, source.significance_score ?? 0)
        : null;

    const targetMeta = { ...(target.metadata ?? {}) } as Record<string, unknown>;
    const sourceMeta = { ...(source.metadata ?? {}) } as Record<string, unknown>;
    const priorMerges = Array.isArray(targetMeta.write_time_merges) ? (targetMeta.write_time_merges as unknown[]) : [];

    const { error: updateError } = await supabaseAdmin
      .from('resolved_events')
      .update({
        title,
        summary,
        people,
        locations,
        activities,
        tags,
        confidence,
        ...(significanceScore != null ? { significance_score: significanceScore } : {}),
        start_time: target.start_time ?? source.start_time,
        end_time: target.end_time ?? source.end_time,
        metadata: {
          ...sourceMeta,
          ...targetMeta,
          write_time_merges: [
            ...priorMerges,
            {
              at: new Date().toISOString(),
              via: 'user-merge',
              merged_id: source.id,
              merged_title: source.title,
              reason: opts.reason ?? `Merged "${source.title}" into "${target.title}"`,
            },
          ],
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetId)
      .eq('user_id', userId);
    if (updateError) {
      logger.error({ updateError, sourceId, targetId }, '[EventMerge] survivor update failed');
      throw new Error(`Failed to update moment: ${updateError.message}`);
    }

    await this.repointUnitLinks(sourceId, targetId);
    for (const ref of EVENT_REFS) {
      await this.repointRefs(ref.table, ref.column, sourceId, targetId);
    }

    const { error: deleteError } = await supabaseAdmin
      .from('resolved_events')
      .delete()
      .eq('id', sourceId)
      .eq('user_id', userId);
    if (deleteError) {
      logger.error({ deleteError, sourceId, targetId }, '[EventMerge] source delete failed');
      throw new Error(`Failed to remove merged moment: ${deleteError.message}`);
    }

    const report: EventMergeReport = {
      sourceId,
      sourceTitle: source.title ?? '',
      targetId,
      targetTitle: title ?? target.title ?? '',
    };
    logger.info({ userId, ...report }, '[EventMerge] merge complete');
    return report;
  }
}

export const eventMergeService = new EventMergeService();
