/**
 * Chronology grouping — distinguish and group lore by when it happened.
 *
 * Pure functions, no I/O. Rules that must never regress:
 *  - Occurred date is the only grouping clock. Posted/imported/recorded
 *    dates never group, sort, or extend a range; unresolved stays undated.
 *  - Undated sorts/groups last and is labeled, never silently dated.
 *  - Future/impossible occurred dates are rejected (undated + flagged).
 *  - A story that merely mentions an entity ("before X", "near X") is
 *    tiered `mentioned`, not `about`; entity date ranges come from the
 *    about tier only, so tangential lore cannot fake a 12-year span.
 *  - Duplicate rows (same normalized content) collapse to one reference
 *    with a duplicate count; the same content under different occurred
 *    dates is a contradiction to flag, never a silent pick.
 *  - Same-name people are distinguished by alias + context + time, and
 *    ambiguity is flagged for owner confirm — never guessed.
 */

export type ReferenceTier = 'about' | 'mentioned' | 'linked-only';

export type ChronologyReference = {
  citationId: string;
  title: string;
  excerpt: string;
  occurredAt: string | null;
  provenance: string;
};

export type GroupedReference<T extends ChronologyReference> = T & {
  tier: ReferenceTier;
  tierScore: number;
  duplicateCount: number;
  duplicateCitationIds: string[];
  provenances: string[];
};

export type TimeGroup<T extends ChronologyReference> = {
  /** Stable key: era name, `2026`, `2026-11`, `weekend:2026-11-14`, `undated`. */
  key: string;
  label: string;
  kind: 'era' | 'year' | 'month' | 'weekend' | 'undated';
  startAt: string | null;
  endAt: string | null;
  references: Array<GroupedReference<T>>;
};

export type EraRange = { name: string; startAt: string; endAt?: string | null };

export type ChronologyFlag = {
  kind:
    | 'future-or-impossible-date'
    | 'same-content-different-dates'
    | 'mentioned-before-about-range'
    | 'ambiguous-same-name';
  citationId?: string;
  detail: string;
};

/** Valid occurred date or null. Future (>1 day) and unparseable reject. */
export function validOccurredAt(
  value: string | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const time = Date.parse(trimmed);
  if (Number.isNaN(time)) return null;
  if (time > now + 24 * 60 * 60 * 1000) return null;
  // Reject impossible calendar dates Date.parse may roll over (2026-02-31).
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (
      d.getUTCFullYear() !== +m[1] ||
      d.getUTCMonth() !== +m[2] - 1 ||
      d.getUTCDate() !== +m[3]
    ) {
      return null;
    }
  }
  return trimmed;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function nameBoundaryCount(text: string, name: string): number {
  const trimmed = name.trim();
  if (!text || !trimmed) return 0;
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}_])`,
    'giu',
  );
  return [...text.matchAll(re)].length;
}

/**
 * Incidental-mention patterns: the entity is a landmark/anchor for a story
 * about something else ("studio near X", "longest role before X",
 * "driving home from X", "close to X"). These must not nest as `about`.
 */
const INCIDENTAL_BEFORE = [
  'before', 'after', 'near', 'close to', 'next to', 'by', 'from', 'since',
  'until', 'outside', 'around', 'past', 'beyond',
];

export function classifyReferenceTier(
  ref: Pick<ChronologyReference, 'title' | 'excerpt'>,
  entityNames: string[],
): { tier: ReferenceTier; score: number } {
  const names = entityNames.map((n) => n.trim()).filter((n) => n.length >= 2);
  const title = ref.title ?? '';
  const excerpt = ref.excerpt ?? '';
  const titleHits = names.reduce((sum, n) => sum + nameBoundaryCount(title, n), 0);
  const excerptHits = names.reduce((sum, n) => sum + nameBoundaryCount(excerpt, n), 0);
  if (titleHits === 0 && excerptHits === 0) return { tier: 'linked-only', score: 0 };

  let score = 0;
  if (titleHits > 0) score += 0.5;
  // First sentence of the excerpt is the subject slot.
  const firstSentence = excerpt.split(/(?<=[.!?])\s+/)[0] ?? '';
  if (names.some((n) => nameBoundaryCount(firstSentence, n) > 0)) score += 0.3;
  if (excerptHits >= 2) score += 0.2;
  else if (excerptHits === 1) score += 0.1;

  // Incidental anchor usage caps the tier at `mentioned` unless the title
  // itself is about the entity.
  const haystack = `${title} ${excerpt}`;
  const incidentalHits = names.reduce(
    (sum, n) =>
      sum +
      INCIDENTAL_BEFORE.reduce((inner, prep) => {
        const re = new RegExp(
          `(?<![\\p{L}\\p{N}_])${escapeRegExp(prep)}\\s+(?:the\\s+)?${escapeRegExp(n)}(?![\\p{L}\\p{N}_])`,
          'giu',
        );
        return inner + [...haystack.matchAll(re)].length;
      }, 0),
    0,
  );
  if (incidentalHits > 0 && incidentalHits >= titleHits + excerptHits) {
    // Every mention is an anchor ("before X", "near X") — even when the
    // title is just the story's first line repeating that anchor.
    score = Math.min(score, 0.35);
  } else if (incidentalHits > 0) score -= 0.15;

  score = Math.max(0, Math.min(1, Math.round(score * 100) / 100));
  return { tier: score >= 0.6 ? 'about' : 'mentioned', score };
}

/** Normalized content key: case/punctuation/whitespace-insensitive. */
export function contentDedupeKey(ref: Pick<ChronologyReference, 'title' | 'excerpt'>): string {
  const text = `${ref.title} ${ref.excerpt}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return text;
}

