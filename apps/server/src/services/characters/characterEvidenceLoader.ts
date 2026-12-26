/**
 * Shared evidence loader — fetches the rows behind
 * deriveRosterCharacterEvidence once for a whole roster, so the Characters
 * card (books BFF), the characters list, and the detail/Info identity all
 * render the same depth and the same count for a person (round 10: Rosa
 * read Mentioned Only/4 on the card vs close/5 in Info because the card
 * served the raw row while Info derived).
 *
 * Soft-fails per source: a failed query is logged and that source counts
 * as empty; a total failure falls back to row-level evidence so a mother
 * card never drops back to mentioned_only / 0.
 */
import { logger } from '../../logger';
import { supabaseAdmin } from '../supabaseClient';
import {
  deriveRosterCharacterEvidence,
  identityEvidenceFallbackFromCharacter,
  type EvidenceCharacter,
  type RosterCharacterEvidence,
} from './characterEvidenceDerivation';

export const EVIDENCE_CHARACTER_COLUMNS =
  'id, name, alias, archetype, role, relationship_depth, tags, summary, context_of_mention, metadata, associated_with_character_ids, mentioned_by_character_ids';

export async function loadRosterCharacterEvidence(
  userId: string,
  characters?: EvidenceCharacter[],
): Promise<Map<string, RosterCharacterEvidence>> {
  let roster = characters;
  if (!roster) {
    const { data, error } = await supabaseAdmin
      .from('characters')
      .select(EVIDENCE_CHARACTER_COLUMNS)
      .eq('user_id', userId);
    if (error) {
      logger.error({ err: error, userId }, 'character evidence roster query failed');
      return new Map();
    }
    roster = (data ?? []) as EvidenceCharacter[];
  }
  if (roster.length === 0) return new Map();
  const characterIds = roster.map((character) => character.id);

  try {
    const [
      journalResult,
      resolvedResult,
      factResult,
      memoryLinkResult,
      relationshipResult,
      perceptionResult,
    ] = await Promise.all([
      supabaseAdmin
        .from('journal_entries')
        .select('id, summary, content, metadata, created_at, date')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from('resolved_events')
        .select('id, title, summary, people, metadata, start_time, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(1000),
      supabaseAdmin
        .from('entity_facts')
        .select('entity_id, fact, category, status')
        .eq('entity_type', 'character')
        .in('entity_id', characterIds),
      supabaseAdmin
        .from('character_memories')
        .select('character_id, journal_entry_id')
        .in('character_id', characterIds),
      supabaseAdmin
        .from('character_relationships')
        .select('source_character_id, target_character_id, status, relationship_type')
        .or(
          `source_character_id.in.(${characterIds.join(',')}),target_character_id.in.(${characterIds.join(',')})`,
        ),
      supabaseAdmin
        .from('perception_entries')
        .select('subject_person_id, source_character_id')
        .eq('user_id', userId)
        .or(
          `subject_person_id.in.(${characterIds.join(',')}),source_character_id.in.(${characterIds.join(',')})`,
        ),
    ]);

    // A failed evidence query returns data:null, not a throw — deriving
    // from the empty set silently zeroed surfaces before. Surface every one.
    for (const [source, result] of [
      ['journal', journalResult],
      ['resolved_events', resolvedResult],
      ['entity_facts', factResult],
      ['character_memories', memoryLinkResult],
      ['character_relationships', relationshipResult],
      ['perception_entries', perceptionResult],
    ] as const) {
      if (result.error) {
        logger.error(
          { err: result.error, userId, source },
          'character evidence query failed — evidence degraded',
        );
      }
    }

    // Reuse the roster already read above instead of re-querying characters
    // inside the canonical counter. (Its resolved_events read stays
    // unlimited; the evidence read above is capped at 1000.)
    const canonicalEventCounts = await import('./canonicalCharacterEventCount')
      .then(({ countCanonicalEventsForCharacters }) =>
        countCanonicalEventsForCharacters(userId, characterIds, {
          characters: roster,
        }),
      )
      .catch((err) => {
        logger.error({ err, userId }, 'canonical event counts failed — evidence degraded');
        return new Map<string, number>();
      });

    return deriveRosterCharacterEvidence({
      characters: roster,
      journalEntries: journalResult.data ?? [],
      resolvedEvents: resolvedResult.data ?? [],
      facts: factResult.data ?? [],
      memoryLinks: memoryLinkResult.data ?? [],
      relationshipPairs: relationshipResult.data ?? [],
      perceptionCharacterIds: (perceptionResult.data ?? []).flatMap((perception) => [
        ...new Set([perception.subject_person_id, perception.source_character_id]),
      ]),
      canonicalEventCounts,
    });
  } catch (err) {
    logger.error(
      { err, userId },
      'roster character evidence derivation failed — falling back to row evidence',
    );
    const fallback = new Map<string, RosterCharacterEvidence>();
    for (const character of roster) {
      const row = identityEvidenceFallbackFromCharacter({ character });
      const dismissed = new Set(
        (Array.isArray(character.metadata?.dismissed_associated_character_ids)
          ? (character.metadata.dismissed_associated_character_ids as unknown[])
          : []
        ).filter((id): id is string => typeof id === 'string'),
      );
      const connectionIds = [
        ...new Set(
          [
            ...(character.associated_with_character_ids ?? []),
            ...(character.mentioned_by_character_ids ?? []),
          ].filter((id) => id && id !== character.id && !dismissed.has(id)),
        ),
      ];
      fallback.set(character.id, {
        memoryCount: row.memoryCount,
        mentionCount: row.memoryCount,
        directMemoryCount: row.memoryCount,
        knowledgeCount: 0,
        perceptionCount: 0,
        connectionIds,
        connectionCount: connectionIds.length,
        momentCount: 0,
        moments: [],
        relationshipDepth: row.relationshipDepth,
        evidenceBreakdown: {
          moments: 0,
          facts: 0,
          perceptions: 0,
          directMemories: row.memoryCount,
          stampedFloor: row.memoryCount,
          canonicalEventFloor: 0,
          rawMemoryFloor: 0,
          derivedEvidence: 0,
          total: row.memoryCount,
        },
        memoryCountBasis: 'stamped_floor',
      });
    }
    return fallback;
  }
}
