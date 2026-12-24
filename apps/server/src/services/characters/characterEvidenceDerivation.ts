/**
 * Character evidence derivation — repair-on-read for people counts.
 *
 * A person can be real in the record without ever landing in the tables the
 * Characters list used to count: a move-in journal moment links her in
 * `journal_entries.metadata.character_ids`, a resolved event lists her (and
 * the user, as the literal string "Me") by name in `people[]`, and her card
 * carries kinship evidence — yet `character_memories`, `entity_facts`, and
 * `character_relationships` are all empty, so she read as
 * 0 moments / 0 memories / 0 connections.
 *
 * This pure module is the single derivation every read surface shares:
 * person references (ids, unique names/aliases, reserved self words) resolve
 * to character ids, evidence is counted by distinct source key (the same
 * journal moment arriving as a character_memory + a journal link + a
 * resolved event counts once), co-participants in a moment are connections,
 * and a card with real relationship evidence is connected to the user even
 * when no relationship row was ever written. Ambiguous names resolve to
 * nobody — a shared first name must never misattribute a moment.
 */
import { isSelfCharacterMetadata } from '../relationships/relatedPersonType';
import { isReviewPending, isSoftArchived } from '../reviewableRecord';
import { deriveRelationshipDepth } from './relationshipDepthDerivation';

export type EvidenceCharacter = {
  id: string;
  name?: string | null;
  alias?: string[] | null;
  archetype?: string | null;
  role?: string | null;
  relationship_depth?: string | null;
  metadata?: Record<string, unknown> | null;
  associated_with_character_ids?: string[] | null;
  mentioned_by_character_ids?: string[] | null;
  summary?: string | null;
  context_of_mention?: string | null;
  tags?: string[] | null;
};

export type EvidenceMoment = {
  /** Distinct source key, e.g. `journal:<id>` or `event:<id>`. */
  key: string;
  /** Raw person references: character ids, names, or reserved self words. */
  peopleRefs: Array<string | null | undefined>;
  title?: string | null;
  summary?: string | null;
  date?: string | null;
  /** Journal entry this moment came from, when known. */
  entryId?: string | null;
  /**
   * Cross-source identity (e.g. normalized title + date) when the same
   * moment can arrive as both a journal link and a resolved event.
   */
  dedupeKey?: string | null;
};

export type DerivedCharacterEvidence = {
  /** Distinct evidence sources (moments + facts + perceptions). */
  memoryCount: number;
  /** Distinct journal-linked memories (character_memories + journal links). */
  directMemoryCount: number;
  knowledgeCount: number;
  connectionIds: string[];
  moments: EvidenceMoment[];
};

const RESERVED_SELF_REFS = new Set(['me', 'myself', 'self', 'you', 'i', 'my', 'mine']);

function normalizeRef(ref: string): string {
  return ref.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isDistinctFromSelf(character: EvidenceCharacter): boolean {
  const meta = character.metadata ?? {};
  return meta.distinct_from_self === true || meta.confirmed_distinct === true;
}

/**
 * The account owner's card: explicit self flags first, then a reserved
 * self name ("Me" / "You"). A card the user confirmed distinct from
 * themselves is never the self card, whatever it is named.
 */
export function findSelfCharacter<T extends EvidenceCharacter>(
  characters: T[],
): T | null {
  const candidates = characters.filter((c) => !isDistinctFromSelf(c));
  return (
    candidates.find((c) => {
      const meta = c.metadata ?? {};
      return meta.is_self === true || meta.is_user === true;
    }) ??
    candidates.find((c) => isSelfCharacterMetadata(c.metadata, c.name)) ??
    null
  );
}

/**
 * Resolve raw person references to character ids. Ids pass through when
 * they name a known character; reserved self words ("Me") resolve to the
 * self card — never to a distinct card that happens to be named "Me";
 * names/aliases resolve only when exactly one character carries them.
 */
export function resolvePersonRefs(
  refs: Array<string | null | undefined>,
  characters: EvidenceCharacter[],
): string[] {
  const byId = new Map(characters.map((c) => [c.id, c]));
  const self = findSelfCharacter(characters);
  const idsByName = new Map<string, Set<string>>();
  for (const character of characters) {
    for (const label of [character.name, ...(character.alias ?? [])]) {
      if (!label) continue;
      const key = normalizeRef(label);
      if (!key) continue;
      if (!idsByName.has(key)) idsByName.set(key, new Set());
      idsByName.get(key)!.add(character.id);
    }
  }

  const resolved: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    resolved.push(id);
  };

  for (const raw of refs) {
    if (!raw) continue;
    const ref = String(raw).trim();
    if (!ref) continue;
    if (byId.has(ref)) {
      push(ref);
      continue;
    }
    const key = normalizeRef(ref);
    if (RESERVED_SELF_REFS.has(key)) {
      // "Me" in a people list is the narrator. If there is no self card,
      // it resolves to nobody rather than to a distinct namesake card.
      push(self?.id);
      continue;
    }
    const matches = idsByName.get(key);
    if (matches && matches.size === 1) push([...matches][0]);
    // Ambiguous or unknown names resolve to nobody (no misattribution).
  }
  return resolved;
}

