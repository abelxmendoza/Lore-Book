/**
 * BFF aggregate loaders for Book surfaces — one round-trip per page load.
 * Delegates to existing services; does not duplicate business logic.
 */
import { logger } from '../../logger';
import { normalizeNameKey } from '../../utils/nameNormalization';
import { evaluateWrongDomain } from '../characters/audit/wrongDomainCharacterGuard';
import { loadRosterCharacterEvidence } from '../characters/characterEvidenceLoader';
import { effectiveCharacterStatus } from '../characters/characterLifecycle';
import { evidenceMomentTrace } from '../characters/characterEvidenceDerivation';
import { familyTreeService } from '../familyTreeService';
import { familyGraphService } from '../kinship/familyGraphService';
import { familySurnameSuggestionService } from '../kinship/familySurnameSuggestionService';
import { householdService } from '../kinship/householdService';
import { locationService } from '../locationService';
import { organizationService } from '../organizationService';
import { projectSuggestionService } from '../projects/projectSuggestionService';
import { projectService } from '../projectService';
import { skillService } from '../skills/skillService';
import { skillSuggestionService } from '../skills/skillSuggestionService';
import { supabaseAdmin } from '../supabaseClient';

export type BookCounts = {
  characters: number;
  locations: number;
  events: number;
  organizations: number;
  skills: number;
  projects: number;
};

async function loadCounts(userId: string): Promise<BookCounts> {
  const [chars, locs, evts, orgs, skills, projects] = await Promise.all([
    supabaseAdmin.from('characters').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    // The Places Book reads canonical rows through locationService/locations.
    // Count that same authority instead of the legacy omega projection.
    supabaseAdmin.from('locations').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('event_candidates').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('organizations').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('skills').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('projects').select('id', { count: 'exact', head: true }).eq('user_id', userId),
  ]);
  return {
    characters: chars.count ?? 0,
    locations: locs.count ?? 0,
    events: evts.count ?? 0,
    organizations: orgs.count ?? 0,
    skills: skills.count ?? 0,
    projects: projects.count ?? 0,
  };
}

function characterProvenanceText(row: { metadata?: unknown }): string {
  const metadata = (row.metadata ?? {}) as Record<string, unknown>;
  return [
    metadata.storyContext,
    metadata.provenance,
    metadata.sourceText,
    metadata.source_excerpt,
    metadata.evidence,
  ]
    .flatMap((value) => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
}

export function isVisibleCharacter(row: {
  name?: string | null;
  metadata?: unknown;
  status?: string | null;
}): boolean {
  const name = String(row.name ?? '').trim();
  if (!name) return false;
  // Keep legacy rows whose lifecycle status predates the `active` default.
  // PostgREST `.neq('status', ...)` translates to SQL `<>`, which also drops
  // NULL values. Filtering after the tenant-scoped read preserves those cards
  // while still keeping archived/reclassified records out of the book.
  // Effective status, not just the column: sweep approvals recorded
  // before the canonical writer only stamped metadata (archived /
  // entity_type='organization') with status still 'active', and those
  // cards kept showing in People after approval.
  const effective = effectiveCharacterStatus(row.status, row.metadata);
  if (effective === 'archived' || effective === 'reclassified') return false;
  return !evaluateWrongDomain(name, characterProvenanceText(row)).wrongDomain;
}

export function dedupeCharacters<T extends { name?: string | null; importance_score?: number | null; updated_at?: string | null }>(
  rows: T[],
): T[] {
  const byName = new Map<string, T>();
  for (const row of rows) {
    const key = normalizeNameKey(String(row.name ?? ''));
    if (!key) continue;
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, row);
      continue;
    }
    const rowScore = row.importance_score ?? 0;
    const existingScore = existing.importance_score ?? 0;
    const rowUpdated = row.updated_at ? new Date(row.updated_at).getTime() : 0;
    const existingUpdated = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
    if (rowScore > existingScore || (rowScore === existingScore && rowUpdated > existingUpdated)) {
      byName.set(key, row);
    }
  }
  return [...byName.values()];
}

