/**
 * Character consolidation review — identity-likelihood scoring for the
 * Character Book UI path (GET /duplicates), keep-separate persistence, and
 * dry-run repair proposals. Uses existing name matching + metadata distinct
 * pairs; does not invent a parallel identity store.
 */

import { logger } from '../../logger';
import {
  kinshipRoleKey,
  matchCharacterName,
  normalizeForMatching,
  parseCharacterName,
  weakGivenNameKeys,
  type NameProfile,
} from '../../utils/characterNameMatching';
import { normalizeNameKey } from '../../utils/nameNormalization';
import { identityLedgerService } from '../identity/identityLedgerService';
import { supabaseAdmin } from '../supabaseClient';
import {
  filterScoringAliases,
  pollutedAliases,
  validateAliasCandidate,
} from './aliasProvenanceValidation';
import { classifyCharacterLabel } from './characterLabelSemantics';
import {
  consolidationPairKey,
  type ConsolidationDecisionKind,
  type ConsolidationReasonCode,
  type ConsolidationRecommendation,
} from './characterNameEvidence';

export { consolidationPairKey } from './characterNameEvidence';

export type ConsolidationCharacterRow = {
  id: string;
  name: string;
  alias?: string[] | null;
  metadata?: Record<string, unknown> | null;
  status?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type DuplicateEvidenceBreakdown = {
  exactPreferredNameMatch: number;
  confirmedUniqueAliasMatch: number;
  explicitSamePersonAssertion: number;
  sharedGivenNameOnly: number;
  relationshipGraphSimilarity: number;
  eventHistorySimilarity: number;
  sourceClusterSimilarity: number;
  conflictingRolePenalty: number;
  distinctIdentityAssertionPenalty: number;
  relationalDescriptorPenalty: number;
  multiplePersonNamesPenalty: number;
};

export type DedupeQueueKind = 'standard' | 'self_duplicate' | 'kinship_title';

export type AliasWarning = {
  character_id: string;
  character_name: string;
  aliases: string[];
};

export type ScoredDuplicatePair = {
  queue_kind: DedupeQueueKind;
  suggested_target_id?: string;
  left: ConsolidationCharacterRow;
  right: ConsolidationCharacterRow;
  match_type: 'exact' | 'alias' | 'containment' | 'shared_given_name' | 'descriptor' | 'none';
  confidence: number;
  /** Probability the cards are the same person (identity likelihood). */
  identityLikelihood: number;
  recommendation: ConsolidationRecommendation;
  reason: string;
  reasonCode: ConsolidationReasonCode;
  explanation: string[];
  evidence: DuplicateEvidenceBreakdown;
  actions: ConsolidationRecommendation[];
};

export type DuplicateReviewGroup = {
  queue_kind: DedupeQueueKind;
  suggested_target_id?: string;
  alias_warnings: AliasWarning[];
  match_type: ScoredDuplicatePair['match_type'];
  confidence: number;
  recommendation: ConsolidationRecommendation;
  reason: string;
  reasonCode: ConsolidationReasonCode;
  explanation: string[];
  actions: ConsolidationRecommendation[];
  canonical_name: string;
  characters: ConsolidationCharacterRow[];
  pair_key: string;
};

function profileOf(row: ConsolidationCharacterRow): NameProfile | null {
  return ((row.metadata?.nameProfile as NameProfile | undefined) ?? null);
}

function distinctIdSet(row: ConsolidationCharacterRow): Set<string> {
  const m = (row.metadata ?? {}) as Record<string, unknown>;
  return new Set([
    ...((m.confirmed_distinct_from as string[]) ?? []),
    ...((m.distinct_from as string[]) ?? []),
  ].filter(Boolean));
}

function identityTokens(row: ConsolidationCharacterRow): Set<string> {
  const toks = new Set<string>();
  const add = (label: string) => {
    const core = parseCharacterName(label).coreName || normalizeForMatching(label);
    for (const t of core.split(/\s+/).filter(Boolean)) toks.add(t);
  };
  add(row.name);
  for (const a of filterScoringAliases(row.alias ?? [], { canonicalName: row.name })) add(a);
  const given = profileOf(row)?.givenName?.trim();
  if (given) toks.add(normalizeForMatching(given));
  return toks;
}

function emptyEvidence(): DuplicateEvidenceBreakdown {
  return {
    exactPreferredNameMatch: 0,
    confirmedUniqueAliasMatch: 0,
    explicitSamePersonAssertion: 0,
    sharedGivenNameOnly: 0,
    relationshipGraphSimilarity: 0,
    eventHistorySimilarity: 0,
    sourceClusterSimilarity: 0,
    conflictingRolePenalty: 0,
    distinctIdentityAssertionPenalty: 0,
    relationalDescriptorPenalty: 0,
    multiplePersonNamesPenalty: 0,
  };
}

function isPairDistinct(left: ConsolidationCharacterRow, right: ConsolidationCharacterRow): boolean {
  return distinctIdSet(left).has(right.id) || distinctIdSet(right).has(left.id);
}

const SELF_NAMES = new Set(['me', 'myself', 'self', 'you', 'i', 'my', 'mine']);

/** Card flagged as the user themselves (the protagonist card). */
export function isFlaggedSelf(row: ConsolidationCharacterRow): boolean {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  if (meta.distinct_from_self === true || meta.confirmed_distinct === true) return false;
  return meta.is_self === true || meta.is_user === true;
}

/** Card named like a pronoun ("You", "Me") — a likely duplicate of the user. */
export function isSelfNamed(row: ConsolidationCharacterRow): boolean {
  if (isFlaggedSelf(row)) return false;
  const raw = (row.name ?? '').trim();
  const name = normalizeForMatching(raw);
  if (SELF_NAMES.has(name)) return true;
  if (/^(?:also|and|but|so|then|well|just|or|plus)\s+you$/.test(name)) return true;
  // "You (Sam)" / "Me - Sam": pronoun head with a parenthetical or
  // dash suffix is still a self card, not a distinct person named Sam.
  return /^(?:you|me|myself|self)\s*(?:\([^)]*\)|[-\u2013\u2014:]\s*.+)$/i.test(raw);
}