/**
 * Collapse duplicate rows. Same content + same occurred date = duplicate
 * (keep earliest citation, count the rest, union provenance). Same content
 * + different occurred dates = contradiction flag; both rows survive so the
 * owner/truth gate decides — never a silent pick.
 */
export function dedupeReferences<T extends ChronologyReference>(
  references: T[],
  entityNames: string[],
  now: number = Date.now(),
): { references: Array<GroupedReference<T>>; flags: ChronologyFlag[] } {
  const flags: ChronologyFlag[] = [];
  const byKey = new Map<string, GroupedReference<T>>();
  const datesByKey = new Map<string, Set<string>>();

  for (const ref of references) {
    const occurredAt = validOccurredAt(ref.occurredAt, now);
    if (ref.occurredAt && !occurredAt) {
      flags.push({
        kind: 'future-or-impossible-date',
        citationId: ref.citationId,
        detail: `Occurred date "${ref.occurredAt}" is future/impossible; shown undated.`,
      });
    }
    const normalized = { ...ref, occurredAt };
    const key = contentDedupeKey(normalized) || `citation:${ref.citationId}`;
    const dateKey = occurredAt ? occurredAt.slice(0, 10) : 'undated';
    const seenDates = datesByKey.get(key) ?? new Set<string>();
    seenDates.add(dateKey);
    datesByKey.set(key, seenDates);

    const existing = byKey.get(`${key}|${dateKey}`);
    if (existing) {
      existing.duplicateCount += 1;
      existing.duplicateCitationIds.push(ref.citationId);
      if (!existing.provenances.includes(ref.provenance)) {
        existing.provenances.push(ref.provenance);
      }
      continue;
    }
    const { tier, score } = classifyReferenceTier(normalized, entityNames);
    byKey.set(`${key}|${dateKey}`, {
      ...normalized,
      tier,
      tierScore: score,
      duplicateCount: 0,
      duplicateCitationIds: [],
      provenances: [ref.provenance],
    });
  }

  for (const [key, dates] of datesByKey) {
    const realDates = [...dates].filter((d) => d !== 'undated');
    if (realDates.length > 1) {
      flags.push({
        kind: 'same-content-different-dates',
        detail: `Same story filed under ${realDates.sort().join(' and ')}: "${key.slice(0, 80)}…" — needs confirm, not auto-picked.`,
      });
    }
  }

  const deduped = [...byKey.values()].sort(compareChronology);
  return { references: deduped, flags };
}

/** Dated oldest→newest, undated last; tier breaks same-day ties (about first). */
export function compareChronology(
  a: Pick<ChronologyReference, 'occurredAt' | 'title'> & { tier?: ReferenceTier },
  b: Pick<ChronologyReference, 'occurredAt' | 'title'> & { tier?: ReferenceTier },
): number {
  if (a.occurredAt && b.occurredAt) {
    const byDate = a.occurredAt.localeCompare(b.occurredAt);
    if (byDate !== 0) return byDate;
  } else if (a.occurredAt) return -1;
  else if (b.occurredAt) return 1;
  const tierRank = { about: 0, mentioned: 1, 'linked-only': 2 } as const;
  const byTier = (tierRank[a.tier ?? 'mentioned'] ?? 1) - (tierRank[b.tier ?? 'mentioned'] ?? 1);
  return byTier !== 0 ? byTier : a.title.localeCompare(b.title);
}

