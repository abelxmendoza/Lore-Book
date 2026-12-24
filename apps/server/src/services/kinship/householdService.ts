/**
 * Household read model — residents, visitors, head of household.
 *
 * Roster rows can outlive a family-tree exclude (the user kept the Character
 * card but said "not family"). The directory only shows people who are still
 * listed on the family tree.
 */
import { supabaseAdmin } from '../supabaseClient';
import { organizationService } from '../organizationService';
import { familyTreeService, isFamilyExcluded, isSyntheticNodeId } from '../familyTreeService';
import { parseKinshipFromName } from './kinshipGlossary';

export type HouseholdRole = 'resident' | 'former_resident' | 'visitor' | 'head_of_household';

export type HouseholdMember = {
  characterId: string;
  name: string;
  householdRole: HouseholdRole;
  kinshipLabel?: string;
  confidence: number;
};

export type HouseholdDTO = {
  id: string;
  name: string;
  locationName?: string;
  headOfHousehold?: string;
  headCharacterId?: string;
  members: HouseholdMember[];
  residents: HouseholdMember[];
  visitors: HouseholdMember[];
  residentCount: number;
  confidence: number;
  sourceMessageId?: string;
};

export function isHouseholdOrg(
  name: string,
  metadata: Record<string, unknown>,
  groupType?: string | null,
  type?: string | null,
): boolean {
  if (metadata.household_deleted) return false;
  if (groupType === 'household' || type === 'household') return true;
  return (
    metadata.inference_source === 'household_residence' ||
    /household|house|home|apartment|condo|casa/i.test(name)
  );
}

/** Active roster rows must still be listed family — not tree-excluded, not Character-only. */
export function isListedFamilyMember(
  characterId: string,
  familyMemberIds: Set<string> | null,
  metadata?: Record<string, unknown> | null,
): boolean {
  if (!characterId || isSyntheticNodeId(characterId) || characterId.startsWith('head-')) return false;
  if (isFamilyExcluded(metadata)) return false;
  if (familyMemberIds) return familyMemberIds.has(characterId);
  // No tree snapshot supplied — still hide explicit tree-excludes.
  return true;
}

const KINSHIP_EVIDENCE_VALUES = new Set([
  'mother', 'father', 'parent', 'sibling', 'brother', 'sister', 'daughter',
  'son', 'child', 'cousin', 'aunt', 'uncle', 'grandmother', 'grandfather',
  'grandparent', 'grandchild', 'spouse', 'wife', 'husband', 'stepmother',
  'stepfather', 'mom', 'dad', 'grandma', 'grandpa', 'abuela', 'abuelo',
]);

/**
 * Kinship on record for a household member — metadata stamps, role, or
 * archetype. The old classifier only read kinship out of the NAME
 * ("Mom"), so a mother card named "Rosa" defaulted to visitor in her own
 * shared household.
 */
export function hasKinshipEvidence(input: {
  name?: string | null;
  role?: string | null;
  archetype?: string | null;
  metadata?: Record<string, unknown> | null;
}): boolean {
  const meta = input.metadata ?? {};
  if (meta.is_public_figure === true) return false;
  if (typeof meta.kinship_label === 'string' && meta.kinship_label.trim()) return true;
  const candidates = [
    meta.relationship_to_user,
    meta.kinship_role,
    meta.relationship_label,
    input.role,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    for (const token of candidate.toLowerCase().split(/[^a-z\u00e0-\u00ff]+/)) {
      if (KINSHIP_EVIDENCE_VALUES.has(token)) return true;
    }
  }
  if (String(input.archetype ?? '').toLowerCase().split(',').map((part) => part.trim()).includes('family')) {
    return true;
  }
  return Boolean(input.name && parseKinshipFromName(input.name));
}

const MOVED_IN_OR_LIVES_WITH =
  /\b(?:moved\s+in|lives?\s+with|living\s+with|live\s+together|shared\s+household|roommates?)\b/i;
const VISITING = /\b(?:visiting|visitor|guest|staying\s+over|crashing|came\s+over)\b/i;

/**
 * Round 10 household role — one classifier for inference writes and the
 * directory read repair. A moved-in mother is a resident of the Shared
 * Household, never a visitor; the narrator who moved in with her is a
 * resident too. Explicit visiting language still wins over kinship, and
 * a former resident stays former.
 */
export function classifyHouseholdMemberRole(input: {
  name?: string | null;
  role?: string | null;
  archetype?: string | null;
  metadata?: Record<string, unknown> | null;
  isSelf?: boolean;
  headName?: string | null;
  /** Source utterance, when classifying at inference time. */
  text?: string | null;
  /** Stored organization-member role, when repairing on read. */
  storedRole?: string | null;
  status?: string | null;
  householdName?: string | null;
  householdInferenceSource?: string | null;
}): HouseholdRole {
  const stored = String(input.storedRole ?? '').toLowerCase().replace(/_/g, ' ');
  if (input.status === 'former' || /former/.test(stored)) return 'former_resident';
  const firstName = String(input.name ?? '').toLowerCase().split(/\s+/)[0];
  if (
    /head of household|^head$|elder/.test(stored) ||
    (input.headName && firstName && input.headName.toLowerCase().split(/\s+/)[0] === firstName)
  ) {
    return 'head_of_household';
  }
  const text = input.text ?? '';
  const movedIn = MOVED_IN_OR_LIVES_WITH.test(text);
  if (VISITING.test(text) && !movedIn) return 'visitor';
  if (movedIn) return 'resident';
  const meta = input.metadata ?? {};
  const isSelf = input.isSelf === true || meta.is_self === true || meta.is_user === true;
  const sharedHousehold =
    /shared household/i.test(input.householdName ?? '') ||
    input.householdInferenceSource === 'household_residence';
  if (/visit|guest/.test(stored)) {
    // Repair-on-read: inference stamped visitor from a bare name; kinship
    // evidence (or being the narrator) in a shared household is residence.
    if (sharedHousehold && (isSelf || hasKinshipEvidence(input))) return 'resident';
    return 'visitor';
  }
  if (hasKinshipEvidence(input)) return 'resident';
  if (isSelf) return sharedHousehold ? 'resident' : 'visitor';
  return stored ? 'resident' : 'visitor';
}

