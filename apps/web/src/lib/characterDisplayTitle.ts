import type { Character } from '../components/characters/CharacterProfileCard';
import type { CharacterDisplayTitle, TitleStability } from '../api/characterTitle';
import {
  composeDisplayNameWithEpithet,
  isThemeShapedEpithet,
  resolveStoredEpithet,
  stripPersonNameEpithet,
} from './personNameEpithet';

const STABILITY_LABEL: Record<TitleStability, string> = {
  locked: 'Pinned',
  stable: 'Auto',
  suggested_update: 'Suggested update',
  temporary: 'Temporary',
  needs_resolution: 'Needs resolution',
};

/**
 * Structured names (first/middle/last + aliases) are the source of truth for "who they are".
 * The card/display title is a *presentation* concern: nickname + real name + optional
 * story epithet. Primary `characters.name` stays clean; epithets compose as
 * "Name the Epithet" from metadata.epithet / contextual_title.
 */

export function getStructuredFullName(character: any): string {
  const first = (character.first_name || '').trim();
  const middle = ((character.metadata?.middle_name as string) || character.middle_name || '').trim();
  const last = (character.last_name || '').trim();
  const parts = [first, middle, last].filter(Boolean);
  return parts.length ? parts.join(' ') : stripPersonNameEpithet(character.name || '').trim();
}

const GENERIC_KINSHIP_LABEL_RE =
  /^(?:my\s+)?(?:mom|mother|dad|father|grandma|grandpa|abuela|abuelo|aunt|uncle|cousin|sister|brother)$/i;

/**
 * A generic kinship label ("Mom") is a placeholder, not a name. When canon
 * carries the person's real name (structured name, real_name metadata, or a
 * non-kinship alias), the real name wins for display; the kinship label
 * stays as context. Returns null when no real name is on record — the
 * label then stands honestly until review/extraction supplies a name.
 */
export function realNameBehindKinshipLabel(character: {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  alias?: string[] | null;
  metadata?: Record<string, unknown> | null;
}): string | null {
  if (!GENERIC_KINSHIP_LABEL_RE.test((character.name ?? '').trim())) return null;
  const meta = character.metadata ?? {};
  const structured = [character.first_name, character.last_name]
    .filter((v): v is string => Boolean(v?.trim()))
    .join(' ')
    .trim();
  if (structured && !GENERIC_KINSHIP_LABEL_RE.test(structured)) return structured;
  for (const key of ['real_name', 'canonical_name', 'full_name']) {
    const value = meta[key];
    if (typeof value === 'string' && value.trim() && !GENERIC_KINSHIP_LABEL_RE.test(value.trim())) {
      return value.trim();
    }
  }
  const aliasName = (character.alias ?? []).find(
    (a) => a?.trim() && !GENERIC_KINSHIP_LABEL_RE.test(a.trim()) && a.trim().includes(' '),
  );
  return aliasName?.trim() ?? null;
}

function baseIdentityTitle(
  character: Pick<Character, 'name' | 'metadata' | 'first_name' | 'last_name' | 'alias'> & {
    first_name?: string;
    last_name?: string;
    alias?: string[];
  },
): string {
  const meta = character.metadata ?? {};
  const stored = meta.display_title as CharacterDisplayTitle | undefined;
  if (stored?.primaryTitle?.trim() && storedTitleStillValid(stored, character)) {
    return stripPersonNameEpithet(stored.primaryTitle.trim());
  }

  const first = (character.first_name || '').trim();
  const last = (character.last_name || '').trim();
  const aliases = getCharacterAliases(character as any);
  const epithet = resolveStoredEpithet(meta as Record<string, unknown>);
  const nickname =
    aliases.find(
      (a) =>
        a &&
        a.toLowerCase() !== first.toLowerCase() &&
        (!epithet || a.toLowerCase() !== epithet.toLowerCase()),
    ) || '';

  if (nickname && first) {
    const base = last ? `${first} ${last}` : first;
    if (nickname.toLowerCase() === base.toLowerCase() || nickname.toLowerCase() === first.toLowerCase()) {
      return base;
    }
    return `${nickname} (${base})`;
  }

  const full = [first, last].filter(Boolean).join(' ').trim();
  if (full) return full;

  const realName = realNameBehindKinshipLabel(character);
  if (realName) return realName;

  return stripPersonNameEpithet(character.name || '').trim() || 'Unknown';
}