/**
 * Entity date range from the about tier only. Mentioned/linked-only rows
 * outside that range are flagged, not allowed to extend it. Falls back to
 * mentioned tier only when nothing is `about` (honest, still dated).
 */
export function aboutTierRange<T extends ChronologyReference>(
  references: Array<GroupedReference<T>>,
): {
  firstAt: string | null;
  lastAt: string | null;
  rangeLabel: string;
  flags: ChronologyFlag[];
} {
  const datedAbout = references.filter((r) => r.tier === 'about' && r.occurredAt);
  const dated = datedAbout.length
    ? datedAbout
    : references.filter((r) => r.tier !== 'linked-only' && r.occurredAt);
  const sorted = [...dated].sort(compareChronology);
  const firstAt = sorted[0]?.occurredAt ?? null;
  const lastAt = sorted[sorted.length - 1]?.occurredAt ?? null;
  const flags: ChronologyFlag[] = [];
  if (firstAt && datedAbout.length) {
    for (const ref of references) {
      if (ref.tier !== 'about' && ref.occurredAt && ref.occurredAt < firstAt) {
        flags.push({
          kind: 'mentioned-before-about-range',
          citationId: ref.citationId,
          detail: `"${ref.title.slice(0, 60)}" (${ref.occurredAt.slice(0, 10)}) mentions the entity before its about-range starts ${firstAt.slice(0, 10)}; kept as a mention, range unchanged.`,
        });
      }
    }
  }
  const rangeLabel =
    firstAt && lastAt
      ? firstAt.slice(0, 10) === lastAt.slice(0, 10)
        ? firstAt.slice(0, 10)
        : `${firstAt.slice(0, 10)} → ${lastAt.slice(0, 10)}`
      : 'No dated references yet';
  return { firstAt, lastAt, rangeLabel, flags };
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Saturday (UTC) of the weekend containing a date; Sun belongs to prior Sat. */
export function weekendKey(occurredAt: string): { key: string; label: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(occurredAt);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const dow = d.getUTCDay(); // 0 Sun … 6 Sat
  if (dow !== 0 && dow !== 6) return null;
  const saturday = new Date(d);
  if (dow === 0) saturday.setUTCDate(d.getUTCDate() - 1);
  const sat = saturday.toISOString().slice(0, 10);
  const sunday = new Date(saturday);
  sunday.setUTCDate(saturday.getUTCDate() + 1);
  const sun = sunday.toISOString().slice(0, 10);
  return { key: `weekend:${sat}`, label: `Weekend of ${sat} → ${sun}` };
}

/**
 * Group references by time at the requested granularity. Era grouping uses
 * caller-supplied era ranges (canonical eras); a reference outside every
 * era falls into its year group, never forced into an era. Undated is
 * always its own last group.
 */
export function groupReferencesByTime<T extends ChronologyReference>(
  references: Array<GroupedReference<T>>,
  granularity: 'era' | 'year' | 'month' | 'weekend',
  eras: EraRange[] = [],
): Array<TimeGroup<T>> {
  const sortedEras = [...eras]
    .filter((e) => validOccurredAt(e.startAt))
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const groups = new Map<string, TimeGroup<T>>();

  const push = (group: Omit<TimeGroup<T>, 'references'>, ref: GroupedReference<T>) => {
    const existing = groups.get(group.key);
    if (existing) existing.references.push(ref);
    else groups.set(group.key, { ...group, references: [ref] });
  };

  for (const ref of [...references].sort(compareChronology)) {
    if (!ref.occurredAt) {
      push(
        { key: 'undated', label: 'Undated', kind: 'undated', startAt: null, endAt: null },
        ref,
      );
      continue;
    }
    const day = ref.occurredAt.slice(0, 10);
    if (granularity === 'era') {
      const era = sortedEras.find(
        (e) => day >= e.startAt.slice(0, 10) && (!e.endAt || day <= e.endAt.slice(0, 10)),
      );
      if (era) {
        push(
          {
            key: `era:${era.name}`,
            label: era.name,
            kind: 'era',
            startAt: era.startAt.slice(0, 10),
            endAt: era.endAt ? era.endAt.slice(0, 10) : null,
          },
          ref,
        );
        continue;
      }
      // Outside every era: honest year bucket, not a forced era.
      push(
        { key: day.slice(0, 4), label: day.slice(0, 4), kind: 'year', startAt: `${day.slice(0, 4)}-01-01`, endAt: `${day.slice(0, 4)}-12-31` },
        ref,
      );
    } else if (granularity === 'month') {
      const ym = day.slice(0, 7);
      push(
        {
          key: ym,
          label: `${MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`,
          kind: 'month',
          startAt: `${ym}-01`,
          endAt: null,
        },
        ref,
      );
    } else if (granularity === 'weekend') {
      const weekend = weekendKey(day);
      if (weekend) {
        push(
          { key: weekend.key, label: weekend.label, kind: 'weekend', startAt: weekend.key.slice(8), endAt: null },
          ref,
        );
      } else {
        const ym = day.slice(0, 7);
        push(
          { key: ym, label: `${MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`, kind: 'month', startAt: `${ym}-01`, endAt: null },
          ref,
        );
      }
    } else {
      push(
        { key: day.slice(0, 4), label: day.slice(0, 4), kind: 'year', startAt: `${day.slice(0, 4)}-01-01`, endAt: `${day.slice(0, 4)}-12-31` },
        ref,
      );
    }
  }

  return [...groups.values()].sort((a, b) => {
    if (a.kind === 'undated') return 1;
    if (b.kind === 'undated') return -1;
    return (a.startAt ?? '').localeCompare(b.startAt ?? '');
  });
}

export type SameNameCandidate = {
  id: string;
  name: string;
  aliases?: string[];
  /** Context terms recorded for this person (relation, place, org…). */
  contextTerms?: string[];
  /** Known active range; mentions far outside it score down, never out. */
  activeFrom?: string | null;
  activeTo?: string | null;
};

/**
 * Distinguish same-name people by alias, context, and time. Exact alias
 * match (e.g. a stage name) wins decisively; relation/context terms and
 * era overlap break ties. A close call returns `ambiguous: true` with no
 * pick — the owner confirms, the system never guesses who someone is.
 */
export function distinguishSameName(
  mention: { text: string; occurredAt?: string | null },
  candidates: SameNameCandidate[],
): {
  pick: SameNameCandidate | null;
  ambiguous: boolean;
  scores: Array<{ id: string; name: string; score: number; reasons: string[] }>;
  flag: ChronologyFlag | null;
} {
  const scores = candidates.map((candidate) => {
    let score = 0;
    const reasons: string[] = [];
    for (const alias of candidate.aliases ?? []) {
      if (alias.trim() && nameBoundaryCount(mention.text, alias) > 0) {
        score += 5;
        reasons.push(`alias "${alias}" in text`);
      }
    }
    if (nameBoundaryCount(mention.text, candidate.name) > 0) {
      score += 2;
      reasons.push(`full name "${candidate.name}" in text`);
    }
    for (const term of candidate.contextTerms ?? []) {
      if (term.trim() && nameBoundaryCount(mention.text, term) > 0) {
        score += 2;
        reasons.push(`context "${term}"`);
      }
    }
    const day = mention.occurredAt ? validOccurredAt(mention.occurredAt) : null;
    if (day) {
      const d = day.slice(0, 10);
      if (candidate.activeFrom && d < candidate.activeFrom.slice(0, 10)) {
        score -= 2;
        reasons.push(`before known range (${candidate.activeFrom.slice(0, 10)})`);
      } else if (candidate.activeTo && d > candidate.activeTo.slice(0, 10)) {
        score -= 2;
        reasons.push(`after known range (${candidate.activeTo.slice(0, 10)})`);
      } else if (candidate.activeFrom || candidate.activeTo) {
        score += 1;
        reasons.push('inside known time range');
      }
    }
    return { id: candidate.id, name: candidate.name, score, reasons };
  });

  const ranked = [...scores].sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const second = ranked[1];
  const ambiguous = !top || top.score <= 0 || (second !== undefined && top.score - second.score < 2);
  return {
    pick: ambiguous ? null : candidates.find((c) => c.id === top.id) ?? null,
    ambiguous,
    scores,
    flag: ambiguous
      ? {
          kind: 'ambiguous-same-name',
          detail: `Same-name mention could be ${candidates.map((c) => c.name).join(' or ')}; owner confirm needed, not guessed.`,
        }
      : null,
  };
}
