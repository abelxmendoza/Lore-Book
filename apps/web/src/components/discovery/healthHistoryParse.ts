/**
 * Health import — Apple Health (export.xml) / Health Connect / Google Fit
 * exports become aggregate era stories, never raw health detail.
 *
 * Privacy contract (stricter than every other importer):
 * - Aggregate eras only: one dated story per year saying how active that
 *   year was (workout counts by broad activity, days with recorded
 *   activity). No per-day values ever become lore.
 * - Allowlist, not blocklist: only workout types and the mere presence of
 *   step/distance/active-energy/sleep/mindfulness records on a day are
 *   counted. Weight, heart rate, blood pressure, glucose, oxygen,
 *   menstrual/sexual-health, lab, medication, and every other record type
 *   is ignored unread — its values are never parsed into lore.
 * - No device names, no source app names, no birth date / sex / blood type
 *   from the export header.
 * - Parsed in the browser; preview first; duplicates merge and the Memory
 *   Review Queue guards canon. Provenance import:apple-health or
 *   import:health-connect.
 *
 * HONESTY: built from the documented export shapes and synthetic fixtures,
 * not yet tested against a real Apple Health / Health Connect export.
 * Preview-before-import is the safety net.
 */

import type { ImportLoreEntry } from './importLoreParse';

export type HealthParseResult = {
  entries: ImportLoreEntry[];
  /** Records/workouts counted (allowlisted types only). */
  counted: number;
  /** Records ignored because their type is never lore. */
  ignoredSensitive: number;
  years: number[];
  provenance: 'import:apple-health' | 'import:health-connect';
};

type YearBucket = {
  workouts: Map<string, number>;
  workoutTotal: number;
  activeDays: Set<string>;
  sleepNights: Set<string>;
  mindfulSessions: number;
  earliest: string;
};

const ACTIVITY_LABEL: Record<string, string> = {
  Running: 'running',
  Walking: 'walking',
  Cycling: 'cycling',
  Swimming: 'swimming',
  Hiking: 'hiking',
  Yoga: 'yoga',
  TraditionalStrengthTraining: 'strength training',
  FunctionalStrengthTraining: 'strength training',
  CoreTraining: 'core training',
  HighIntensityIntervalTraining: 'interval training',
  Elliptical: 'elliptical',
  Rowing: 'rowing',
  StairClimbing: 'stair climbing',
  Dance: 'dance',
  MartialArts: 'martial arts',
  Boxing: 'boxing',
  Climbing: 'climbing',
  SurfingSports: 'surfing',
  Snowboarding: 'snowboarding',
  DownhillSkiing: 'skiing',
  CrossCountrySkiing: 'cross-country skiing',
  SkatingSports: 'skating',
  Basketball: 'basketball',
  Soccer: 'soccer',
  Tennis: 'tennis',
  Other: 'other workouts',
};

/** Record types whose mere presence on a day may be counted (never values). */
const PRESENCE_TYPES = new Set([
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierDistanceWalkingRunning',
  'HKQuantityTypeIdentifierDistanceCycling',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierFlightsClimbed',
  'HKQuantityTypeIdentifierAppleExerciseTime',
]);

function bucketFor(map: Map<number, YearBucket>, date: Date): YearBucket {
  const year = date.getUTCFullYear();
  let bucket = map.get(year);
  if (!bucket) {
    bucket = {
      workouts: new Map(),
      workoutTotal: 0,
      activeDays: new Set(),
      sleepNights: new Set(),
      mindfulSessions: 0,
      earliest: date.toISOString().slice(0, 10),
    };
    map.set(year, bucket);
  }
  const day = date.toISOString().slice(0, 10);
  if (day < bucket.earliest) bucket.earliest = day;
  return bucket;
}

function parseHealthDate(value: string): Date | null {
  // Apple: "2024-03-01 08:00:00 -0800"; ISO strings also occur.
  const normalized = value.trim().replace(' ', 'T').replace(/ ([+-]\d{4})$/, '$1');
  const d = new Date(normalized.includes('T') ? normalized : value);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  return year >= 1990 && year <= 2100 ? d : null;
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : null;
}

