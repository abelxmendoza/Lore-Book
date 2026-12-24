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