export async function loadCharactersBook(userId: string, opts?: { includeDuplicates?: boolean }) {
  const [{ data: characters, error }, counts] = await Promise.all([
    supabaseAdmin
      .from('characters')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false }),
    loadCounts(userId),
  ]);

  if (error) throw error;

  const visibleCharacters = dedupeCharacters((characters ?? []).filter(isVisibleCharacter));
  const visibleCounts = { ...counts, characters: visibleCharacters.length };

  const preferredOrgIdByCharacter: Record<string, string | undefined> = {};
  for (const row of visibleCharacters) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const preferred =
      (typeof meta.primary_organization_id === 'string' && meta.primary_organization_id) ||
      (typeof meta.primary_group_id === 'string' && meta.primary_group_id) ||
      undefined;
    if (preferred) preferredOrgIdByCharacter[row.id as string] = preferred;
  }

  const primaryByCharacter = await organizationService.getPrimaryAffiliationsByCharacterIds(
    userId,
    visibleCharacters.map((c) => c.id as string),
    { preferredOrgIdByCharacter },
  );

  // Round 10: the card is not a raw-row surface. Depth/count come from the
  // same roster evidence derivation as the list and Info identity, or a
  // mother reads "Mentioned Only / 4 mentions" here and "close / 5" on open.
  // Derive over the full roster (name/kinship resolution), apply to visible.
  let evidenceByCharacter = new Map<
    string,
    Awaited<ReturnType<typeof loadRosterCharacterEvidence>> extends Map<string, infer V>
      ? V
      : never
  >();
  try {
    evidenceByCharacter = await loadRosterCharacterEvidence(
      userId,
      (characters ?? []) as Parameters<typeof loadRosterCharacterEvidence>[1],
    );
  } catch (err) {
    logger.error({ err, userId }, 'characters book evidence derivation failed — raw rows served');
  }

  const charactersWithPrimary = visibleCharacters.map((row) => {
    const primary = primaryByCharacter[row.id as string];
    const evidence = evidenceByCharacter.get(row.id as string);
    const withEvidence = evidence
      ? {
          ...row,
          // Round 11: the stamped metadata count is a stale cache (Rosa:
          // 4) — surfaces reading metadata.mention_count must get the
          // same derived count (5) as mention_count, not the stamp.
          metadata: {
            ...((row.metadata ?? {}) as Record<string, unknown>),
            mention_count: evidence.mentionCount,
          },
          relationship_depth: evidence.relationshipDepth ?? row.relationship_depth ?? null,
          memory_count: evidence.memoryCount,
          mention_count: evidence.mentionCount,
          direct_memory_count: evidence.directMemoryCount,
          knowledge_count: evidence.knowledgeCount,
          // Distinct traceable moments vs the evidence total — label
          // basis instead of conflating (self: 6 evidence, 4 moments).
          moment_count: evidence.momentCount,
          evidence_breakdown: evidence.evidenceBreakdown,
          memory_count_basis: evidence.memoryCountBasis,
          // Exact derived connection set; a stored relationship_count
          // floor made the card disagree with Info (round 11: 1 vs 2).
          relationship_count: evidence.connectionIds.length,
          connection_count: evidence.connectionIds.length,
          connection_ids: evidence.connectionIds,
          shared_memories: evidence.moments.slice(0, 20).map((moment) => ({
            id: moment.key,
            entry_id: moment.entryId ?? moment.key,
            date: moment.date ? moment.date.slice(0, 10) : '',
            summary: moment.summary || moment.title || undefined,
            occurredAt: moment.date ?? undefined,
            mentionedAt: moment.date ?? undefined,
            recordedAt: moment.date ?? undefined,
            canonicalEventId: moment.key.startsWith('event:')
              ? moment.key.slice('event:'.length)
              : undefined,
            ...evidenceMomentTrace(moment),
          })),
        }
      : row;
    if (!primary) return withEvidence;
    return {
      ...withEvidence,
      primary_organization: primary,
    };
  });

  let duplicate_groups: unknown[] = [];
  if (opts?.includeDuplicates !== false) {
    const rows = charactersWithPrimary.filter((row) => {
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      return meta.is_self !== true && meta.is_user !== true;
    });
    const byKey = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = normalizeNameKey(row.name);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key)!.push(row);
    }
    duplicate_groups = [...byKey.entries()]
      .filter(([, chars]) => chars.length > 1)
      .map(([canonical_name, chars]) => ({
        match_type: 'exact',
        canonical_name,
        characters: chars,
      }));
  }

  return { characters: charactersWithPrimary, duplicate_groups, counts: visibleCounts };
}

