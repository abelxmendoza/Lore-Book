/**
 * Honest event-time formatting: display exactly as much precision as the
 * evidence supports, never fake clock precision inherited from timestamps.
 */
import { format, parseISO } from 'date-fns';

export type TemporalEventLike = {
  start_time?: string | null;
  temporal_precision?: string | null;
  temporal_status?: string | null;
  timezone?: string | null;
};

function seasonOf(month: number): string {
  if (month <= 1 || month === 11) return 'Winter';
  if (month <= 4) return 'Spring';
  if (month <= 7) return 'Summer';
  return 'Fall';
}

export function formatEventTime(event: TemporalEventLike, opts: { full?: boolean } = {}): string {
  const { start_time, temporal_precision, temporal_status } = event;
  if (!start_time || temporal_precision === 'unknown' || temporal_status === 'unanchored') {
    return 'Date unknown';
  }
  let d: Date;
  try {
    d = parseISO(start_time);
    if (Number.isNaN(d.getTime())) return 'Date unknown';
  } catch {
    return 'Date unknown';
  }

  const approx =
    temporal_status === 'approximate' || temporal_status === 'ambiguous' ? '~' : '';

  // Day/month/year precision is a calendar date stored at UTC midnight;
  // local formatting shifts it back a day west of UTC (Mar 3 -> Mar 2).
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12));
  switch (temporal_precision) {
    case 'exact':
      // UTC-midnight exact is a calendar date (schema default precision),
      // not a real clock time — local format shifts Mar 3 to Mar 2.
      if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0)
        return approx + format(utc, opts.full ? 'EEEE, MMMM d, yyyy' : 'MMM d, yyyy');
      return approx + format(d, opts.full ? 'EEEE, MMMM d, yyyy · h:mm a' : 'MMM d, yyyy h:mm a');
    case 'time_of_day':
    case 'date':
    case 'day':
    case 'approximate':
      return approx + format(utc, opts.full ? 'EEEE, MMMM d, yyyy' : 'MMM d, yyyy');
    case 'month':
      return approx + format(utc, 'MMMM yyyy');
    case 'season':
      return `${approx}${seasonOf(d.getUTCMonth())} ${format(utc, 'yyyy')}`;
    case 'year':
      return approx + format(utc, 'yyyy');
    default:
      // Legacy rows without precision metadata: show the date but never the
      // fabricated clock time.
      return approx + format(d.getUTCHours()===0&&d.getUTCMinutes()===0?utc:d, opts.full ? 'EEEE, MMMM d, yyyy' : 'MMM d, yyyy');
  }
}
