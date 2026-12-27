/**
 * Character profile overview derivation.
 *
 * One honest summary of a person card: attached handles/social accounts,
 * which integrations/sources recorded facts about them, relationships,
 * the life eras (or years) they appear in, events/memories shared with
 * them, and identity-review warnings for cards that may not be a person
 * at all (a trip, a place/org/product, a kinship title, a duplicate
 * self card, a leaked full-name alias).
 *
 * Rules this module enforces:
 * - Every fact carries a provenance label. When the source was not
 *   recorded, the label says so — provenance is never invented.
 * - Identity warnings are confirm-only. Nothing here merges, moves, or
 *   deletes a card; the user confirms in the dedupe queue / reclassify
 *   flow. Similar names alone never imply the same person.
 * - Eras are only claimed when canonical era ranges are supplied and a
 *   dated shared memory actually falls inside the era. Otherwise the
 *   overview reports plain years from dated shared memories.
 */

import {
  attachedSocialAccounts,
  SOCIAL_PLATFORM_LABELS,
  type SocialMediaRecord,
  type SocialPlatform,
} from './socialAccounts';

export type OverviewSharedMemory = {
  id?: string;
  date?: string | null;
  occurredAt?: string | null;
  mentionedAt?: string | null;
  summary?: string | null;
  occurrenceStatus?: 'confirmed' | 'range' | 'unresolved' | string | null;
  canonicalEventId?: string | null;
};

export type OverviewRelationship = {
  character_id?: string;
  character_name?: string | null;
  relationship_type?: string | null;
  status?: string | null;
  summary?: string | null;
};

export type OverviewCharacter = {
  name: string;
  alias?: string[] | null;
  role?: string | null;
  archetype?: string | null;
  summary?: string | null;
  social_media?: SocialMediaRecord | null;
  metadata?: Record<string, unknown> | null;
  relationships?: OverviewRelationship[] | null;
  shared_memories?: OverviewSharedMemory[] | null;
  primary_organization?: { name: string; role?: string | null } | null;
  species?: string | null;
};

export type OverviewEra = {
  id?: string;
  title: string;
  time_start?: string | null;
  time_end?: string | null;
  is_current?: boolean;
};

export type ProfileFact = {
  label: string;
  value: string;
  /** Where this fact came from, or an explicit "not recorded". */
  provenance: string;
};

export type ProfileHandle = {
  platform: SocialPlatform;
  platformLabel: string;
  label: string;
  url: string | null;
  provenance: string;
};

export type ProfileIntegration = {
  /** e.g. "Instagram handle via mcp:claude", "import:spotify". */
  source: string;
  detail: string;
};

export type ProfileEventTogether = {
  dateLabel: string;
  summary: string;
  provenance: string;
};

export type ProfileEraAppearance = {
  title: string;
  rangeLabel: string;
  sharedMemoryCount: number;
  provenance: string;
};

export type IdentityWarningKind =
  | 'self_name'
  | 'kinship_title_only'
  | 'possible_event_or_trip'
  | 'possible_place_or_org'
  | 'full_name_alias'
  | 'alias_matches_other_card'
  | 'shared_given_name';

export type IdentityWarning = {
  kind: IdentityWarningKind;
  message: string;
  /** Confirm-only next step. Never an automatic action. */
  action: string;
};

export type CharacterProfileOverview = {
  facts: ProfileFact[];
  handles: ProfileHandle[];
  integrations: ProfileIntegration[];
  relationships: ProfileFact[];
  eventsTogether: ProfileEventTogether[];
  eras: ProfileEraAppearance[];
  /** Fallback when canonical eras are unavailable: years with dated shared memories. */
  yearsTogether: Array<{ year: number; sharedMemoryCount: number }>;
  identityWarnings: IdentityWarning[];
};

const NOT_RECORDED = 'Source not recorded on this card';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function socialMediaOf(character: OverviewCharacter): SocialMediaRecord | null {
  if (character.social_media) return character.social_media;
  const fromMeta = asRecord(character.metadata?.social_media);
  return (fromMeta as SocialMediaRecord | null) ?? null;
}