function metaString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (value as { value?: unknown }).value === 'string') {
    return (value as { value: string }).value;
  }
  return null;
}

const KINSHIP_ROLES = new Set([
  'mother', 'father', 'grandmother', 'grandfather', 'uncle', 'aunt', 'cousin',
  'brother', 'sister', 'stepmother', 'stepfather',
]);

function roleFromLabel(label: string | null): string | null {
  if (!label) return null;
  const direct = kinshipRoleKey(label);
  if (direct) return direct;
  for (const token of normalizeForMatching(label).split(/[^a-z]+/).filter(Boolean)) {
    if (KINSHIP_ROLES.has(token)) return token;
    const role = kinshipRoleKey(token);
    if (role) return role;
  }
  return null;
}

/** Kinship role this card is known by: title-only name, metadata, or title alias. */
function kinshipRoleEvidence(row: ConsolidationCharacterRow): string | null {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  return (
    roleFromLabel(metaString(meta.relationship_to_user)) ??
    roleFromLabel(metaString(meta.kinship_role)) ??
    roleFromLabel(metaString(meta.kinship_label)) ??
    (row.alias ?? []).map((a) => kinshipRoleKey(a ?? '')).find(Boolean) ??
    null
  );
}

function aliasWarningsFor(rows: ConsolidationCharacterRow[]): AliasWarning[] {
  return rows
    .map((row) => ({
      character_id: row.id,
      character_name: row.name,
      aliases: pollutedAliases(row.alias ?? [], { canonicalName: row.name }),
    }))
    .filter((w) => w.aliases.length > 0);
}

/**
 * Pair warnings: form-polluted aliases plus a one-way alias that equals the
 * other card's canonical name (valid-looking alias pollution). Reciprocal
 * aliases are the confirmed same-person pattern and are not warned.
 */
function pairAliasWarningsFor(
  left: ConsolidationCharacterRow,
  right: ConsolidationCharacterRow,
): AliasWarning[] {
  const warnings = aliasWarningsFor([left, right]);
  const carriesName = (row: ConsolidationCharacterRow, other: ConsolidationCharacterRow) =>
    filterScoringAliases(row.alias ?? [], { canonicalName: row.name }).some(
      (a) => normalizeNameKey(a) === normalizeNameKey(other.name),
    );
  const leftCarries = carriesName(left, right);
  const rightCarries = carriesName(right, left);
  if (leftCarries === rightCarries) return warnings;
  const owner = leftCarries ? left : right;
  const target = leftCarries ? right : left;
  const existing = warnings.find((w) => w.character_id === owner.id);
  if (existing) {
    if (!existing.aliases.includes(target.name)) existing.aliases.push(target.name);
  } else {
    warnings.push({
      character_id: owner.id,
      character_name: owner.name,
      aliases: [target.name],
    });
  }
  return warnings;
}

/**
 * Score whether two cards represent the same real person.
 * Shared first names alone are weak/neutral, not merge evidence.
 */
