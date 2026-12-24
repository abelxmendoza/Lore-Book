/**
 * Relationship-depth derivation — kinship/relationship evidence beats a
 * stale `mentioned_only` tag.
 *
 * A character can be born `mentioned_only` (chat promotion seed) and then
 * gain real relationship evidence through a different pipeline than the one
 * that upgrades depth: the kinship writer stamps `kinship_label` /
 * `relationship_to_user` / archetype `family` (which is what the Family
 * surface reads, so Family shows "Mother" correctly), while
 * `relationship_depth` — the only field the Characters card tag reads —
 * stays `mentioned_only` forever. The entity-facts upgrade that would fix
 * it bails out once an archetype exists, so whichever pipeline runs first
 * wins and depth never catches up.
 *
 * This pure derivation is the single precedence rule every surface shares:
 * a stored non-`mentioned_only` depth is never overwritten (user edits and
 * estrangement downgrades stand), but `mentioned_only`/missing depth with
 * kinship or relationship evidence on record derives to a real depth.
 * Specific kinship derives `close` (matching the entity-facts family
 * default); a generic "family" stamp or a non-kin relationship derives
 * `moderate` (matching the entity-facts non-family default) — enough to
 * retire the "only mentioned, no real relationship" claim without
 * overclaiming closeness the evidence does not carry.
 */

export type RelationshipDepth =
  | 'close'
  | 'moderate'
  | 'casual'
  | 'acquaintance'
  | 'mentioned_only';

export type RelationshipDepthEvidence = {
  /** Stored characters.relationship_depth, if any. */
  storedDepth?: string | null;
  archetype?: string | null;
  role?: string | null;
  metadata?: Record<string, unknown> | null;
  relationshipTypes?: Array<string | null | undefined>;
  tags?: Array<string | null | undefined>;
  /** Top-level characters.summary (not metadata.summary) — may carry "my mother …". */
  summary?: string | null;
  /** Top-level characters.context_of_mention — may carry "my mother …". */
  contextOfMention?: string | null;
  /** "What I Know" entity-fact texts for this character. */
  factTexts?: Array<string | null | undefined>;
  /** "What I Know" entity-fact categories (e.g. family, mother). */
  factCategories?: Array<string | null | undefined>;
};

const KINSHIP_VALUES = new Set([
  'mother', 'father', 'parent', 'sibling', 'brother', 'sister',
  'daughter', 'son', 'child', 'cousin', 'aunt', 'uncle',
  'grandmother', 'grandfather', 'grandparent', 'grandchild',
  'grandson', 'granddaughter', 'niece', 'nephew',
  'step_parent', 'stepmother', 'stepfather', 'stepmom', 'stepdad',
  'step_sibling', 'half_sibling', 'spouse', 'wife', 'husband',
  'godmother', 'godfather', 'godparent',
]);

const KINSHIP_ALIASES: Record<string, string> = {
  mom: 'mother',
  mama: 'mother',
  mommy: 'mother',
  dad: 'father',
  papa: 'father',
  daddy: 'father',
  grandma: 'grandmother',
  abuela: 'grandmother',
  grandpa: 'grandfather',
  abuelo: 'grandfather',
  tio: 'uncle',
  'tío': 'uncle',
  tia: 'aunt',
  'tía': 'aunt',
  auntie: 'aunt',
  primo: 'cousin',
  prima: 'cousin',
  hermano: 'sibling',
  hermana: 'sibling',
};

/** Real relationships to the user that are not kinship. */
const RELATIONSHIP_VALUES = new Set([
  'friend', 'close_friend', 'best_friend', 'bestfriend', 'partner',
  'girlfriend', 'boyfriend', 'dating', 'situationship', 'roommate',
  'coworker', 'colleague', 'classmate', 'neighbor', 'mentor', 'boss',
  'bandmate', 'collaborator', 'crush', 'ex', 'rival', 'enemy',
]);

const ARCHETYPE_DEPTH: Record<string, RelationshipDepth> = {
  // Generic family stamp alone is weaker than specific kinship evidence.
  family: 'moderate',
  friend: 'moderate',
  ally: 'moderate',
  romantic: 'moderate',
  colleague: 'moderate',
  professional: 'moderate',
  mentor: 'moderate',
  acquaintance: 'acquaintance',
};

function normalizeValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
    .replace(/_of$/, '').replace(/_member$/, '').replace(/^my_/, '');
  return KINSHIP_ALIASES[key] ?? key;
}

const KIN_PHRASE = /\b(my|our)\s+(mother|mom|mama|father|dad|papa|parent|sister|brother|sibling|cousin|aunt|uncle|grandmother|grandma|grandfather|grandpa|abuela|abuelo|tía|tia|tío|tio|daughter|son|wife|husband|spouse)\b/i;

function depthRank(depth: RelationshipDepth): number {
  switch (depth) {
    case 'close': return 4;
    case 'moderate': return 3;
    case 'casual': return 2;
    case 'acquaintance': return 1;
    case 'mentioned_only': return 0;
  }
}

/**
 * Effective relationship depth for display/persistence. Returns the stored
 * depth unchanged unless it is `mentioned_only`/missing and relationship
 * evidence on record proves a real relationship.
 */