function handleProvenance(
  character: OverviewCharacter,
  platform: SocialPlatform,
): { provenance: string; via: string | null } {
  const all = asRecord(character.metadata?.social_media_provenance);
  const entry = asRecord(all?.[platform]);
  if (!entry) {
    return {
      provenance: `${NOT_RECORDED} — attached before provenance tracking, or by hand`,
      via: null,
    };
  }
  const source = asString(entry.source);
  const via = asString(entry.via);
  const attachedAt = asString(entry.attached_at);
  const parts = [
    source === 'user_confirmed' ? 'You confirmed this account' : source ? `Source: ${source}` : null,
    via ? `via ${via}` : null,
    attachedAt ? `attached ${attachedAt.slice(0, 10)}` : null,
  ].filter(Boolean);
  return { provenance: parts.join(' · ') || NOT_RECORDED, via };
}

/** Integration/source stamps actually recorded on the card — never guessed. */
function integrationsOf(character: OverviewCharacter, handles: ProfileHandle[]): ProfileIntegration[] {
  const out: ProfileIntegration[] = [];
  const seen = new Set<string>();
  const push = (source: string, detail: string) => {
    const key = `${source}|${detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ source, detail });
  };

  for (const handle of handles) {
    const { via } = handleProvenance(character, handle.platform);
    if (via) push(via, `${handle.platformLabel} account ${handle.label} attached through this integration`);
  }

  const meta = character.metadata ?? {};
  for (const key of ['source', 'import_source', 'created_via', 'origin']) {
    const value = asString(meta[key]);
    if (value) push(value, `Card recorded with ${key.replace(/_/g, ' ')} “${value}”`);
  }
  const provenance = asRecord(meta.provenance);
  const provSource = asString(provenance?.source) ?? asString(provenance?.via);
  if (provSource) push(provSource, 'Provenance stamp recorded on this card');

  return out;
}

function memoryDate(memory: OverviewSharedMemory): Date | null {
  for (const raw of [memory.occurredAt, memory.date, memory.mentionedAt]) {
    if (!raw) continue;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function eventsTogetherOf(character: OverviewCharacter): ProfileEventTogether[] {
  const memories = [...(character.shared_memories ?? [])];
  memories.sort((a, b) => (memoryDate(b)?.getTime() ?? 0) - (memoryDate(a)?.getTime() ?? 0));
  return memories.slice(0, 8).map((memory) => {
    const date = memoryDate(memory);
    const provenance = memory.canonicalEventId
      ? 'Canonical event in your lore'
      : memory.occurrenceStatus === 'confirmed'
        ? 'Dated shared memory, occurrence confirmed'
        : memory.occurrenceStatus === 'range'
          ? 'Dated shared memory, date is a range'
          : 'Shared memory — exact occurrence date not confirmed';
    return {
      dateLabel: date ? date.toISOString().slice(0, 10) : 'Undated',
      summary: asString(memory.summary) ?? 'Shared memory (no summary recorded)',
      provenance,
    };
  });
}

function erasOf(
  character: OverviewCharacter,
  eras: OverviewEra[] | undefined,
): { eras: ProfileEraAppearance[]; yearsTogether: CharacterProfileOverview['yearsTogether'] } {
  const dates = (character.shared_memories ?? [])
    .map(memoryDate)
    .filter((d): d is Date => d !== null);

  const byYear = new Map<number, number>();
  for (const date of dates) {
    const year = date.getUTCFullYear();
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
  }
  const yearsTogether = [...byYear.entries()]
    .map(([year, sharedMemoryCount]) => ({ year, sharedMemoryCount }))
    .sort((a, b) => a.year - b.year);

  if (!eras?.length) return { eras: [], yearsTogether };

  const appearances: ProfileEraAppearance[] = [];
  for (const era of eras) {
    const start = era.time_start ? new Date(era.time_start) : null;
    const end = era.time_end ? new Date(era.time_end) : null;
    if (!start || Number.isNaN(start.getTime())) continue;
    const count = dates.filter(
      (d) => d >= start && (!end || Number.isNaN(end.getTime()) || d <= end),
    ).length;
    if (count === 0) continue;
    appearances.push({
      title: era.title,
      rangeLabel: `${start.toISOString().slice(0, 7)} – ${
        end && !Number.isNaN(end.getTime()) ? end.toISOString().slice(0, 7) : era.is_current ? 'now' : 'open'
      }`,
      sharedMemoryCount: count,
      provenance: 'Dated shared memories fall inside this canonical life era',
    });
  }
  return { eras: appearances, yearsTogether };
}

// ── Identity-review warnings (confirm-only) ─────────────────────────────────

const KINSHIP_TITLES = new Set([
  'mom', 'mother', 'mama', 'dad', 'father', 'papa', 'abuela', 'abuelo',
  'grandma', 'grandpa', 'grandmother', 'grandfather', 'nana', 'tio', 'tía',
  'tia', 'uncle', 'aunt', 'cousin', 'sister', 'brother', 'hermana', 'hermano',
]);

const EVENT_WORDS = new Set([
  'trip', 'tour', 'vacation', 'honeymoon', 'wedding', 'party', 'concert',
  'festival', 'reunion', 'graduation', 'birthday', 'retreat', 'getaway',
]);

const ORG_PLACE_WORDS = new Set([
  'inc', 'llc', 'corp', 'corporation', 'company', 'hotel', 'motel', 'street',
  'avenue', 'boulevard', 'airport', 'school', 'university', 'college',
  'hospital', 'church', 'restaurant', 'cafe', 'gym', 'studio', 'records',
]);

/** Brand + device names ("Amazon Ring") are products, not people. The
 * device word alone is not enough — Ring is also a surname. */
const PRODUCT_BRANDS = new Set(['amazon', 'google', 'apple', 'meta', 'nest', 'blink', 'wyze']);
const PRODUCT_WORDS = new Set(['ring', 'doorbell', 'camera', 'echo', 'alexa', 'home', 'watch']);

function tokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[()]/g, ' ')
    .split(/[^a-zà-ÿ0-9]+/i)
    .filter(Boolean);
}

function normalizeName(name: string): string {
  return tokens(name).join(' ');
}

export function identityWarningsFor(
  character: OverviewCharacter,
  otherNames: string[] = [],
): IdentityWarning[] {
  const warnings: IdentityWarning[] = [];
  const name = (character.name ?? '').trim();
  const nameTokens = tokens(name);
  const confirmOnly = 'Nothing merges or moves automatically — you confirm first.';

  if (/^(you|me|myself)(\s*\(.+\))?$/i.test(name) || /^(you|me)\s*[-–—]\s*\S+/i.test(name)) {
    warnings.push({
      kind: 'self_name',
      message: `“${name}” looks like a duplicate self card, not another person.`,
      action: `Confirm in the dedupe queue whether this is you. ${confirmOnly}`,
    });
  } else if (nameTokens.length > 0 && nameTokens.every((t) => KINSHIP_TITLES.has(t))) {
    warnings.push({
      kind: 'kinship_title_only',
      message: `“${name}” is a kinship title with no name — it may duplicate a named relative's card.`,
      action: `Confirm in the dedupe queue which named person this is, or keep it separate. ${confirmOnly}`,
    });
  }

  if (
    nameTokens.length >= 2 &&
    EVENT_WORDS.has(nameTokens[nameTokens.length - 1])
  ) {
    warnings.push({
      kind: 'possible_event_or_trip',
      message: `“${name}” reads like an event or trip, not a person.`,
      action: `If so, reclassify it to the Events book from this profile. ${confirmOnly}`,
    });
  } else if (
    nameTokens.length >= 2 &&
    !character.species &&
    (nameTokens.some((t) => ORG_PLACE_WORDS.has(t)) ||
      (PRODUCT_BRANDS.has(nameTokens[0]) &&
        nameTokens.slice(1).some((t) => PRODUCT_WORDS.has(t))))
  ) {
    warnings.push({
      kind: 'possible_place_or_org',
      message: `“${name}” reads like a place, organization, or product, not a person.`,
      action: `If so, reclassify it to Groups or Places from this profile. ${confirmOnly}`,
    });
  }

  const otherNormalized = new Map(otherNames.map((n) => [normalizeName(n), n]));
  for (const alias of character.alias ?? []) {
    const aliasName = (alias ?? '').trim();
    if (!aliasName || normalizeName(aliasName) === normalizeName(name)) continue;
    const match = otherNormalized.get(normalizeName(aliasName));
    if (match) {
      warnings.push({
        kind: 'alias_matches_other_card',
        message: `Alias “${aliasName}” is the exact name of another card (“${match}”). That can be a real alternate name — or another person's name leaked onto this card.`,
        action: `Confirm in the dedupe queue; do not merge on the alias alone. ${confirmOnly}`,
      });
      continue;
    }
    const aliasTokens = tokens(aliasName);
    const sharesToken = aliasTokens.some((t) => nameTokens.includes(t));
    if (aliasTokens.length >= 2 && !sharesToken) {
      warnings.push({
        kind: 'full_name_alias',
        message: `Alias “${aliasName}” is a full name that shares no part with “${name}”. Confirm it really is this person and not alias pollution from another card.`,
        action: `Remove the alias or confirm it in the dedupe queue. ${confirmOnly}`,
      });
    }
  }

  const given = nameTokens[0];
  if (given && nameTokens.length >= 2) {
    const sameGiven = otherNames.filter((other) => {
      const otherTokens = tokens(other);
      return (
        otherTokens.length >= 2 &&
        otherTokens[0] === given &&
        normalizeName(other) !== normalizeName(name)
      );
    });
    if (sameGiven.length > 0) {
      warnings.push({
        kind: 'shared_given_name',
        message: `Another card shares the given name “${given}” (${sameGiven.join(', ')}). A shared given name does not make them the same person — relatives often share one.`,
        action: `Keep them separate unless you confirm they are one person in the dedupe queue. ${confirmOnly}`,
      });
    }
  }

  return warnings;
}