/** Character ids uniquely named (name/alias, word-boundary) in journal text. */
export function journalMentionRefs(
  text: string,
  characters: EvidenceCharacter[],
): string[] {
  if (!text.trim()) return [];
  const hay = ` ${text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()} `;
  const owners = new Map<string, Set<string>>();
  for (const c of characters) {
    for (const label of [c.name, ...(c.alias ?? [])]) {
      if (!label || label.trim().length < 3) continue;
      const key = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      if (RESERVED_SELF_REFS.has(key)) continue;
      owners.set(key, new Set([...(owners.get(key) ?? []), c.id]));
    }
  }
  const refs: string[] = [];
  for (const [key, ids] of owners) {
    if (ids.size !== 1) continue; // ambiguous name -> nobody
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, 'u').test(hay))
      refs.push([...ids][0]!);
  }
  // Round 8a: unique first name — journal text says "Elena moved in" while
  // the card is "Elena Alvarez". Link only when exactly one character in
  // the roster carries that first name (as first name or alias token).
  const firstNameOwners = new Map<string, Set<string>>();
  for (const c of characters) {
    const labels = [c.name, ...(c.alias ?? [])].filter(
      (label): label is string => typeof label === 'string' && label.trim().length >= 3,
    );
    for (const label of labels) {
      const first = label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim()
        .split(/\s+/)[0]!;
      if (first.length < 3 || RESERVED_SELF_REFS.has(first)) continue;
      firstNameOwners.set(first, new Set([...(firstNameOwners.get(first) ?? []), c.id]));
    }
  }
  for (const [first, ids] of firstNameOwners) {
    if (ids.size !== 1) continue;
    const id = [...ids][0]!;
    if (refs.includes(id)) continue;
    const escaped = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([^\\p{L}\\p{N}]|$)`, 'u').test(hay)) refs.push(id);
  }
  // Round 8b: kinship-phrase linking — "In June 2025 I moved in with my
  // mother" names nobody, yet it is the (unique) mother's memory. Link
  // only when exactly one non-excluded character carries that kinship
  // role on record; two mothers (birth/step) resolve to nobody.
  const KIN_ROLE_ALIASES: Record<string, string> = {
    mom: 'mother', mama: 'mother', mother: 'mother',
    dad: 'father', papa: 'father', father: 'father',
    grandma: 'grandmother', abuela: 'grandmother', grandmother: 'grandmother',
    grandpa: 'grandfather', abuelo: 'grandfather', grandfather: 'grandfather',
    sister: 'sister', brother: 'brother', cousin: 'cousin',
    aunt: 'aunt', tia: 'aunt', uncle: 'uncle', tio: 'uncle',
    daughter: 'daughter', son: 'son', wife: 'wife', husband: 'husband',
  };
  const kinRoleOf = (c: EvidenceCharacter): string | null => {
    const meta = c.metadata ?? {};
    if (meta.is_public_figure === true) return null;
    const excluded =
      meta.family_excluded === true ||
      (typeof meta.family_excluded === 'object' &&
        meta.family_excluded !== null &&
        (meta.family_excluded as { value?: unknown }).value === true);
    if (excluded) return null;
    const candidates = [
      meta.relationship_to_user, meta.kinship_role, meta.kinship_label, c.role,
    ];
    for (const candidate of candidates) {
      if (typeof candidate !== 'string') continue;
      for (const token of candidate.toLowerCase().split(/[^a-zà-ÿ]+/)) {
        const role = KIN_ROLE_ALIASES[token.normalize('NFD').replace(/[\u0300-\u036f]/g, '')];
        if (role) return role;
      }
    }
    return null;
  };
  const kinPhrase = /\b(?:my|our)\s+(mother|mom|mama|father|dad|papa|sister|brother|cousin|aunt|uncle|grandmother|grandma|grandfather|grandpa|abuela|abuelo|tia|tio|daughter|son|wife|husband)\b/g;
  for (const match of hay.matchAll(kinPhrase)) {
    const wanted = KIN_ROLE_ALIASES[match[1]!];
    if (!wanted) continue;
    const ownersOfRole = characters.filter((c) => kinRoleOf(c) === wanted);
    if (ownersOfRole.length === 1 && !refs.includes(ownersOfRole[0]!.id)) {
      refs.push(ownersOfRole[0]!.id);
    }
  }
  return refs;
}

export function deriveCharacterEvidence(input: {
  characters: EvidenceCharacter[];
  /** Journal-linked memory rows (character_memories). */
  memoryLinks?: Array<{ character_id: string; journal_entry_id?: string | null }>;
  /** Moments from journal links / resolved events, refs unresolved. */
  moments?: EvidenceMoment[];
  factCharacterIds?: Array<string | null | undefined>;
  perceptionCharacterIds?: Array<string | null | undefined>;
  /** Explicit relationship rows, either direction. */
  relationshipPairs?: Array<{
    source_character_id?: string | null;
    target_character_id?: string | null;
    status?: string | null;
  }>;
}): Map<string, DerivedCharacterEvidence> {
  const { characters } = input;
  const knownIds = new Set(characters.map((c) => c.id));
  const self = findSelfCharacter(characters);

  const evidenceKeys = new Map<string, Set<string>>();
  const directKeys = new Map<string, Set<string>>();
  const knowledgeCounts = new Map<string, number>();
  const connections = new Map<string, Set<string>>();
  const momentsByCharacter = new Map<string, EvidenceMoment[]>();
  const momentKeysByCharacter = new Map<string, Set<string>>();

  for (const character of characters) {
    evidenceKeys.set(character.id, new Set());
    directKeys.set(character.id, new Set());
    connections.set(character.id, new Set());
    momentsByCharacter.set(character.id, []);
    momentKeysByCharacter.set(character.id, new Set());
  }

  const connect = (a: string, b: string) => {
    if (!knownIds.has(a) || !knownIds.has(b) || a === b) return;
    connections.get(a)!.add(b);
    connections.get(b)!.add(a);
  };

  const addMoment = (moment: EvidenceMoment, participantIds: string[], direct: boolean) => {
    const canonicalKey = moment.dedupeKey || moment.key;
    for (const id of participantIds) {
      if (!knownIds.has(id)) continue;
      evidenceKeys.get(id)!.add(canonicalKey);
      if (direct) directKeys.get(id)!.add(canonicalKey);
      if (!momentKeysByCharacter.get(id)!.has(canonicalKey)) {
        momentKeysByCharacter.get(id)!.add(canonicalKey);
        momentsByCharacter.get(id)!.push(moment);
      }
    }
    for (const a of participantIds) {
      for (const b of participantIds) connect(a, b);
    }
  };

  for (const link of input.memoryLinks ?? []) {
    if (!knownIds.has(link.character_id)) continue;
    const key = link.journal_entry_id
      ? `journal:${link.journal_entry_id}`
      : `memory:${link.character_id}:${directKeys.get(link.character_id)!.size}`;
    addMoment(
      { key, peopleRefs: [link.character_id], entryId: link.journal_entry_id ?? null },
      [link.character_id],
      true,
    );
  }

  for (const moment of input.moments ?? []) {
    const participantIds = resolvePersonRefs(moment.peopleRefs, characters);
    if (participantIds.length === 0) continue;
    // A journal-sourced moment is a direct memory for its participants;
    // a resolved event is canonical evidence for the same moment.
    addMoment(moment, participantIds, moment.key.startsWith('journal:'));
  }

  for (const [index, id] of (input.factCharacterIds ?? []).entries()) {
    if (!id || !knownIds.has(id)) continue;
    evidenceKeys.get(id)!.add(`fact:${index}`);
    knowledgeCounts.set(id, (knowledgeCounts.get(id) ?? 0) + 1);
  }
  for (const [index, id] of (input.perceptionCharacterIds ?? []).entries()) {
    if (!id || !knownIds.has(id)) continue;
    evidenceKeys.get(id)!.add(`perception:${index}`);
  }

  for (const pair of input.relationshipPairs ?? []) {
    const status = String(pair.status ?? 'active').toLowerCase();
    if (status !== 'active') continue;
    if (pair.source_character_id && pair.target_character_id) {
      connect(pair.source_character_id, pair.target_character_id);
    }
  }

  for (const character of characters) {
    for (const id of character.associated_with_character_ids ?? []) connect(character.id, id);
    for (const id of character.mentioned_by_character_ids ?? []) connect(character.id, id);
  }

  // Real relationship evidence connects a person to the user even when no
  // relationship row exists yet (kinship stamp, relationship_to_user, a
  // family/friend archetype that derives a real depth). Mentioned-only and
  // public-figure cards derive nothing and stay unconnected.
  if (self) {
    for (const character of characters) {
      if (character.id === self.id || isDistinctFromSelf(character)) continue;
      const depth = deriveRelationshipDepth({
        storedDepth: character.relationship_depth ?? null,
        archetype: character.archetype ?? null,
        role: character.role ?? null,
        metadata: character.metadata ?? null,
        tags: (character as { tags?: string[] | null }).tags ?? [],
        summary: character.summary ?? null,
        contextOfMention: character.context_of_mention ?? null,
      });
      if (depth && depth !== 'mentioned_only') connect(character.id, self.id);
    }
  }

  const result = new Map<string, DerivedCharacterEvidence>();
  for (const character of characters) {
    result.set(character.id, {
      memoryCount: evidenceKeys.get(character.id)!.size,
      directMemoryCount: directKeys.get(character.id)!.size,
      knowledgeCount: knowledgeCounts.get(character.id) ?? 0,
      connectionIds: [...connections.get(character.id)!],
      moments: momentsByCharacter.get(character.id)!,
    });
  }
  return result;
}

/**
 * Round 8: detail-surface evidence for one character — the same derivation
 * the Characters list applies, packaged for GET /:id / profile-bundle.
 * The detail loader used to return the raw stored relationship_depth and
 * count only character_memories rows, so opening a Mother/Family card
 * (list: close, memories linked) flipped it to mentioned_only with
 * 0 memories even when a journal move-in moment and "What I Know" facts
 * were on record. Pure: callers fetch rows, this derives.
 */
export type JournalEvidenceEntry = {
  id: string;
  summary?: string | null;
  content?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
  date?: string | null;
};

export type ResolvedEventEvidence = {
  id: string;
  title?: string | null;
  summary?: string | null;
  people?: unknown;
  metadata?: Record<string, unknown> | null;
  start_time?: string | null;
  created_at?: string | null;
};

export type CharacterFactEvidence = {
  fact?: string | null;
  category?: string | null;
  status?: string | null;
};

export type DerivedCharacterDetailEvidence = DerivedCharacterEvidence & {
  relationshipDepth: ReturnType<typeof deriveRelationshipDepth>;
};

function momentDedupeKey(title: unknown, date: unknown): string | undefined {
  const normalizedTitle = String(title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normalizedTitle) return undefined;
  const day = typeof date === 'string' ? date.slice(0, 10) : '';
  return `moment:${normalizedTitle}:${day}`;
}

/** Journal + resolved-event rows -> evidence moments (list-route parity). */
export function evidenceMomentsFromRows(input: {
  characters: EvidenceCharacter[];
  journalEntries?: JournalEvidenceEntry[];
  resolvedEvents?: ResolvedEventEvidence[];
}): EvidenceMoment[] {
  const moments: EvidenceMoment[] = [];
  for (const entry of input.journalEntries ?? []) {
    const meta = (entry.metadata ?? {}) as Record<string, unknown>;
    if (isReviewPending(meta) || isSoftArchived(meta)) continue;
    const refs = [
      ...(Array.isArray(meta.character_ids) ? meta.character_ids : []),
      ...(Array.isArray(meta.character_names) ? meta.character_names : []),
      ...(Array.isArray(meta.people) ? meta.people : []),
      // Text evidence: unique name / first name / "my mother" in the entry
      // links the memory even when no pipeline stamped character_ids.
      ...journalMentionRefs(
        `${entry.summary ?? ''} ${typeof entry.content === 'string' ? entry.content : ''}`,
        input.characters,
      ),
    ].filter((ref): ref is string => typeof ref === 'string' && ref.trim().length > 0);
    if (refs.length === 0) continue;
    moments.push({
      key: `journal:${entry.id}`,
      dedupeKey: momentDedupeKey(entry.summary ?? entry.content, entry.date ?? entry.created_at),
      peopleRefs: refs,
      title: entry.summary ?? null,
      summary: typeof entry.content === 'string' ? entry.content.slice(0, 240) : null,
      date: entry.date ?? entry.created_at ?? null,
      entryId: entry.id,
    });
  }
  for (const event of input.resolvedEvents ?? []) {
    const meta = (event.metadata ?? {}) as Record<string, unknown>;
    if (isReviewPending(meta)) continue;
    const sourceEntryId = [meta.journal_entry_id, meta.source_entry_id, meta.entry_id]
      .find((value): value is string => typeof value === 'string' && value.length > 0);
    moments.push({
      key: sourceEntryId ? `journal:${sourceEntryId}` : `event:${event.id}`,
      dedupeKey: sourceEntryId
        ? undefined
        : momentDedupeKey(event.title, event.start_time ?? event.created_at),
      peopleRefs: Array.isArray(event.people) ? event.people : [],
      title: event.title ?? null,
      summary: event.summary ?? null,
      date: event.start_time ?? event.created_at ?? null,
      entryId: sourceEntryId ?? null,
    });
  }
  return moments;
}

export type RosterFactEvidence = CharacterFactEvidence & {
  entity_id?: string | null;
};

export type RosterRelationshipPair = {
  source_character_id?: string | null;
  target_character_id?: string | null;
  status?: string | null;
  relationship_type?: string | null;
};

/**
 * Round 10: THE single count/depth source for every character surface.
 *
 * Live Rosa read four different stories at once — card "Mentioned Only /
 * 4 mentions" (raw books-BFF row), Info "close / 5 Memories" (detail
 * derivation), "How LoreBook knows them: 2 mentions" (provenance edges) —
 * because each surface counted a different table subset. Every surface now
 * renders this derivation: depth from kinship/fact/relationship evidence,
 * and one evidence count (distinct moments + facts + perceptions, floored
 * by the raw memory-row count, the canonical-event count, and any stamped
 * mention count already on the row) exposed as both memoryCount and
 * mentionCount so "signals" / "Memories" / "mentions" can never diverge.
 */
export type RosterCharacterEvidence = DerivedCharacterDetailEvidence & {
  mentionCount: number;
};

function stampedEvidenceCount(character: EvidenceCharacter): number {
  const meta = character.metadata ?? {};
  const stamped = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : 0;
  return Math.max(stamped(meta.mention_count), stamped(meta.source_memory_count));
}

export function deriveRosterCharacterEvidence(input: {
  characters: EvidenceCharacter[];
  journalEntries?: JournalEvidenceEntry[];
  resolvedEvents?: ResolvedEventEvidence[];
  /** "What I Know" facts for the roster (retracted rows are ignored). */
  facts?: RosterFactEvidence[];
  memoryLinks?: Array<{ character_id: string; journal_entry_id?: string | null }>;
  relationshipPairs?: RosterRelationshipPair[];
  perceptionCharacterIds?: Array<string | null | undefined>;
  /** Canonical resolved-event counts (unbounded read; floors the count). */
  canonicalEventCounts?: Map<string, number> | Record<string, number>;
  /** Exact character_memories row counts (floors the count). */
  rawMemoryCounts?: Map<string, number> | Record<string, number>;
}): Map<string, RosterCharacterEvidence> {
  const { characters } = input;
  const activeFacts = (input.facts ?? []).filter((fact) => {
    const status = String(fact.status ?? 'active').toLowerCase();
    return status !== 'contradicted' && status !== 'retracted' && status !== 'deleted';
  });
  const factsByCharacter = new Map<string, RosterFactEvidence[]>();
  for (const fact of activeFacts) {
    if (!fact.entity_id) continue;
    const existing = factsByCharacter.get(fact.entity_id) ?? [];
    existing.push(fact);
    factsByCharacter.set(fact.entity_id, existing);
  }
  const derived = deriveCharacterEvidence({
    characters,
    memoryLinks: input.memoryLinks ?? [],
    moments: evidenceMomentsFromRows({
      characters,
      journalEntries: input.journalEntries,
      resolvedEvents: input.resolvedEvents,
    }),
    factCharacterIds: activeFacts.map((fact) => fact.entity_id),
    perceptionCharacterIds: input.perceptionCharacterIds ?? [],
    relationshipPairs: input.relationshipPairs ?? [],
  });
  const countFrom = (
    counts: Map<string, number> | Record<string, number> | undefined,
    id: string,
  ): number => (counts instanceof Map ? counts.get(id) ?? 0 : counts?.[id] ?? 0);
  const rawLinkCounts = new Map<string, number>();
  for (const link of input.memoryLinks ?? []) {
    rawLinkCounts.set(link.character_id, (rawLinkCounts.get(link.character_id) ?? 0) + 1);
  }

  const result = new Map<string, RosterCharacterEvidence>();
  for (const character of characters) {
    const evidence = derived.get(character.id) ?? {
      memoryCount: 0,
      directMemoryCount: 0,
      knowledgeCount: 0,
      connectionIds: [],
      moments: [],
    };
    const characterFacts = factsByCharacter.get(character.id) ?? [];
    const rawMemoryCount = Math.max(
      countFrom(input.rawMemoryCounts, character.id),
      rawLinkCounts.get(character.id) ?? 0,
    );
    const memoryCount = Math.max(
      evidence.memoryCount,
      countFrom(input.canonicalEventCounts, character.id),
      rawMemoryCount,
      stampedEvidenceCount(character),
    );
    result.set(character.id, {
      ...evidence,
      memoryCount,
      mentionCount: memoryCount,
      directMemoryCount: Math.max(evidence.directMemoryCount, rawMemoryCount),
      relationshipDepth: deriveRelationshipDepth({
        storedDepth: character.relationship_depth ?? null,
        archetype: character.archetype ?? null,
        role: character.role ?? null,
        metadata: character.metadata ?? null,
        relationshipTypes: (input.relationshipPairs ?? [])
          .filter(
            (pair) =>
              String(pair.status ?? 'active').toLowerCase() === 'active' &&
              (pair.source_character_id === character.id ||
                pair.target_character_id === character.id),
          )
          .map((pair) => pair.relationship_type),
        tags: character.tags ?? [],
        summary: character.summary ?? null,
        contextOfMention: character.context_of_mention ?? null,
        factTexts: characterFacts.map((fact) => fact.fact),
        factCategories: characterFacts.map((fact) => fact.category),
      }),
    });
  }
  return result;
}

export function deriveCharacterDetailEvidence(input: {
  character: EvidenceCharacter;
  /** Full roster for name/kinship resolution; character is merged in. */
  characters: EvidenceCharacter[];
  journalEntries?: JournalEvidenceEntry[];
  resolvedEvents?: ResolvedEventEvidence[];
  /** This character's "What I Know" facts (retracted rows are ignored). */
  facts?: CharacterFactEvidence[];
  memoryLinks?: Array<{ character_id: string; journal_entry_id?: string | null }>;
  relationshipPairs?: RosterRelationshipPair[];
  perceptionCharacterIds?: Array<string | null | undefined>;
  canonicalEventCount?: number;
  rawMemoryCount?: number;
}): DerivedCharacterDetailEvidence {
  const characters = input.characters.some((c) => c.id === input.character.id)
    ? input.characters.map((c) => (c.id === input.character.id ? { ...c, ...input.character } : c))
    : [...input.characters, input.character];
  return (
    deriveRosterCharacterEvidence({
      characters,
      journalEntries: input.journalEntries,
      resolvedEvents: input.resolvedEvents,
      facts: (input.facts ?? []).map((fact) => ({ ...fact, entity_id: input.character.id })),
      memoryLinks: input.memoryLinks ?? [],
      relationshipPairs: input.relationshipPairs ?? [],
      perceptionCharacterIds: input.perceptionCharacterIds ?? [],
      canonicalEventCounts:
        input.canonicalEventCount != null
          ? { [input.character.id]: input.canonicalEventCount }
          : undefined,
      rawMemoryCounts:
        input.rawMemoryCount != null
          ? { [input.character.id]: input.rawMemoryCount }
          : undefined,
    }).get(input.character.id) ?? {
      memoryCount: 0,
      mentionCount: 0,
      directMemoryCount: 0,
      knowledgeCount: 0,
      connectionIds: [],
      moments: [],
      relationshipDepth: null,
    }
  );
}

/**
 * Last-resort identity evidence from the character row alone, for when the
 * full detail derivation throws. The loader used to swallow that failure at
 * debug level and return the raw stored values, so a Mother card with
 * counted mentions opened as mentioned_only / 0 memories / 0 connections
 * with nothing in the logs. Kinship metadata, stamped mention counts, and
 * associated ids are already on the row — depth and counts must never read
 * below what the row itself proves.
 */
export function identityEvidenceFallbackFromCharacter(input: {
  character: EvidenceCharacter;
  rawMemoryCount?: number;
  rawRelationshipCount?: number;
}): {
  relationshipDepth: ReturnType<typeof deriveRelationshipDepth>;
  memoryCount: number;
  relationshipCount: number;
} {
  const meta = input.character.metadata ?? {};
  const stampedCount = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : 0;
  const associatedIds = new Set(
    [
      ...(input.character.associated_with_character_ids ?? []),
      ...(input.character.mentioned_by_character_ids ?? []),
    ].filter((id) => id && id !== input.character.id),
  );
  return {
    relationshipDepth: deriveRelationshipDepth({
      storedDepth: input.character.relationship_depth ?? null,
      archetype: input.character.archetype ?? null,
      role: input.character.role ?? null,
      metadata: meta,
      tags: input.character.tags ?? [],
      summary: input.character.summary ?? null,
      contextOfMention: input.character.context_of_mention ?? null,
    }),
    memoryCount: Math.max(
      input.rawMemoryCount ?? 0,
      stampedCount(meta.mention_count),
      stampedCount(meta.source_memory_count),
    ),
    relationshipCount: Math.max(input.rawRelationshipCount ?? 0, associatedIds.size),
  };
}