function bucketsToEntries(
  buckets: Map<number, YearBucket>,
  provenance: HealthParseResult['provenance'],
  label: string,
): ImportLoreEntry[] {
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .filter(([, b]) => b.workoutTotal > 0 || b.activeDays.size >= 7 || b.sleepNights.size >= 7)
    .map(([year, b]) => {
      const top = [...b.workouts.entries()]
        .sort((a, c) => c[1] - a[1])
        .slice(0, 3)
        .map(([kind, n]) => `${kind} (${n})`);
      const parts: string[] = [];
      if (b.workoutTotal > 0) {
        parts.push(
          `${b.workoutTotal} recorded workout${b.workoutTotal === 1 ? '' : 's'}` +
            (top.length ? `, mostly ${top.join(', ')}` : ''),
        );
      }
      if (b.activeDays.size > 0) parts.push(`activity recorded on ${b.activeDays.size} days`);
      if (b.sleepNights.size >= 7) parts.push(`sleep tracked on ${b.sleepNights.size} nights`);
      if (b.mindfulSessions > 0) {
        parts.push(`${b.mindfulSessions} mindfulness session${b.mindfulSessions === 1 ? '' : 's'}`);
      }
      return {
        text: `In ${year}, my ${label} export shows a health era of ${parts.join(', ')}. (Aggregate only — no raw health measurements were imported.)`,
        occurredAt: b.earliest,
        source: provenance,
      };
    });
}