export function getCharacterDisplayTitle(
  character: Pick<Character, 'name' | 'metadata' | 'first_name' | 'last_name' | 'alias'> & {
    first_name?: string;
    last_name?: string;
    alias?: string[];
  },
): string {
  const meta = character.metadata ?? {};
  const stored = meta.display_title as CharacterDisplayTitle | undefined;
  // A user-locked title is an explicit, deliberate choice — it must win outright,
  // not get silently recomposed with an unrelated fantasy epithet.
  if (stored?.stability === 'locked' && stored.primaryTitle?.trim()) {
    return stripPersonNameEpithet(stored.primaryTitle.trim());
  }

  const epithet = resolveStoredEpithet(meta as Record<string, unknown>);
  // The protagonist card is identity, not a story-epithet composition, unless
  // the user pinned one.
  const isSelf = meta.is_self === true || meta.is_user === true;
  if (isSelf && meta.epithet_pinned !== true) {
    return baseIdentityTitle(character);
  }
  // When an epithet is present, prefer the clean Character Book primary name so
  // kinship titles ("Aunt Maribel") aren't reduced to first-name-only.
  const primary = stripPersonNameEpithet(character.name || '').trim();
  const realName = realNameBehindKinshipLabel(character);
  const base = realName ?? (epithet && primary ? primary : baseIdentityTitle(character));
  return composeDisplayNameWithEpithet(base, epithet);
}

export function getCharacterSubtitle(
  character: Pick<Character, 'metadata' | 'name' | 'alias'>,
): string | null {
  const meta = character.metadata ?? {};
  if (typeof meta.character_subtitle === 'string' && meta.character_subtitle.trim()) {
    return meta.character_subtitle.trim();
  }
  // Epithet already lives in the display title — don't repeat as subtitle.
  if (resolveStoredEpithet(meta as Record<string, unknown>)) {
    const stored = meta.display_title as CharacterDisplayTitle | undefined;
    if (stored?.evidencePhrases?.[0]) return stored.evidencePhrases[0];
    return null;
  }
  const stored = meta.display_title as CharacterDisplayTitle | undefined;
  if (stored?.evidencePhrases?.[0]) return stored.evidencePhrases[0];
  return null;
}

export function suggestDisplayTitleFromNames(
  character: any,
  options: { includeContext?: boolean; context?: string } = {},
): string {
  const base = getCharacterDisplayTitle(character);
  if (!options.includeContext) return base;

  const role = (character.role || character.metadata?.role || '').trim();
  const archetype = (character.archetype || '').trim();
  const ctx = options.context || role || archetype;
  if (ctx && !base.toLowerCase().includes(ctx.toLowerCase())) {
    return `${base} — ${ctx}`;
  }
  return base;
}

export function getTitleStability(character: Pick<Character, 'metadata'>): TitleStability {
  const meta = character.metadata ?? {};
  const stored = meta.display_title as CharacterDisplayTitle | undefined;
  return stored?.stability ?? 'stable';
}

export function getTitleStabilityLabel(character: Pick<Character, 'metadata'>): string {
  return STABILITY_LABEL[getTitleStability(character)];
}

function storedTitleStillValid(
  stored: CharacterDisplayTitle,
  character: Pick<Character, 'alias' | 'metadata'>,
): boolean {
  if (stored.stability === 'locked') return true;
  const title = stored.primaryTitle.trim();
  const nicknameMatch = title.match(/^(.+?)\s+\((.+)\)$/);
  if (!nicknameMatch) return true;
  const nick = nicknameMatch[1].trim();
  const aliases = getCharacterAliases(character);
  return aliases.some((alias) => alias.toLowerCase() === nick.toLowerCase());
}

export function getCharacterAliases(character: Pick<Character, 'metadata' | 'alias' | 'name'>): string[] {
  const meta = character.metadata ?? {};
  const stored = meta.display_title as CharacterDisplayTitle | undefined;
  const fromTitle = stored?.aliases?.map((a) => a.value) ?? [];
  const legacy = character.alias ?? [];
  // The alias column is the curated list. Don't resurrect nicknames the user
  // already removed from the card just because display_title metadata is stale.
  const raw = Array.isArray(character.alias)
    ? [...new Set(legacy.filter(Boolean))]
    : [...new Set([...fromTitle, ...legacy].filter(Boolean))];

  const epithet = resolveStoredEpithet(meta as Record<string, unknown>);
  const composed = epithet
    ? composeDisplayNameWithEpithet(stripPersonNameEpithet(character.name || ''), epithet)
    : null;
  const isSelf = meta.is_self === true || meta.is_user === true;

  return raw.filter((alias) => {
    if (composed && alias.trim().toLowerCase() === composed.toLowerCase()) return false;
    if (epithet && alias.trim().toLowerCase() === epithet.toLowerCase() && isSelf) return false;
    if (isThemeShapedEpithet(alias)) return false;
    if (/\s+the\s+/i.test(alias) && isSelf) return false;
    return true;
  });
}