export function buildCharacterProfileOverview(
  character: OverviewCharacter,
  opts: { eras?: OverviewEra[]; otherNames?: string[] } = {},
): CharacterProfileOverview {
  const meta = character.metadata ?? {};
  const facts: ProfileFact[] = [];
  const pushFact = (label: string, value: string | null | undefined, provenance = NOT_RECORDED) => {
    const trimmed = asString(value ?? null);
    if (trimmed) facts.push({ label, value: trimmed, provenance });
  };

  pushFact('Role', character.role);
  pushFact('Archetype', character.archetype);
  pushFact(
    'Kinship',
    asString(meta.kinship_label) ?? asString(meta.kinship_role),
    'Recorded kinship on this card',
  );
  if (character.primary_organization?.name) {
    pushFact(
      'Group / organization',
      character.primary_organization.role
        ? `${character.primary_organization.name} (${character.primary_organization.role})`
        : character.primary_organization.name,
      'Main group affiliation recorded on this card',
    );
  }
  const aliases = (character.alias ?? []).map((a) => a?.trim()).filter(Boolean) as string[];
  if (aliases.length > 0) {
    pushFact('Also known as', aliases.join(', '), 'Aliases recorded on this card — confirm any you do not recognize');
  }

  const handles: ProfileHandle[] = attachedSocialAccounts(socialMediaOf(character)).map(
    (account) => ({
      platform: account.platform,
      platformLabel: SOCIAL_PLATFORM_LABELS[account.platform],
      label: account.label,
      url: account.url,
      provenance: handleProvenance(character, account.platform).provenance,
    }),
  );

  const relationships: ProfileFact[] = (character.relationships ?? [])
    .filter((rel) => asString(rel.character_name) || asString(rel.relationship_type))
    .map((rel) => ({
      label: asString(rel.relationship_type) ?? 'Connection',
      value: asString(rel.character_name) ?? 'Unnamed connection',
      provenance: rel.status
        ? `Recorded link · status: ${rel.status}`
        : 'Recorded link on this card',
    }));

  const { eras, yearsTogether } = erasOf(character, opts.eras);

  return {
    facts,
    handles,
    integrations: integrationsOf(character, handles),
    relationships,
    eventsTogether: eventsTogetherOf(character),
    eras,
    yearsTogether,
    identityWarnings: identityWarningsFor(character, opts.otherNames ?? []),
  };
}