export function scoreConsolidationPair(
  left: ConsolidationCharacterRow,
  right: ConsolidationCharacterRow,
): ScoredDuplicatePair | null {
  if (left.id === right.id) return null;
  if (isPairDistinct(left, right)) return null;

  // ── Self duplicates ("You" vs the protagonist card) ───────────────────
  // Queued for user confirmation only — never auto-merged. The flagged
  // protagonist card is always the suggested survivor.
  const leftSelf = isFlaggedSelf(left);
  const rightSelf = isFlaggedSelf(right);
  const leftSelfNamed = isSelfNamed(left);
  const rightSelfNamed = isSelfNamed(right);
  if (leftSelf || rightSelf || leftSelfNamed || rightSelfNamed) {
    const selfRow = leftSelf ? left : rightSelf ? right : null;
    const otherRow = selfRow === left ? right : left;
    const aliasNamesOther = (row: ConsolidationCharacterRow, target: ConsolidationCharacterRow) =>
      (row.alias ?? []).some(
        (a) => a && normalizeNameKey(a) === normalizeNameKey(target.name),
      );
    const isSelfPair =
      (leftSelf && rightSelf) ||
      (selfRow !== null && isSelfNamed(otherRow)) ||
      (leftSelfNamed && aliasNamesOther(left, right)) ||
      (rightSelfNamed && aliasNamesOther(right, left));
    if (!isSelfPair) return null;
    const suggested =
      selfRow && !SELF_NAMES.has(normalizeForMatching(selfRow.name))
        ? selfRow
        : leftSelfNamed
          ? right
          : rightSelfNamed
            ? left
            : (selfRow ?? left);
    const flaggedPair = leftSelf || rightSelf;
    const evidence = emptyEvidence();
    evidence.explicitSamePersonAssertion = flaggedPair ? 0.95 : 0.7;
    return {
      left,
      right,
      queue_kind: 'self_duplicate',
      suggested_target_id: suggested.id,
      match_type: 'alias',
      confidence: flaggedPair ? 0.92 : 0.85,
      identityLikelihood: flaggedPair ? 0.92 : 0.85,
      recommendation: flaggedPair ? 'merge' : 'needs_identity_review',
      reason: flaggedPair
        ? 'One card is you and the other is named like you — likely the same person.'
        : 'A card named like you carries this name as an alias — likely the same person.',
      reasonCode: 'SELF_DUPLICATE',
      explanation: [
        `Suggested survivor: ${suggested.name}. Nothing merges until you confirm.`,
        'Merging into your card keeps it as your protagonist card.',
      ],
      evidence,
      actions: ['merge', 'keep_separate', 'mark_distinct_people'],
    };
  }

  // ── Kinship-title card ("Mom") vs the named person ────────────────────
  const leftTitleRole = kinshipRoleKey(left.name ?? '');
  const rightTitleRole = kinshipRoleKey(right.name ?? '');
  if (leftTitleRole || rightTitleRole) {
    const titleRow = leftTitleRole ? left : right;
    const namedRow = leftTitleRole ? right : left;
    const titleRole = (leftTitleRole ?? rightTitleRole)!;
    const namedRole = kinshipRoleKey(namedRow.name ?? '') ?? kinshipRoleEvidence(namedRow);
    // "Mom" carrying alias "Ana Ortiz" vs the Ana Ortiz card: the title
    // card itself names the person, even when the named card has no
    // recorded kinship role. That is stronger than role evidence alone
    // and must not fall through to generic alias scoring (which
    // downgrades kinship-context alias overlap to keep-separate).
    const titleAliasNamesPerson = (titleRow.alias ?? []).some(
      (a) => a && normalizeNameKey(a) === normalizeNameKey(namedRow.name),
    );
    const namedAliasIsTitle = (namedRow.alias ?? []).some(
      (a) => a && kinshipRoleKey(a) === titleRole,
    );
    if (namedRole !== titleRole && !titleAliasNamesPerson && !namedAliasIsTitle) return null;
    const bothTitles = Boolean(leftTitleRole && rightTitleRole);
    const evidence = emptyEvidence();
    evidence.explicitSamePersonAssertion = titleAliasNamesPerson ? 0.92 : 0.7;
    return {
      left,
      right,
      queue_kind: 'kinship_title',
      suggested_target_id: bothTitles ? undefined : namedRow.id,
      match_type: 'descriptor',
      confidence: titleAliasNamesPerson ? 0.9 : 0.78,
      identityLikelihood: titleAliasNamesPerson ? 0.9 : 0.78,
      recommendation: 'needs_identity_review',
      reason: bothTitles
        ? `Both cards are kinship titles for the same role (${titleRole}).`
        : `“${titleRow.name}” may be ${namedRow.name}, who is recorded as your ${titleRole}.`,
      reasonCode: 'KINSHIP_TITLE_MATCH',
      explanation: [
        bothTitles
          ? 'Pick the card to keep, or mark them as different people.'
          : `Suggested survivor: ${namedRow.name}. Nothing merges until you confirm.`,
      ],
      evidence,
      actions: ['merge', 'keep_separate', 'mark_distinct_people'],
    };
  }

  // ── Same given name, conflicting kinship roles ───────────────────────
  // Cousin Ana and mother Ana Ortiz share a first name but are different
  // people. Queue as keep-separate with the conflict named, never as a
  // merge candidate from alias/given-name overlap.
  const leftRole = kinshipRoleEvidence(left);
  const rightRole = kinshipRoleEvidence(right);
  if (leftRole && rightRole && leftRole !== rightRole) {
    const shared = [...identityTokens(left)].filter((t) => identityTokens(right).has(t));
    if (shared.length > 0) {
      const evidence = emptyEvidence();
      evidence.sharedGivenNameOnly = 0.85;
      evidence.conflictingRolePenalty = 0.95;
      return {
        left,
        right,
        queue_kind: 'standard' as const,
        match_type: 'shared_given_name',
        confidence: 0.15,
        identityLikelihood: 0.08,
        recommendation: 'keep_separate',
        reason: `Shared name (${shared.join(', ')}), but recorded as different kinship roles (${leftRole} vs ${rightRole}) — likely different people.`,
        reasonCode: 'SHARED_GIVEN_NAME_DISTINCT_IDENTITIES',
        explanation: [
          `“${left.name}” is recorded as your ${leftRole}; “${right.name}” as your ${rightRole}.`,
          'Confirm they are distinct so relationships stop conflating them. Nothing merges automatically.',
        ],
        evidence,
        actions: ['keep_separate', 'mark_distinct_people', 'needs_identity_review'],
      };
    }
  }

  const evidence = emptyEvidence();
  const explanation: string[] = [];
  const leftClass = classifyCharacterLabel(left.name, {
    aliases: left.alias,
    nameProfile: profileOf(left),
  });
  const rightClass = classifyCharacterLabel(right.name, {
    aliases: right.alias,
    nameProfile: profileOf(right),
  });

  // ── Relational descriptor vs named anchor ─────────────────────────────
  if (
    leftClass.labelClass === 'RELATIONAL_PERSON_DESCRIPTOR' ||
    rightClass.labelClass === 'RELATIONAL_PERSON_DESCRIPTOR'
  ) {
    const desc = leftClass.labelClass === 'RELATIONAL_PERSON_DESCRIPTOR' ? leftClass : rightClass;
    const other = leftClass.labelClass === 'RELATIONAL_PERSON_DESCRIPTOR' ? rightClass : leftClass;
    const anchorKey = normalizeForMatching(desc.relational?.anchor ?? '');
    const otherKeys = new Set([
      other.coreName,
      normalizeForMatching(other.raw),
      normalizeForMatching(other.headPerson ?? ''),
    ]);
    evidence.relationalDescriptorPenalty = 0.95;
    evidence.multiplePersonNamesPenalty = 0.7;
    if (anchorKey && (otherKeys.has(anchorKey) || [...otherKeys].some((k) => k.includes(anchorKey)))) {
      explanation.push(
        `“${desc.raw}” describes another person (${desc.relational?.relation} of ${desc.relational?.anchor}), not ${other.raw}.`,
      );
      if (desc.associatedPlace) {
        explanation.push(`Associated place: ${desc.associatedPlace}.`);
      }
      return {
        left,
        right,
        queue_kind: 'standard' as const,
        match_type: 'descriptor',
        confidence: 0.12,
        identityLikelihood: 0.08,
        recommendation: 'convert_descriptor',
        reason:
          'Possessive/relational descriptor references another person — not an alias match.',
        reasonCode: 'RELATIONAL_DESCRIPTOR_NOT_ALIAS',
        explanation,
        evidence,
        actions: ['keep_separate', 'convert_descriptor', 'mark_distinct_people'],
      };
    }
  }

  // ── Spatial / event descriptor ────────────────────────────────────────
  if (
    leftClass.labelClass === 'SPATIAL_OR_EVENT_DESCRIPTOR' ||
    rightClass.labelClass === 'SPATIAL_OR_EVENT_DESCRIPTOR'
  ) {
    const spatialSide = leftClass.labelClass === 'SPATIAL_OR_EVENT_DESCRIPTOR' ? leftClass : rightClass;
    const otherSide = leftClass.labelClass === 'SPATIAL_OR_EVENT_DESCRIPTOR' ? rightClass : leftClass;
    const headKey = normalizeForMatching(spatialSide.headPerson ?? '');
    const otherKey = normalizeForMatching(otherSide.raw);
    const refKey = normalizeForMatching(spatialSide.referencedPeople[0] ?? '');
    evidence.multiplePersonNamesPenalty = 0.8;

    if (refKey && (otherKey === refKey || otherSide.coreName === refKey)) {
      explanation.push(
        `${spatialSide.referencedPeople[0]} appears only in a location/context phrase.`,
      );
      explanation.push(`Head person is ${spatialSide.headPerson}.`);
      return {
        left,
        right,
        queue_kind: 'standard' as const,
        match_type: 'descriptor',
        confidence: 0.1,
        identityLikelihood: 0.06,
        recommendation: 'resolve_head_character',
        reason: 'Spatial descriptor — do not merge with the referenced person.',
        reasonCode: 'SPATIAL_DESCRIPTOR_HEAD_MISMATCH',
        explanation,
        evidence,
        actions: ['keep_separate', 'resolve_head_character', 'mark_distinct_people'],
      };
    }

    // Containment against head only may still be a rename/merge into Hassan.
    if (headKey && otherKey === headKey) {
      explanation.push(`Resolve descriptor card as ${spatialSide.headPerson}.`);
      return {
        left,
        right,
        queue_kind: 'standard' as const,
        match_type: 'containment',
        confidence: 0.78,
        identityLikelihood: 0.74,
        recommendation: 'resolve_head_character',
        reason: 'Descriptor head matches an existing named person.',
        reasonCode: 'NEEDS_REVIEW',
        explanation,
        evidence,
        actions: ['resolve_head_character', 'merge', 'keep_separate'],
      };
    }
  }

  // ── Shared given-name / weak-name collision ───────────────────────────
  const weak = new Set<string>([
    ...weakGivenNameKeys(profileOf(left)),
    ...weakGivenNameKeys(profileOf(right)),
  ]);
  // Also treat single-token alias overlap as weak when kinship vs scene contexts differ.
  const leftHasKinship = Boolean(leftClass.kinshipRole);
  const rightHasKinship = Boolean(rightClass.kinshipRole);
  const leftHasScene =
    leftClass.labelClass === 'NAMED_PERSON_WITH_ALIAS' || Boolean(profileOf(left)?.nickname);
  const rightHasScene =
    rightClass.labelClass === 'NAMED_PERSON_WITH_ALIAS' || Boolean(profileOf(right)?.nickname);
  const conflictingContexts =
    (leftHasKinship && rightHasScene) || (rightHasKinship && leftHasScene);

  const sharedTokens = [...identityTokens(left)].filter((t) => identityTokens(right).has(t));
  const sharedOnlyWeak =
    sharedTokens.length > 0 &&
    sharedTokens.every((t) => weak.has(t) || (conflictingContexts && t.split(/\s+/).length === 1));

  if (sharedOnlyWeak && conflictingContexts) {
    evidence.sharedGivenNameOnly = 0.85;
    evidence.conflictingRolePenalty = 0.9;
    explanation.push(`Shared name detected: ${sharedTokens.join(', ')}`);
    explanation.push('Distinct aliases/roles/relationship contexts indicate separate people.');
    explanation.push('Shared first name alone is not identity evidence.');
    return {
      left,
      right,
      queue_kind: 'standard' as const,
      match_type: 'shared_given_name',
      confidence: 0.18,
      identityLikelihood: 0.12,
      recommendation: 'keep_separate',
      reason:
        'Shared first name, but distinct aliases, roles, and identity evidence indicate separate people.',
      reasonCode: 'SHARED_GIVEN_NAME_DISTINCT_IDENTITIES',
      explanation,
      evidence,
      actions: [
        'keep_separate',
        'mark_distinct_people',
        'set_preferred_name',
        'link_alias',
      ],
    };
  }

  if (sharedOnlyWeak && weak.size > 0) {
    evidence.sharedGivenNameOnly = 0.8;
    explanation.push(`Overlap only on weak given name(s): ${sharedTokens.join(', ')}`);
    return {
      left,
      right,
      queue_kind: 'standard' as const,
      match_type: 'shared_given_name',
      confidence: 0.22,
      identityLikelihood: 0.16,
      recommendation: 'keep_separate',
      reason: 'Shared given name only — insufficient for identity merge.',
      reasonCode: 'SHARED_GIVEN_NAME_DISTINCT_IDENTITIES',
      explanation,
      evidence,
      actions: ['keep_separate', 'mark_distinct_people', 'needs_identity_review'],
    };
  }

  // ── Strong identity matches (validated aliases only) ──────────────────
  const leftLabels = [
    left.name,
    ...filterScoringAliases(left.alias ?? [], { canonicalName: left.name }),
  ];
  const rightLabels = [
    right.name,
    ...filterScoringAliases(right.alias ?? [], { canonicalName: right.name }),
  ];

  const exactName =
    normalizeNameKey(left.name) === normalizeNameKey(right.name)
      ? matchCharacterName(left.name, right.name)
      : { matches: false, confidence: 0, method: 'none' as const };

  if (exactName.matches && exactName.method === 'exact') {
    evidence.exactPreferredNameMatch = 1;
    return {
      left,
      right,
      queue_kind: 'standard' as const,
      match_type: 'exact',
      confidence: 0.98,
      identityLikelihood: 0.96,
      recommendation: 'merge',
      reason: 'same canonical name',
      reasonCode: 'SAME_CANONICAL_NAME',
      explanation: ['Preferred display names match exactly.'],
      evidence,
      actions: ['merge', 'keep_separate', 'mark_distinct_people'],
    };
  }

  let bestAlias = { matches: false, confidence: 0, method: 'none' as string };
  for (const la of leftLabels) {
    for (const lb of rightLabels) {
      if (normalizeForMatching(la) === normalizeForMatching(lb) && la !== left.name && lb !== right.name) {
        // Shared alias that is only a weak given name → not unique.
        if (weak.has(normalizeForMatching(la)) || conflictingContexts) {
          continue;
        }
      }
      const m = matchCharacterName(la, lb);
      if (m.matches && m.confidence > bestAlias.confidence) {
        bestAlias = m;
      }
    }
  }

  // Downgrade alias hits that are only shared single-token given names.
  if (bestAlias.matches) {
    const overlapKeys = sharedTokens;
    if (
      overlapKeys.length > 0 &&
      overlapKeys.every((t) => t.split(/\s+/).length === 1) &&
      (weak.has(overlapKeys[0]) || conflictingContexts || leftHasKinship || rightHasKinship)
    ) {
      evidence.sharedGivenNameOnly = 0.75;
      evidence.conflictingRolePenalty = conflictingContexts ? 0.85 : 0.4;
      explanation.push(`Shared name token(s): ${overlapKeys.join(', ')}`);
      explanation.push('Not treating given-name/alias overlap as identity equivalence.');
      return {
        left,
        right,
        queue_kind: 'standard' as const,
        match_type: 'shared_given_name',
        confidence: 0.2,
        identityLikelihood: 0.14,
        recommendation: 'keep_separate',
        reason:
          'Shared first name, but distinct aliases, roles, and identity evidence indicate separate people.',
        reasonCode: 'SHARED_GIVEN_NAME_DISTINCT_IDENTITIES',
        explanation,
        evidence,
        actions: ['keep_separate', 'mark_distinct_people', 'set_preferred_name'],
      };
    }

    evidence.confirmedUniqueAliasMatch = bestAlias.confidence;
    // One-way canonical alias: one card carries the other card's exact
    // canonical name as an alias, with no reciprocal alias back. That is
    // also the shape of alias pollution (another person's real name leaked
    // onto this card), so it must not score as a confirmed merge — queue
    // it for identity review and name the pollution possibility. A
    // reciprocal alias pair keeps the confirmed-merge scoring.
    const leftAliases = filterScoringAliases(left.alias ?? [], { canonicalName: left.name });
    const rightAliases = filterScoringAliases(right.alias ?? [], { canonicalName: right.name });
    const leftAliasIsRightName = leftAliases.some(
      (a) => normalizeNameKey(a) === normalizeNameKey(right.name),
    );
    const rightAliasIsLeftName = rightAliases.some(
      (a) => normalizeNameKey(a) === normalizeNameKey(left.name),
    );
    const oneWayCanonicalAlias = leftAliasIsRightName !== rightAliasIsLeftName;
    const identityLikelihood = oneWayCanonicalAlias
      ? Math.min(0.74, bestAlias.confidence * 0.92)
      : Math.min(0.9, bestAlias.confidence * 0.92);
    const aliasOwner = leftAliasIsRightName ? left : right;
    const aliasTarget = leftAliasIsRightName ? right : left;
    return {
      left,
      right,
      queue_kind: 'standard' as const,
      match_type: 'alias',
      confidence: identityLikelihood,
      identityLikelihood,
      recommendation: identityLikelihood >= 0.88 ? 'merge' : 'needs_identity_review',
      reason: oneWayCanonicalAlias
        ? `“${aliasOwner.name}” carries “${aliasTarget.name}” as an alias, with no alias back — same person, or alias pollution?`
        : 'confirmed unique alias overlap',
      reasonCode: 'CONFIRMED_UNIQUE_ALIAS',
      explanation: oneWayCanonicalAlias
        ? [
            `A one-way alias equal to another card's name can be a leaked mention of a different person. Confirm identity before merging; nothing merges automatically.`,
          ]
        : ['A non-weak alias appears to refer to the same person.'],
      evidence,
      actions: ['merge', 'keep_separate', 'mark_distinct_people', 'link_alias'],
    };
  }

  // Containment on display names (weak by default).
  const containment = matchCharacterName(left.name, right.name);
  if (containment.matches && containment.method === 'containment') {
    evidence.sharedGivenNameOnly = 0.35;
    return {
      left,
      right,
      queue_kind: 'standard' as const,
      match_type: 'containment',
      confidence: Math.min(0.62, containment.confidence * 0.7),
      identityLikelihood: Math.min(0.55, containment.confidence * 0.6),
      recommendation: 'needs_identity_review',
      reason: 'Name containment — may be the same person or a longer descriptive label.',
      reasonCode: 'CONTAINMENT_WEAK',
      explanation: [
        `“${left.name}” and “${right.name}” overlap by containment; confirm before merging.`,
      ],
      evidence,
      actions: ['needs_identity_review', 'keep_separate', 'merge', 'mark_distinct_people'],
    };
  }

  return null;
}

