import type { LifeArc } from './arcService';

const DAY_MS = 86_400_000;

export type LifeArcSuppressionReason =
  | 'occasion'
  | 'explicitly_suppressed'
  | 'missing_start_date'
  | 'invalid_dates'
  | 'single_day_span'
  | 'insufficient_evidence';

export type LifeArcBarEligibility = {
  drawable: boolean;
  reason: LifeArcSuppressionReason | null;
};

export function lifeArcBarEligibility(
  arc: Pick<LifeArc, 'arc_type' | 'start_date' | 'end_date' | 'metadata'> &
    Partial<Pick<LifeArc, 'is_active'>>,
  now: Date = new Date(),
): LifeArcBarEligibility {
  if (arc.arc_type === 'occasion') return { drawable: false, reason: 'occasion' };
  if ((arc.metadata as { omni_draw_bar?: boolean } | null)?.omni_draw_bar === false) {
    return { drawable: false, reason: 'explicitly_suppressed' };
  }
  if (!arc.start_date) return { drawable: false, reason: 'missing_start_date' };

  const start = new Date(arc.start_date).getTime();
  // Open-ended (no end_date) or explicitly active arcs are ongoing: they run
  // start -> today and must draw even though they have no closed span yet.
  // Treating null end as "ends on start date" made current-life arcs
  // (a job started weeks ago, still held) structurally invisible.
  const ongoing = !arc.end_date || arc.is_active === true;
  const end = ongoing ? now.getTime() : new Date(arc.end_date as string).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return { drawable: false, reason: 'invalid_dates' };
  }
  if (!ongoing && Math.round((end - start) / DAY_MS) < 2) {
    return { drawable: false, reason: 'single_day_span' };
  }

  const evidenceCount = Array.isArray((arc.metadata as { source_record_ids?: unknown } | null)?.source_record_ids)
    ? ((arc.metadata as { source_record_ids: unknown[] }).source_record_ids.length)
    : null;
  // Single-moment named eras: entity-anchored proposals admit one
  // present-reaching dated moment ("started at <Org>") and materialize
  // active/open-ended with metadata.present_reaching. Suppressing those
  // for thin evidence made an accepted era vanish with no bar. The guard
  // still applies to every other thin-evidence arc (closed, zero-evidence,
  // or not present-reaching).
  const singleMomentNamedEra =
    evidenceCount === 1 &&
    ongoing &&
    (arc.metadata as { present_reaching?: unknown } | null)?.present_reaching === true;
  if (evidenceCount !== null && evidenceCount < 2 && !singleMomentNamedEra) {
    return { drawable: false, reason: 'insufficient_evidence' };
  }

  return { drawable: true, reason: null };
}