/** Parse Apple Health export.xml text (already read in the browser). */
export function parseAppleHealthXml(raw: string): HealthParseResult {
  const buckets = new Map<number, YearBucket>();
  const seen = new Set<string>();
  let counted = 0;
  let ignoredSensitive = 0;

  // Workouts: broad activity + date only; duration/energy/distance ignored.
  for (const m of raw.matchAll(/<Workout\b[^>]*>/g)) {
    const tag = m[0];
    const type = attr(tag, 'workoutActivityType') ?? '';
    const start = attr(tag, 'startDate');
    if (!start) continue;
    const date = parseHealthDate(start);
    if (!date) continue;
    const key = `w|${type}|${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = type.replace(/^HKWorkoutActivityType/, '');
    const label = ACTIVITY_LABEL[kind] ?? 'other workouts';
    const bucket = bucketFor(buckets, date);
    bucket.workouts.set(label, (bucket.workouts.get(label) ?? 0) + 1);
    bucket.workoutTotal += 1;
    bucket.activeDays.add(date.toISOString().slice(0, 10));
    counted += 1;
  }

  for (const m of raw.matchAll(/<Record\b[^>]*>/g)) {
    const tag = m[0];
    const type = attr(tag, 'type') ?? '';
    const isPresence = PRESENCE_TYPES.has(type);
    const isSleep = type === 'HKCategoryTypeIdentifierSleepAnalysis';
    const isMindful = type === 'HKCategoryTypeIdentifierMindfulSession';
    if (!isPresence && !isSleep && !isMindful) {
      // Weight, heart rate, BP, glucose, menstrual, labs, …: never lore.
      ignoredSensitive += 1;
      continue;
    }
    const start = attr(tag, 'startDate');
    if (!start) continue;
    const date = parseHealthDate(start);
    if (!date) continue;
    const key = `r|${type}|${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = bucketFor(buckets, date);
    const day = date.toISOString().slice(0, 10);
    if (isSleep) bucket.sleepNights.add(day);
    else if (isMindful) bucket.mindfulSessions += 1;
    else bucket.activeDays.add(day);
    counted += 1;
  }

  const provenance = 'import:apple-health' as const;
  return {
    entries: bucketsToEntries(buckets, provenance, 'Apple Health'),
    counted,
    ignoredSensitive,
    years: [...buckets.keys()].sort((a, b) => a - b),
    provenance,
  };
}

const CONNECT_EXERCISE: Record<string, string> = {
  running: 'running',
  walking: 'walking',
  cycling: 'cycling',
  biking: 'cycling',
  swimming: 'swimming',
  hiking: 'hiking',
  yoga: 'yoga',
  strength_training: 'strength training',
  weightlifting: 'strength training',
  rowing: 'rowing',
  dancing: 'dance',
  martial_arts: 'martial arts',
  boxing: 'boxing',
  climbing: 'climbing',
  basketball: 'basketball',
  soccer: 'soccer',
  tennis: 'tennis',
};

/**
 * Parse a Health Connect / Google Fit style JSON export: an array (or
 * {records:[…]}) of {type|dataType, startTime|start_time|date,
 * exerciseType?}. Same allowlist: exercise sessions and day-presence of
 * steps/distance/sleep/mindfulness only; every measurement value ignored.
 */
export function parseHealthConnectJson(raw: string): HealthParseResult {
  const buckets = new Map<number, YearBucket>();
  const seen = new Set<string>();
  let counted = 0;
  let ignoredSensitive = 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as Record<string, unknown> | null)?.records)
      ? ((parsed as Record<string, unknown>).records as unknown[])
      : [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const type = String(rec.type ?? rec.dataType ?? rec.recordType ?? '').toLowerCase();
    const startRaw = rec.startTime ?? rec.start_time ?? rec.startDate ?? rec.date;
    const date =
      typeof startRaw === 'string'
        ? parseHealthDate(startRaw)
        : typeof startRaw === 'number'
          ? new Date(startRaw < 1e12 ? startRaw * 1000 : startRaw)
          : null;
    if (!date || Number.isNaN(date.getTime())) continue;
    const isExercise = /exercise|workout|activity_session/.test(type);
    const isSleep = /sleep/.test(type);
    const isMindful = /mindful|meditation/.test(type);
    const isPresence = /steps|distance|active_calories|floors/.test(type);
    if (!isExercise && !isSleep && !isMindful && !isPresence) {
      ignoredSensitive += 1;
      continue;
    }
    const exercise = String(rec.exerciseType ?? rec.exercise_type ?? rec.activity ?? '')
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const key = `${type}|${date.toISOString()}|${exercise}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = bucketFor(buckets, date);
    const day = date.toISOString().slice(0, 10);
    if (isExercise) {
      const label = CONNECT_EXERCISE[exercise] ?? 'other workouts';
      bucket.workouts.set(label, (bucket.workouts.get(label) ?? 0) + 1);
      bucket.workoutTotal += 1;
      bucket.activeDays.add(day);
    } else if (isSleep) bucket.sleepNights.add(day);
    else if (isMindful) bucket.mindfulSessions += 1;
    else bucket.activeDays.add(day);
    counted += 1;
  }

  const provenance = 'import:health-connect' as const;
  return {
    entries: bucketsToEntries(buckets, provenance, 'Health Connect'),
    counted,
    ignoredSensitive,
    years: [...buckets.keys()].sort((a, b) => a - b),
    provenance,
  };
}

export function isHealthFile(name: string, raw: string): boolean {
  const head = raw.slice(0, 20_000);
  if (/export\.xml$/i.test(name) && /<HealthData[\s>]/.test(head)) return true;
  if (/HK(Quantity|Category|Workout)/.test(head) && /<Record\b|<Workout\b/.test(head)) return true;
  if (/health[-_ ]?connect/i.test(name) && /\.json$/i.test(name)) return true;
  return (
    /\.json$/i.test(name) &&
    /"(exercise|steps|sleep)[A-Za-z]*"\s*:/.test(head) &&
    /"(startTime|start_time)"\s*:/.test(head)
  );
}

/** Zip member predicate: only export.xml from an Apple Health export zip. */
export function isHealthZipMember(name: string): boolean {
  return /(^|\/)export\.xml$/i.test(name);
}

export function parseHealthHistory(name: string, raw: string): HealthParseResult {
  if (/<HealthData[\s>]/.test(raw.slice(0, 20_000)) || /<Workout\b|<Record\b/.test(raw.slice(0, 50_000))) {
    return parseAppleHealthXml(raw);
  }
  void name;
  return parseHealthConnectJson(raw);
}
