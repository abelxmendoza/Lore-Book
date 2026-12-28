/**
 * Loads entity References from the database: resolves the entity across
 * characters / locations / organizations / omega_entities, hydrates its
 * linked journal stories (identity shared memories for characters) plus
 * exact name/alias mentions, and shapes them with buildEntityReferences.
 *
 * Owner view includes archived entities (so they can be restored in-app);
 * the MCP surface checks referencesVisibleToConnectedAi before returning.
 */
import { logger } from '../../logger';
import { supabaseAdmin } from '../supabaseClient';
import {
  buildEntityReferences,
  type EntityReferencesResult,
  type ReferenceEntity,
  type ReferenceJournalRow,
  type ReferenceSharedRef,
} from './entityReferences';

const JOURNAL_REFERENCE_COLS =
  'id, content, summary, date, source, metadata, created_at, tags';

function handlesFromMetadata(metadata: Record<string, unknown> | null | undefined) {
  const social = metadata?.social_media;
  if (!social || typeof social !== 'object') return undefined;
  const handles: Record<string, string> = {};
  for (const [key, value] of Object.entries(social as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) handles[key] = value.trim();
  }
  return Object.keys(handles).length ? handles : undefined;
}

function identityWarningsFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): string[] | undefined {
  const warnings: string[] = [];
  if (metadata?.needs_identity_review === true) {
    warnings.push('Identity needs your confirmation — LoreBook will not merge this card automatically.');
  }
  const raw = metadata?.identity_warnings;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) warnings.push(item.trim());
    }
  }
  return warnings.length ? warnings : undefined;
}

async function resolveEntity(
  userId: string,
  entityId: string,
): Promise<ReferenceEntity | null> {
  const { data: character } = await supabaseAdmin
    .from('characters')
    .select('id, name, alias, metadata, status')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();
  if (character) {
    const metadata = (character.metadata ?? {}) as Record<string, unknown>;
    return {
      id: character.id,
      name: character.name,
      type: typeof metadata.entity_type === 'string' ? metadata.entity_type : 'person',
      aliases: Array.isArray(character.alias) ? character.alias : [],
      handles: handlesFromMetadata(metadata),
      archived: String(character.status ?? '').toLowerCase() === 'archived',
      identityWarnings: identityWarningsFromMetadata(metadata),
    };
  }

  const { data: location } = await supabaseAdmin
    .from('locations')
    .select('id, name, metadata')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();
  if (location) {
    const metadata = (location.metadata ?? {}) as Record<string, unknown>;
    return {
      id: location.id,
      name: location.name,
      type: 'place',
      aliases: Array.isArray(metadata.aliases) ? (metadata.aliases as string[]) : [],
      handles: handlesFromMetadata(metadata),
      archived: metadata.archived === true || metadata.lifecycle_status === 'archived',
      identityWarnings: identityWarningsFromMetadata(metadata),
    };
  }

  const { data: org } = await supabaseAdmin
    .from('organizations')
    .select('id, name, metadata')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();
  if (org) {
    const metadata = (org.metadata ?? {}) as Record<string, unknown>;
    return {
      id: org.id,
      name: org.name,
      type: 'organization',
      aliases: Array.isArray(metadata.aliases) ? (metadata.aliases as string[]) : [],
      handles: handlesFromMetadata(metadata),
      archived: metadata.archived === true || metadata.lifecycle_status === 'archived',
      identityWarnings: identityWarningsFromMetadata(metadata),
    };
  }

  const { data: omega } = await supabaseAdmin
    .from('omega_entities')
    .select('id, primary_name, entity_type, metadata')
    .eq('user_id', userId)
    .eq('id', entityId)
    .maybeSingle();
  if (omega) {
    const metadata = (omega.metadata ?? {}) as Record<string, unknown>;
    return {
      id: omega.id,
      name: omega.primary_name ?? entityId,
      type: omega.entity_type ?? 'entity',
      aliases: Array.isArray(metadata.aliases) ? (metadata.aliases as string[]) : [],
      handles: handlesFromMetadata(metadata),
      archived: metadata.archived === true || metadata.lifecycle_status === 'archived',
      identityWarnings: identityWarningsFromMetadata(metadata),
    };
  }

  return null;
}

export async function loadEntityReferences(
  userId: string,
  entityId: string,
  options: { limit?: number } = {},
): Promise<EntityReferencesResult | null> {
  const entity = await resolveEntity(userId, entityId);
  if (!entity) return null;

  const journalRows = new Map<string, ReferenceJournalRow>();
  let sharedRefs: ReferenceSharedRef[] = [];
  let relationships: Array<{ id: string; name: string; type?: string; relation: string }> = [];

  // Characters: identity-derived shared memories are the linked stories.
  try {
    const { loadCharacterIdentity } = await import(
      '../characters/characterIdentityLoader'
    );
    const identity = await loadCharacterIdentity(userId, entityId, {
      refreshBlurb: false,
      recomputeIdentityStrength: false,
    });
    if (identity) {
      sharedRefs = identity.shared_memories ?? [];
      relationships = (identity.relationships ?? [])
        .filter((rel) => rel.character_id && rel.relationship_type)
        .map((rel) => ({
          id: rel.character_id,
          name: rel.character_name,
          type: 'person',
          relation: rel.relationship_type,
        }));
      const entryIds = sharedRefs
        .map((ref) => ref.entry_id)
        .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
      if (entryIds.length > 0) {
        const { data } = await supabaseAdmin
          .from('journal_entries')
          .select(JOURNAL_REFERENCE_COLS)
          .eq('user_id', userId)
          .in('id', entryIds.slice(0, 200));
        for (const row of (data ?? []) as ReferenceJournalRow[]) {
          journalRows.set(row.id, row);
        }
      }
    }
  } catch (err) {
    logger.warn({ err, entityId }, 'entity references identity load failed');
  }

  // Exact name/alias mentions in journal stories (all entity types).
  const mentionNames = [entity.name, ...(entity.aliases ?? [])]
    .map((n) => n?.trim())
    .filter((n): n is string => Boolean(n) && n.length >= 3)
    .slice(0, 6);
  for (const name of mentionNames) {
    const { data, error } = await supabaseAdmin
      .from('journal_entries')
      .select(JOURNAL_REFERENCE_COLS)
      .eq('user_id', userId)
      .ilike('content', `%${name.replace(/[%_]/g, '')}%`)
      .order('date', { ascending: true })
      .limit(100);
    if (error) {
      logger.warn({ error, entityId }, 'entity references mention query failed');
      continue;
    }
    for (const row of (data ?? []) as ReferenceJournalRow[]) {
      if (!journalRows.has(row.id)) journalRows.set(row.id, row);
    }
  }

  // Roster for co-mention detection (exact names only, no guessed relations).
  const { data: rosterRows } = await supabaseAdmin
    .from('characters')
    .select('id, name, alias')
    .eq('user_id', userId)
    .limit(500);
  const roster = (rosterRows ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    aliases: Array.isArray(row.alias) ? (row.alias as string[]) : [],
    type: 'person',
  }));

  return buildEntityReferences({
    entity,
    journalRows: [...journalRows.values()],
    sharedRefs,
    relationships,
    roster,
    limit: options.limit,
  });
}