export function buildDuplicateReviewGroups(
  rows: ConsolidationCharacterRow[],
): DuplicateReviewGroup[] {
  // Self cards stay in: a duplicate "You" card can only be queued (and, on
  // user confirmation, merged into the protagonist card) if both are seen.
  // scoreConsolidationPair guards self/title cards from generic pairing.
  const active = rows.filter(
    (row) => row.status !== 'archived' && row.status !== 'pending_deletion',
  );

  const groups: DuplicateReviewGroup[] = [];
  const seen = new Set<string>();

  // Exact-name buckets (still suggest merge, but always offer keep-separate).
  const byKey = new Map<string, ConsolidationCharacterRow[]>();
  for (const row of active) {
    const key = normalizeNameKey(row.name);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(row);
  }
  for (const [canonical_name, characters] of byKey) {
    if (characters.length < 2) continue;
    const include = characters.filter((c, i) =>
      characters.some((o, j) => i !== j && !isPairDistinct(c, o)),
    );
    for (let i = 0; i < characters.length; i++) {
      for (let j = i + 1; j < characters.length; j++) {
        seen.add(consolidationPairKey(characters[i].id, characters[j].id));
      }
    }
    if (include.length < 2) continue;
    groups.push({
      queue_kind: include.some((c) => isFlaggedSelf(c) || isSelfNamed(c))
        ? 'self_duplicate'
        : include.some((c) => kinshipRoleKey(c.name ?? ''))
          ? 'kinship_title'
          : 'standard',
      suggested_target_id: include.find((c) => isFlaggedSelf(c))?.id,
      alias_warnings: aliasWarningsFor(include),
      match_type: 'exact',
      confidence: 0.98,
      recommendation: 'merge',
      reason: 'same canonical name',
      reasonCode: 'SAME_CANONICAL_NAME',
      explanation: ['Preferred display names match exactly.'],
      actions: ['merge', 'keep_separate', 'mark_distinct_people'],
      canonical_name,
      characters: include,
      pair_key: consolidationPairKey(include[0].id, include[1].id),
    });
  }

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const left = active[i];
      const right = active[j];
      const pairKey = consolidationPairKey(left.id, right.id);
      if (seen.has(pairKey)) continue;
      if (normalizeNameKey(left.name) === normalizeNameKey(right.name)) continue;

      const scored = scoreConsolidationPair(left, right);
      if (!scored) continue;
      seen.add(pairKey);

      // Surface keep-separate recommendations so the UI can explain them,
      // but do not treat them as merge groups in the amber banner count —
      // callers may filter. We include them with recommendation keep_separate.
      groups.push({
        queue_kind: scored.queue_kind,
        suggested_target_id: scored.suggested_target_id,
        alias_warnings: pairAliasWarningsFor(left, right),
        match_type: scored.match_type,
        confidence: scored.identityLikelihood,
        recommendation: scored.recommendation,
        reason: scored.reason,
        reasonCode: scored.reasonCode,
        explanation: scored.explanation,
        actions: scored.actions,
        canonical_name:
          normalizeNameKey(left.name).length <= normalizeNameKey(right.name).length
            ? normalizeNameKey(left.name)
            : normalizeNameKey(right.name),
        characters: [left, right],
        pair_key: pairKey,
      });
    }
  }

  return groups.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Persist pairwise NOT_SAME_PERSON / KEEP_SEPARATE on both cards (order-invariant).
 */
