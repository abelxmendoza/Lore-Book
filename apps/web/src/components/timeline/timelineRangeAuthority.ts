/**
 * Canvas range / default scale from trustworthy chronology only.
 * Low-confidence / year-only / import-fallback outliers must not stretch the axis.
 */

import type { ChronologyEntry } from '../../types/timelineV2';
import type { LifeArc } from '../../hooks/useLifeArcs';
import type { TimelineZoomScaleId } from './timelineZoomScale';

const DAY_MS = 86_400_000;

export type RangeCandidate = {
  date: Date;
  confidence: number;
  precision: string;
  eligible: boolean;
};

export function isReliableChronologyEntry(entry: ChronologyEntry): boolean {
  const conf = entry.time_confidence ?? 0;
  const prec = entry.time_precision ?? 'approximate';
  if (conf < 0.6) return false;
  if (prec === 'year') return false;
  if ((entry.tags ?? []).some((t) => /^(recovered|import|imported)$/i.test(t))) return false;
  const t = new Date(entry.start_time).getTime();
  return Number.isFinite(t);
}

/** Occasions and zero-day pseudo-arcs do not define canvas range. */
export function isReliableArcForRange(arc: LifeArc): boolean {
  if (arc.arc_type === 'occasion') return false;
  if (arc.metadata && (arc.metadata as { omni_draw_bar?: boolean }).omni_draw_bar === false) {
    return false;
  }
  if (!arc.start_date) return false;
  const start = new Date(arc.start_date).getTime();
  if (!Number.isFinite(start)) return false;
  // Ongoing arcs (open-ended or active) anchor the range to today.
  if (!arc.end_date || arc.is_active) return start <= Date.now();
  const end = new Date(arc.end_date).getTime();
  if (!Number.isFinite(end)) return false;
  // Prefer multi-day arcs for range; same-day occasions already excluded
  return end - start >= DAY_MS || arc.arc_type === 'work' || arc.arc_type === 'life_era';
}

export function collectReliableDates(
  entries: ChronologyEntry[],
  arcs: LifeArc[],
): Date[] {
  const dates: Date[] = [];
  for (const e of entries) {
    if (!isReliableChronologyEntry(e)) continue;
    dates.push(new Date(e.start_time));
  }
  for (const a of arcs) {
    if (!isReliableArcForRange(a)) continue;
    dates.push(new Date(a.start_date!));
    if (a.end_date) dates.push(new Date(a.end_date));
  }
  return dates.filter((d) => Number.isFinite(d.getTime()));
}

/** Every dated entry/arc, reliability aside — used only when nothing passes
 *  the reliable filter, so real history still anchors the canvas. */
function collectAllDates(entries: ChronologyEntry[], arcs: LifeArc[]): Date[] {
  const dates: Date[] = [];
  for (const e of entries) {
    dates.push(new Date(e.start_time));
  }
  for (const a of arcs) {
    if (a.start_date) dates.push(new Date(a.start_date));
    if (a.end_date) dates.push(new Date(a.end_date));
  }
  return dates.filter((d) => Number.isFinite(d.getTime()));
}

function paddedSpan(
  dates: Date[],
  today: Date,
  usedFallback: boolean,
): { start: Date; end: Date; spanDays: number; usedFallback: boolean } {
  const min = new Date(Math.min(...dates.map((d) => d.getTime())));
  const max = new Date(Math.max(...dates.map((d) => d.getTime()), today.getTime()));
  // Pad a week on each side
  min.setDate(min.getDate() - 7);
  max.setDate(max.getDate() + 7);
  const spanDays = Math.max(14, Math.round((max.getTime() - min.getTime()) / DAY_MS));
  return { start: min, end: max, spanDays, usedFallback };
}

export function computeReliableTimelineSpan(
  entries: ChronologyEntry[],
  arcs: LifeArc[],
  today = new Date(),
): { start: Date; end: Date; spanDays: number; usedFallback: boolean } {
  const dates = collectReliableDates(entries, arcs);
  if (dates.length > 0) return paddedSpan(dates, today, false);

  // Nothing passed the reliability bar (common for older/imported history
  // with low confidence or year-only precision) — fall back to the real
  // span of everything we have rather than collapsing to the last 45 days,
  // which silently clipped genuine history off-canvas.
  const allDates = collectAllDates(entries, arcs);
  if (allDates.length > 0) return paddedSpan(allDates, today, true);

  const start = new Date(today);
  start.setDate(start.getDate() - 45);
  return { start, end: today, spanDays: 45, usedFallback: true };
}

