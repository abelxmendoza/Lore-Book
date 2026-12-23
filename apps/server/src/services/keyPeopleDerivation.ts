/**
 * Key-people derivation — "People who matter" must reflect current canon,
 * not whichever stale materialized rows carry the most old evidence.
 *
 * Generic rules only (no hardcoded names):
 *  - Self never surfaces.
 *  - Ended / blocked / estranged / archived relationships never surface.
 *  - Negative-sentiment or antagonist/enemy records never surface.
 *  - One-night / casual-past contacts never surface as "mattering":
 *    a one-night-stand archetype/type is excluded outright, and a casual
 *    depth with no recent interaction (or almost no evidence) is excluded.
 *  - Ranking weighs evidence strength, closeness/strength, relationship
 *    kind, and last-interaction recency — recent canon outranks old volume.
 */

export type KeyPersonCandidate = {
  name: string;
  relationship: string;
  status: string;
  isSelf?: boolean;
  archetype?: string | null;
  sentiment?: string | null;
  closenessScore?: number | null;
  strength?: number | null;
  evidenceCount?: number;
  /** ISO date of last interaction / perception / relationship update. */
  lastInteractionAt?: string | null;
  relationshipDepth?: string | null;
  proximityLevel?: string | null;
  characterStatus?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type KeyPerson = {
  name: string;
  relationship: string;
  status: string;
};

const EXCLUDED_STATUSES = new Set([
  'ended', 'blocked', 'estranged', 'archived', 'inactive', 'deleted',
  'superseded', 'pending_deletion', 'reclassified', 'cut_off', 'no_contact',
]);

const NEGATIVE_SENTIMENTS = new Set([
  'negative', 'hostile', 'antagonistic', 'harmful', 'toxic', 'strained',
]);

const EXCLUDED_ARCHETYPES = new Set([
  'one_night_stand', 'antagonist', 'enemy', 'nemesis', 'rival',
]);

const CASUAL_PAST_TYPE_RE =
  /\b(one[_\s-]?night(?:[_\s-]?stand)?|hookup|hook[_\s-]?up|casual[_\s-]?(?:past|encounter|fling)|fling)\b/i;

const BLOCKED_TEXT_RE =
  /\b(blocked|cut (?:them |him |her )?off|no contact|not on speaking terms|kicked (?:me|us) out)\b/i;

const CASUAL_RECENCY_WINDOW_MS = 180 * 86_400_000;

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function metadataFlag(meta: Record<string, unknown> | null | undefined, keys: string[]): boolean {
  if (!meta) return false;
  return keys.some((key) => {
    const value = meta[key];
    if (value === true) return true;
    if (value && typeof value === 'object' && (value as { value?: unknown }).value === true) return true;
    return false;
  });
}

function metadataText(meta: Record<string, unknown> | null | undefined): string {
  if (!meta) return '';
  return ['relationship_note', 'status_note', 'blocked_reason', 'notes']
    .map((key) => (typeof meta[key] === 'string' ? (meta[key] as string) : ''))
    .join(' ');
}

export function isExcludedFromKeyPeople(candidate: KeyPersonCandidate, nowMs: number): boolean {
  if (candidate.isSelf) return true;
  if (!candidate.name.trim()) return true;
  if (EXCLUDED_STATUSES.has(norm(candidate.status))) return true;
  if (EXCLUDED_STATUSES.has(norm(candidate.characterStatus))) return true;
  if (NEGATIVE_SENTIMENTS.has(norm(candidate.sentiment))) return true;

  const archetypes = norm(candidate.archetype).split(',').map((a) => a.trim()).filter(Boolean);
  if (archetypes.some((a) => EXCLUDED_ARCHETYPES.has(a))) return true;
  if (CASUAL_PAST_TYPE_RE.test(candidate.relationship)) return true;

  if (metadataFlag(candidate.metadata, ['blocked', 'is_blocked', 'do_not_surface', 'excluded_from_key_people'])) {
    return true;
  }
  if (BLOCKED_TEXT_RE.test(metadataText(candidate.metadata))) return true;

  // Casual depth only "matters" with recent, repeated evidence. A casual
  // contact last seen long ago (or barely evidenced) is archive, not present.
  if (norm(candidate.relationshipDepth) === 'casual') {
    const lastMs = candidate.lastInteractionAt ? Date.parse(candidate.lastInteractionAt) : NaN;
    const recent = Number.isFinite(lastMs) && nowMs - lastMs <= CASUAL_RECENCY_WINDOW_MS;
    if (!recent || (candidate.evidenceCount ?? 0) < 3) return true;
  }

  return false;
}

function relationshipKindBonus(relationship: string, archetype?: string | null): number {
  const text = `${relationship} ${archetype ?? ''}`.toLowerCase();
  if (/\b(family|parent|mother|father|mom|dad|sibling|brother|sister|cousin|grand|aunt|uncle|spouse|partner)\b/.test(text)) return 12;
  if (/\b(friend|close|confidant|mentor)\b/.test(text)) return 8;
  if (/\b(colleague|coworker|co-worker|professional|manager|work|teammate)\b/.test(text)) return 6;
  if (/\b(acquaintance|promoter|community|member)\b/.test(text)) return -6;
  return 0;
}

export function scoreKeyPerson(candidate: KeyPersonCandidate, nowMs: number): number {
  const evidence = Math.log1p(Math.max(0, candidate.evidenceCount ?? 0)) * 10;
  const closeness = (candidate.closenessScore ?? 0) * 2;
  const strength = (candidate.strength ?? 0) / 5;
  let recency = 0;
  if (candidate.lastInteractionAt) {
    const ageDays = (nowMs - Date.parse(candidate.lastInteractionAt)) / 86_400_000;
    if (Number.isFinite(ageDays)) {
      // Full weight inside ~2 weeks, decaying to ~0 by ~1 year.
      recency = Math.max(0, 20 * Math.exp(-Math.max(0, ageDays) / 120));
    }
  }
  const proximity = norm(candidate.proximityLevel) === 'close' ? 6
    : norm(candidate.proximityLevel) === 'distant' ? -6 : 0;
  return evidence + closeness + strength + recency + proximity
    + relationshipKindBonus(candidate.relationship, candidate.archetype);
}

export function deriveKeyPeople(
  candidates: KeyPersonCandidate[],
  options: { limit?: number; nowMs?: number } = {},
): KeyPerson[] {
  const nowMs = options.nowMs ?? Date.now();
  const limit = options.limit ?? 4;
  const byName = new Map<string, { candidate: KeyPersonCandidate; score: number }>();

  for (const candidate of candidates) {
    if (isExcludedFromKeyPeople(candidate, nowMs)) continue;
    const key = candidate.name.trim().toLowerCase().replace(/\s+/g, ' ');
    const score = scoreKeyPerson(candidate, nowMs);
    const existing = byName.get(key);
    if (!existing || score > existing.score) byName.set(key, { candidate, score });
  }

  return [...byName.values()]
    .sort((a, b) => b.score - a.score || a.candidate.name.localeCompare(b.candidate.name))
    .slice(0, limit)
    .map(({ candidate }) => ({
      name: candidate.name,
      relationship: candidate.relationship,
      status: candidate.status,
    }));
}