export async function persistConsolidationDecision(input: {
  userId: string;
  leftEntityId: string;
  rightEntityId: string;
  decision: Extract<ConsolidationDecisionKind, 'KEEP_SEPARATE' | 'NOT_SAME_PERSON'>;
  reasonCode?: ConsolidationReasonCode;
  sourceMessageId?: string;
}): Promise<{ ok: true; pairKey: string } | { ok: false; error: string }> {
  const { userId, leftEntityId, rightEntityId, decision, reasonCode } = input;
  if (!leftEntityId || !rightEntityId || leftEntityId === rightEntityId) {
    return { ok: false, error: 'invalid_pair' };
  }
  const pairKey = consolidationPairKey(leftEntityId, rightEntityId);
  const [idA, idB] = pairKey.split(':');

  const { data: rows, error } = await supabaseAdmin
    .from('characters')
    .select('id, metadata')
    .eq('user_id', userId)
    .in('id', [idA, idB]);
  if (error) return { ok: false, error: error.message };
  if ((rows ?? []).length !== 2) return { ok: false, error: 'pair_not_found' };

  const decidedAt = new Date().toISOString();
  for (const row of rows ?? []) {
    const otherId = row.id === idA ? idB : idA;
    const meta = { ...((row.metadata ?? {}) as Record<string, unknown>) };
    const confirmed = new Set<string>([
      ...((meta.confirmed_distinct_from as string[]) ?? []),
      otherId,
    ]);
    const distinct = new Set<string>([...((meta.distinct_from as string[]) ?? []), otherId]);
    const decisions = Array.isArray(meta.consolidation_decisions)
      ? [...(meta.consolidation_decisions as Array<Record<string, unknown>>)]
      : [];
    const withoutPair = decisions.filter((d) => d.pairKey !== pairKey);
    withoutPair.push({
      pairKey,
      leftEntityId: idA,
      rightEntityId: idB,
      decision,
      reasonCode: reasonCode ?? 'DISTINCT_IDENTITY_ASSERTION',
      source: 'USER_REVIEW',
      decidedAt,
    });
    meta.confirmed_distinct_from = [...confirmed];
    meta.distinct_from = [...distinct];
    meta.consolidation_decisions = withoutPair;

    const { error: updateError } = await supabaseAdmin
      .from('characters')
      .update({ metadata: meta, updated_at: decidedAt })
      .eq('id', row.id)
      .eq('user_id', userId);
    if (updateError) {
      logger.warn({ updateError, userId, id: row.id }, 'Failed to persist consolidation decision');
      return { ok: false, error: updateError.message };
    }

    void identityLedgerService.recordMutation({
      userId,
      entityId: row.id,
      entityType: 'character',
      mutationType: 'MERGE_REJECTED',
      newValue: { not_same_person: otherId, pairKey, decision },
      reason: `User marked pair as ${decision}`,
      source: 'USER',
    });
  }

  return { ok: true, pairKey };
}