export class HouseholdService {
  async listHouseholds(
    userId: string,
    opts?: { familyMemberIds?: Iterable<string> },
  ): Promise<HouseholdDTO[]> {
    const { data: orgs } = await supabaseAdmin
      .from('organizations')
      .select('id, name, metadata, description, group_type, type')
      .eq('user_id', userId)
      .or('group_type.eq.household,type.eq.family,type.eq.household');

    const householdOrgs = (orgs ?? []).filter((org) =>
      isHouseholdOrg(
        org.name as string,
        (org.metadata ?? {}) as Record<string, unknown>,
        org.group_type as string | null,
        org.type as string | null,
      ),
    );
    if (householdOrgs.length === 0) return [];

    const familyMemberIds = opts?.familyMemberIds
      ? new Set([...opts.familyMemberIds].filter(Boolean))
      : await this.loadFamilyMemberIds(userId);

    const membersByOrg = await organizationService.getMembersForOrganizations(
      householdOrgs.map((org) => org.id as string),
    );

    const rosterIds = new Set<string>();
    for (const members of membersByOrg.values()) {
      for (const m of members) {
        if (m.character_id) rosterIds.add(m.character_id);
      }
    }

    const metadataById = new Map<string, Record<string, unknown> | null>();
    const characterById = new Map<
      string,
      { name?: string | null; role?: string | null; archetype?: string | null }
    >();
    const droppedIds = new Set<string>();
    if (rosterIds.size > 0) {
      const { data: characters } = await supabaseAdmin
        .from('characters')
        .select('id, name, role, archetype, metadata, status')
        .eq('user_id', userId)
        .in('id', [...rosterIds]);
      for (const row of characters ?? []) {
        const status = String((row as { status?: string | null }).status ?? '').toLowerCase();
        if (status === 'archived' || status === 'pending_deletion' || status === 'reclassified') {
          droppedIds.add(row.id as string);
          continue;
        }
        metadataById.set(row.id as string, (row.metadata ?? null) as Record<string, unknown> | null);
        characterById.set(row.id as string, {
          name: (row as { name?: string | null }).name ?? null,
          role: (row as { role?: string | null }).role ?? null,
          archetype: (row as { archetype?: string | null }).archetype ?? null,
        });
      }
    }

    const households: HouseholdDTO[] = [];

    for (const org of householdOrgs) {
      const meta = (org.metadata ?? {}) as Record<string, unknown>;
      const members = membersByOrg.get(org.id as string) ?? [];

      const headName = (meta.head_of_household as string | undefined)?.trim();
      let headCharacterId: string | undefined;

      const memberDtos: HouseholdMember[] = [];
      for (const m of members) {
        if (!m.character_id) continue;
        if (droppedIds.has(m.character_id)) continue;
        if (!isListedFamilyMember(m.character_id, familyMemberIds, metadataById.get(m.character_id))) {
          continue;
        }

        const characterRow = characterById.get(m.character_id);
        let householdRole: HouseholdRole = classifyHouseholdMemberRole({
          name: m.character_name,
          role: characterRow?.role ?? null,
          archetype: characterRow?.archetype ?? null,
          metadata: metadataById.get(m.character_id) ?? null,
          headName,
          storedRole: m.role ?? 'member',
          status: m.status ?? null,
          householdName: org.name as string,
          householdInferenceSource:
            typeof meta.inference_source === 'string' ? meta.inference_source : null,
        });

        const parsed = parseKinshipFromName(m.character_name);
        const isHead =
          headName &&
          m.character_name.toLowerCase().includes(headName.toLowerCase().split(/\s+/)[0]);

        if (isHead || householdRole === 'head_of_household') {
          householdRole = 'head_of_household';
          headCharacterId = m.character_id;
        }

        memberDtos.push({
          characterId: m.character_id,
          name: m.character_name,
          householdRole,
          kinshipLabel: parsed?.canonicalLabel,
          confidence: Number(meta.confidence ?? 0.85),
        });
      }

      const residents = memberDtos.filter((m) => m.householdRole === 'resident' || m.householdRole === 'head_of_household');
      const visitors = memberDtos.filter((m) => m.householdRole === 'visitor');
      const listedHead = headCharacterId
        ? memberDtos.find((m) => m.characterId === headCharacterId)?.name
        : undefined;

      households.push({
        id: org.id as string,
        name: org.name as string,
        locationName: (meta.residence_name as string | undefined) ?? org.name,
        headOfHousehold: listedHead,
        headCharacterId,
        members: memberDtos,
        residents,
        visitors,
        residentCount: residents.length,
        confidence: Number(meta.confidence ?? 0.85),
        sourceMessageId: meta.source_message_id as string | undefined,
      });
    }

    return households.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));
  }

  private async loadFamilyMemberIds(userId: string): Promise<Set<string> | null> {
    try {
      const tree = await familyTreeService.getUserFamilyTree(userId);
      if (!tree) return null;
      return new Set((tree.members ?? []).map((m) => m.id).filter(Boolean));
    } catch {
      return null;
    }
  }
}

export const householdService = new HouseholdService();
