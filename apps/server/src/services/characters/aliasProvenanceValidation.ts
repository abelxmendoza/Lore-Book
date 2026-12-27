/**
 * Alias provenance validation — reject sentence fragments and malformed
 * possessives so they never drive automatic merge confidence.
 */

import { normalizeNameKey } from '../../utils/nameNormalization';
import {
  isRelationalPlaceholder,
  kinshipRoleKey,
  parseRelationalPlaceholder,
} from '../../utils/characterNameMatching';

const DISCOURSE_PREFIX_RE =
  /^(?:also|aka|a\.?k\.?a\.?|known as|called|named|alias|or|and|plus)\s+/i;

const SENTENCE_FRAGMENT_RE =
  /\b(?:who|that|which|because|when|where|while|from the|in the|at the)\b/i;

const MALFORMED_POSSESSIVE_RE = /\b\w+s['’]s\b|\b\w+['’]s\s*$/i;

/** Pronouns / self labels that leak onto other people's cards ("You", "Me"). */
const SELF_REFERENCE_ALIASES = new Set([
  'you', 'me', 'myself', 'self', 'i', 'my', 'mine', 'also you', 'and you',
]);

/** Labels that describe a slot, not a person — never identity evidence. */
const GENERIC_DESCRIPTOR_ALIASES = new Set([
  'unknown', 'someone', 'somebody', 'person', 'man', 'woman', 'guy', 'girl',
  'friend', 'a friend', 'the friend', 'my friend',
]);

export type AliasValidationResult = {
  value: string;
  accepted: boolean;
  confidence: number;
  reason?: string;
};

/**
 * Validate a candidate alias before it participates in duplicate scoring.
 * Low-confidence candidates may still be shown for review but must not
 * raise merge confidence.
 */
export function validateAliasCandidate(
  alias: string,
  opts?: { canonicalName?: string },
): AliasValidationResult {
  const raw = (alias ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return { value: raw, accepted: false, confidence: 0, reason: 'empty' };

  const key = normalizeNameKey(raw);
  if (SELF_REFERENCE_ALIASES.has(key)) {
    return { value: raw, accepted: false, confidence: 0, reason: 'self_reference' };
  }
  if (GENERIC_DESCRIPTOR_ALIASES.has(key)) {
    return { value: raw, accepted: false, confidence: 0.05, reason: 'generic_descriptor' };
  }
  // A bare kinship title ("Mom") is a role slot, not a unique alias: it must
  // not drive merge scoring between arbitrary cards. The dedupe queue reads
  // it separately as kinship evidence, and a confirmed merge may still carry
  // it onto the survivor (see filterCarriedAliases).
  if (kinshipRoleKey(raw)) {
    return { value: raw, accepted: false, confidence: 0.1, reason: 'bare_kinship_title' };
  }

  if (DISCOURSE_PREFIX_RE.test(raw)) {
    return { value: raw, accepted: false, confidence: 0.1, reason: 'discourse_prefix' };
  }

  // "Also Oscuridads" / pluralized discourse fragments
  if (/^also\s+\w+s$/i.test(raw) || /^also\s+/i.test(raw)) {
    return { value: raw, accepted: false, confidence: 0.05, reason: 'discourse_prefix' };
  }

  if (SENTENCE_FRAGMENT_RE.test(raw) && raw.split(/\s+/).length >= 4) {
    return { value: raw, accepted: false, confidence: 0.15, reason: 'sentence_fragment' };
  }

  if (MALFORMED_POSSESSIVE_RE.test(raw) && !parseRelationalPlaceholder(raw)) {
    return { value: raw, accepted: false, confidence: 0.2, reason: 'malformed_possessive' };
  }

  // Multi-person descriptive phrases / spatial phrases are not aliases.
  if (isRelationalPlaceholder(raw)) {
    return { value: raw, accepted: false, confidence: 0.2, reason: 'relational_descriptor' };
  }

  if (/\b(?:next to|beside|near|across from)\b/i.test(raw)) {
    return { value: raw, accepted: false, confidence: 0.15, reason: 'spatial_context' };
  }

  if (opts?.canonicalName && normalizeNameKey(raw) === normalizeNameKey(opts.canonicalName)) {
    return { value: raw, accepted: false, confidence: 0, reason: 'same_as_canonical' };
  }

  // Single-token aliases are fine; long descriptive labels are weak.
  if (raw.split(/\s+/).length >= 6) {
    return { value: raw, accepted: true, confidence: 0.35, reason: 'long_descriptive_weak' };
  }

  return { value: raw, accepted: true, confidence: 0.85 };
}

/** Aliases safe to use for identity scoring (excludes malformed / discourse junk). */
export function filterScoringAliases(
  aliases: Array<string | null | undefined>,
  opts?: { canonicalName?: string },
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const alias of aliases) {
    const result = validateAliasCandidate(alias ?? '', opts);
    if (!result.accepted || result.confidence < 0.5) continue;
    const key = normalizeNameKey(result.value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(result.value);
  }
  return out;
}

/** Aliases on a card that are pollution: shown in the dedupe queue, never scored. */
export function pollutedAliases(
  aliases: Array<string | null | undefined>,
  opts?: { canonicalName?: string },
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const alias of aliases) {
    const result = validateAliasCandidate(alias ?? '', opts);
    if (result.accepted) continue;
    // Same-as-canonical is redundant, not pollution worth surfacing.
    if (result.reason === 'same_as_canonical' || result.reason === 'empty') continue;
    const key = normalizeNameKey(result.value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(result.value);
  }
  return out;
}

/**
 * Aliases a confirmed merge may carry onto the survivor. Drops pollution
 * (self-reference, discourse fragments, generic descriptors) so a merge does
 * not spread it, but keeps a bare kinship title ("Mom") — after the user
 * confirms Mom is this person, that label is how future mentions match.
 */
export function filterCarriedAliases(
  aliases: Array<string | null | undefined>,
  opts?: { canonicalName?: string },
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const alias of aliases) {
    const result = validateAliasCandidate(alias ?? '', opts);
    if (!result.accepted && result.reason !== 'bare_kinship_title') continue;
    const key = normalizeNameKey(result.value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(result.value);
  }
  return out;
}