export type ConsolidationRepairProposal = {
  pairKey: string;
  recommendation: ConsolidationRecommendation;
  reasonCode: ConsolidationReasonCode;
  leftName: string;
  rightName: string;
  proposedActions: string[];
};

/** Dry-run planner — never mutates records. */
export function planConsolidationRepairs(
  rows: ConsolidationCharacterRow[],
): ConsolidationRepairProposal[] {
  const groups = buildDuplicateReviewGroups(rows);
  return groups
    .filter((g) =>
      ['keep_separate', 'convert_descriptor', 'resolve_head_character', 'mark_distinct_people'].includes(
        g.recommendation,
      ),
    )
    .map((g) => ({
      pairKey: g.pair_key,
      recommendation: g.recommendation,
      reasonCode: g.reasonCode,
      leftName: g.characters[0]?.name ?? '',
      rightName: g.characters[1]?.name ?? '',
      proposedActions: [
        ...g.actions,
        ...g.characters.flatMap((c) =>
          (c.alias ?? [])
            .filter((a) => !validateAliasCandidate(a, { canonicalName: c.name }).accepted)
            .map((a) => `remove_invalid_alias:${c.name}:${a}`),
        ),
      ],
    }));
}

export const characterConsolidationReviewService = {
  scorePair: scoreConsolidationPair,
  buildGroups: buildDuplicateReviewGroups,
  persistDecision: persistConsolidationDecision,
  planRepairs: planConsolidationRepairs,
  pairKey: consolidationPairKey,
};