export async function loadLocationsBook(userId: string) {
  const [locations, counts] = await Promise.all([
    locationService.listLocations(userId),
    loadCounts(userId),
  ]);

  // Suggestions load lazily via GET /api/locations/suggestions (DetectedLocationSuggestions).
  // Avoids 30+ OpenAI calls on every Places book page load.
  return { locations, suggestions: [], counts };
}

export async function loadProjectsBook(userId: string) {
  const [projects, duplicate_groups, counts, suggestions] = await Promise.all([
    projectService.listProjects(userId),
    projectService.listDuplicates(userId),
    loadCounts(userId),
    projectSuggestionService.getPendingSuggestions(userId).catch(() => []),
  ]);

  return { projects, duplicate_groups, suggestions, counts };
}

export async function loadSkillsBook(userId: string) {
  const [skills, counts, suggestions] = await Promise.all([
    skillService.getSkills(userId, { active_only: false, displayable_only: true }),
    loadCounts(userId),
    skillSuggestionService.getPendingSuggestions(userId).catch(() => []),
  ]);

  return { skills, suggestions, counts };
}

export async function loadFamilyBook(userId: string) {
  const [graph, analytics, tree, counts, possibleFamilyMatches] = await Promise.all([
    familyGraphService.getGraph(userId),
    familyGraphService.getAnalytics(userId),
    familyTreeService.getUserFamilyTree(userId),
    loadCounts(userId),
    familySurnameSuggestionService.listPendingSuggestions(userId),
  ]);
  const familyMemberIds = tree ? (tree.members ?? []).map((m) => m.id) : undefined;
  const households = await householdService.listHouseholds(userId, { familyMemberIds });

  const { data: familyGroups } = await supabaseAdmin
    .from('organizations')
    .select('id, name, metadata')
    .eq('user_id', userId)
    .eq('type', 'family');

  const groups = (familyGroups ?? []).filter(
    (o) => (o.metadata as Record<string, unknown>)?.inference_source === 'kinship_graph'
  );

  return {
    graph: { nodeCount: graph.nodes.length, edgeCount: graph.edges.length, selfId: graph.selfId },
    tree,
    households,
    familyGroups: groups,
    analytics: analytics.slice(0, 12),
    counts,
    possibleFamilyMatches,
  };
}

export async function loadDiscoverySummary(userId: string) {
  const counts = await loadCounts(userId);
  const [{ contradictionEngine }, { revealedPreferenceService }] = await Promise.all([
    import('../contradiction/contradictionEngine'),
    import('../revealedPreference/revealedPreferenceService'),
  ]);

  const [contradictions, revealed] = await Promise.all([
    contradictionEngine.getReport(userId).catch(() => ({ contradictions: [] })),
    revealedPreferenceService.getRevealedSelf(userId).catch(() => ({ signals: [] })),
  ]);

  return {
    counts,
    contradictionCount: contradictions.contradictions?.length ?? 0,
    revealedSignalCount: revealed.categories?.length ?? 0,
  };
}