export function deriveRelationshipDepth(
  evidence: RelationshipDepthEvidence,
): RelationshipDepth | null {
  const stored = normalizeValue(evidence.storedDepth) as RelationshipDepth | '';
  if (stored && stored !== 'mentioned_only') return stored;

  const meta = evidence.metadata ?? {};
  // A public figure / stage persona with a kinship-shaped label is not kin.
  if (meta.is_public_figure === true) return stored || null;

  const familyExcluded =
    meta.family_excluded === true ||
    (typeof meta.family_excluded === 'object' &&
      meta.family_excluded !== null &&
      (meta.family_excluded as { value?: unknown }).value === true);

  let derived: RelationshipDepth | null = null;
  const consider = (candidate: RelationshipDepth | null) => {
    if (candidate && (!derived || depthRank(candidate) > depthRank(derived))) {
      derived = candidate;
    }
  };

  const considerValue = (raw: unknown, kinshipCounts: boolean) => {
    const value = normalizeValue(raw);
    if (!value) return;
    if (kinshipCounts && KINSHIP_VALUES.has(value)) {
      consider('close');
    } else if (value === 'family') {
      if (kinshipCounts) consider('moderate');
    } else if (RELATIONSHIP_VALUES.has(value)) {
      consider('moderate');
    } else if (value === 'acquaintance') {
      consider('acquaintance');
    }
    // 'public_figure', 'unknown', 'third_party', 'mentioned_only', … prove
    // no real relationship and derive nothing.
  };

  // Specific kinship evidence (the Family surface's source of truth).
  if (!familyExcluded) {
    if (typeof meta.kinship_label === 'string' && meta.kinship_label.trim()) {
      consider('close');
    }
    considerValue(meta.kinship_role, true);
    considerValue(meta.explicit_close_role, true);
    considerValue(evidence.role, true);
  }
  considerValue(meta.relationship_to_user, !familyExcluded);
  considerValue(meta.relationship_label, !familyExcluded);
  considerValue(meta.category, !familyExcluded);
  // Round 6: Family surface admits via book_category / relationship
  // categories / tags / context kin phrase — depth must read the same
  // evidence or Rosa shows Mother/family yet Mentioned Only.
  considerValue(meta.book_category, !familyExcluded);
  for (const c of Array.isArray(meta.relationship_categories) ? meta.relationship_categories : [])
    considerValue(c, !familyExcluded);
  for (const t of evidence.tags ?? []) considerValue(t, !familyExcluded);
  for (const t of Array.isArray(meta.tags) ? meta.tags : []) considerValue(t, !familyExcluded);
  if (!familyExcluded && typeof meta.context === 'string' && KIN_PHRASE.test(meta.context))
    consider('close');
  for (const t of evidence.relationshipTypes ?? []) considerValue(t, !familyExcluded);
  considerValue(meta.relationship_type, !familyExcluded);
  considerValue(meta.type, !familyExcluded);
  considerValue(meta.relationship, !familyExcluded);
  considerValue(meta.relationship_kind, !familyExcluded);
  if (!familyExcluded && typeof meta.summary === 'string' && KIN_PHRASE.test(meta.summary)) consider('close');
  // Round 8: Mother/Family evidence also lives outside the fields above —
  // the top-level summary/context columns, compound role labels
  // ("Mother / Family"), nested metadata wrappers ({value:'mother'}), and
  // "What I Know" facts. Depth must read all of it or a mother with facts
  // and a move-in memory still tags mentioned_only on the detail surface.
  const considerCompound = (raw: unknown, kinshipCounts: boolean) => {
    if (typeof raw !== 'string') return;
    for (const token of raw.split(/[^a-zA-ZÀ-ÿ]+/)) considerValue(token, kinshipCounts);
  };
  const considerNested = (raw: unknown, kinshipCounts: boolean) => {
    if (!raw || typeof raw !== 'object') return;
    const nested = raw as Record<string, unknown>;
    for (const key of ['value', 'label', 'role', 'type', 'name']) {
      considerValue(nested[key], kinshipCounts);
      considerCompound(nested[key], kinshipCounts);
    }
  };
  considerCompound(evidence.role, !familyExcluded);
  considerCompound(meta.kinship_label, !familyExcluded);
  considerCompound(meta.relationship_to_user, !familyExcluded);
  for (const key of ['relationship_to_user', 'kinship_label', 'kinship', 'family_role', 'relationship']) {
    considerNested(meta[key], !familyExcluded);
  }
  if (!familyExcluded && typeof evidence.summary === 'string' && KIN_PHRASE.test(evidence.summary))
    consider('close');
  if (
    !familyExcluded &&
    typeof evidence.contextOfMention === 'string' &&
    KIN_PHRASE.test(evidence.contextOfMention)
  )
    consider('close');
  for (const fact of evidence.factTexts ?? []) {
    if (!familyExcluded && typeof fact === 'string' && KIN_PHRASE.test(fact)) consider('close');
  }
  for (const category of evidence.factCategories ?? []) {
    considerValue(category, !familyExcluded);
    considerCompound(category, !familyExcluded);
  }

  const archetypes = String(evidence.archetype ?? '')
    .split(',')
    .map((part) => normalizeValue(part))
    .filter(Boolean);
  for (const archetype of archetypes) {
    if (archetype === 'family' && familyExcluded) continue;
    consider(ARCHETYPE_DEPTH[archetype] ?? null);
  }

  return derived ?? (stored || null);
}
