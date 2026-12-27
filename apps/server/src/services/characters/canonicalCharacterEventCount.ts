/**
 * Canonical character event membership: resolved_events.people[].
 *
 * people[] entries are not always character ids — ingestion also writes
 * plain names and the literal "Me" for the narrator. Counting only id
 * matches credited those events to nobody (and left the named person at
 * zero moments), so references resolve through the shared derivation:
 * unique names/aliases to their card, reserved self words to the self
 * card, ambiguous names to nobody.
 */
import { supabaseAdmin } from '../supabaseClient';
import { isReviewPending } from '../reviewableRecord';
import {
  resolvePersonRefs,
  type EvidenceCharacter,
} from './characterEvidenceDerivation';

async function loadCharactersForResolution(
  userId: string,
  characterIds: string[],
): Promise<EvidenceCharacter[]> {
  const { data } = await supabaseAdmin
    .from('characters')
    .select('id, name, alias, metadata')
    .eq('user_id', userId);
  const rows = (data ?? []) as EvidenceCharacter[];
  if (rows.length > 0) return rows;
  // No roster read (or empty): id references still count for known ids.
  return characterIds.map((id) => ({ id }));
}

export async function countCanonicalEventsForCharacter(
  userId: string,
  characterId: string,
): Promise<number> {
  const counts = await countCanonicalEventsForCharacters(userId, [characterId]);
  return counts.get(characterId) ?? 0;
}

export type CanonicalEventCountPreload = {
  /** Roster already read by the caller — skips a duplicate characters query. */
  characters?: EvidenceCharacter[];
};

export async function countCanonicalEventsForCharacters(
  userId: string,
  characterIds: string[],
  preloaded?: CanonicalEventCountPreload,
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const id of characterIds) counts.set(id, 0);
  if (characterIds.length === 0) return counts;

  const [{ data }, characters] = await Promise.all([
    supabaseAdmin
      .from('resolved_events')
      .select('id, people, metadata')
      .eq('user_id', userId),
    preloaded?.characters?.length
      ? Promise.resolve(preloaded.characters)
      : loadCharactersForResolution(userId, characterIds),
  ]);

  for (const row of data ?? []) {
    if (isReviewPending(row.metadata)) continue;
    const participantIds = resolvePersonRefs(
      (row.people as string[] | null) ?? [],
      characters,
    );
    for (const personId of participantIds) {
      if (!counts.has(personId)) continue;
      counts.set(personId, (counts.get(personId) ?? 0) + 1);
    }
  }
  return counts;
}