/**
 * Full canvas span — every dated entry/arc, reliability aside. Use this for
 * the swimlane canvas's actual start boundary, not computeReliableTimelineSpan:
 * the reliability filter exists to stop one noisy low-confidence outlier from
 * choosing a bad *default* scale on load, but it isn't a signal that the
 * older content doesn't belong on the canvas. Older, more vaguely-remembered
 * history routinely resolves to year-only precision or lower confidence —
 * that's genuine history, not noise, and picking a wide scale (5 years,
 * Life) is the user explicitly asking to see all of it.
 */
export function computeFullTimelineSpan(
  entries: ChronologyEntry[],
  arcs: LifeArc[],
  today = new Date(),
): { start: Date; end: Date; spanDays: number; usedFallback: boolean } {
  const allDates = collectAllDates(entries, arcs);
  if (allDates.length > 0) return paddedSpan(allDates, today, false);

  const start = new Date(today);
  start.setDate(start.getDate() - 45);
  return { start, end: today, spanDays: 45, usedFallback: true };
}

export function defaultScaleForSpanDays(spanDays: number): TimelineZoomScaleId {
  if (spanDays <= 45) return 'month';
  if (spanDays <= 120) return 'season';
  if (spanDays <= 400) return 'year';
  if (spanDays <= 2000) return 'five-year';
  return 'fit-life';
}

export type SwimlaneArcBarEligibility = NonNullable<LifeArc['bar_eligibility']>;

/** Shared bar decision plus the reason needed by empty states and diagnostics. */
export function getSwimlaneArcBarEligibility(
  arc: LifeArc,
  now: Date = new Date(),
): SwimlaneArcBarEligibility {
  if (arc.bar_eligibility) return arc.bar_eligibility;
  if (arc.arc_type === 'occasion') return { drawable: false, reason: 'occasion' };
  if (arc.metadata && (arc.metadata as { omni_draw_bar?: boolean }).omni_draw_bar === false) {
    return { drawable: false, reason: 'explicitly_suppressed' };
  }
  if (!arc.start_date) return { drawable: false, reason: 'missing_start_date' };
  const start = new Date(arc.start_date).getTime();
  // Mirror of server lifeArcBarEligibility: open-ended or active arcs are
  // ongoing (start -> today) and draw; same-day suppression is closed-only.
  // Future planned arcs are the exception: a future end_date is their real
  // end, and a future start with no end yet must not read as invalid just
  // because "today" precedes it.
  const ongoing = !arc.end_date || arc.is_active === true;
  const declaredEnd = arc.end_date ? new Date(arc.end_date).getTime() : Number.NaN;
  const end = Number.isFinite(declaredEnd) && declaredEnd > now.getTime()
    ? declaredEnd
    : ongoing
      ? Math.max(now.getTime(), start)
      : declaredEnd;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return { drawable: false, reason: 'invalid_dates' };
  }
  if (!ongoing && Math.round((end - start) / DAY_MS) < 2) {
    return { drawable: false, reason: 'single_day_span' };
  }
  const sourceIds = (arc.metadata as { source_record_ids?: unknown } | undefined)?.source_record_ids;
  // Mirror of server: a single-moment present-reaching named era (one
  // source record, ongoing, metadata.present_reaching) draws; other
  // thin-evidence arcs stay suppressed.
  const singleMomentNamedEra =
    Array.isArray(sourceIds) &&
    sourceIds.length === 1 &&
    ongoing &&
    (arc.metadata as { present_reaching?: unknown } | undefined)?.present_reaching === true;
  if (Array.isArray(sourceIds) && sourceIds.length < 2 && !singleMomentNamedEra) {
    return { drawable: false, reason: 'insufficient_evidence' };
  }
  return { drawable: true, reason: null };
}

/** Whether an arc should be drawn as a swimlane duration bar. */
export function shouldDrawSwimlaneArcBar(arc: LifeArc): boolean {
  return getSwimlaneArcBarEligibility(arc).drawable;
}
