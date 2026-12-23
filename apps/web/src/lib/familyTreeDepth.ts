import type { FamilyMember, FamilyRelationType, FamilyTree } from '../types/socialRoles';

export type FamilyTreeDepth = 'close' | 'full';

/** Nuclear household of origin / household of one's own — not cousins, grandparents, or in-laws. */
const CLOSE_RELATIONS = new Set<FamilyRelationType>([
  'parent',
  'step_parent',
  'adopted_parent',
  'sibling',
  'twin',
  'half_sibling',
  'step_sibling',
  'child',
  'step_child',
  'adopted_child',
  'spouse',
]);

export function isCloseFamilyMember(member: FamilyMember): boolean {
  if (member.is_self) return true;
  return CLOSE_RELATIONS.has(member.relation);
}

export function filterFamilyTreeByDepth(tree: FamilyTree, depth: FamilyTreeDepth): FamilyTree {
  if (depth === 'full') return tree;
  const members = tree.members.filter(isCloseFamilyMember);
  // Close is a lens, not a hiding place: when the only relatives on record
  // are extended kin (a grandmother who moved in, an aunt), the close view
  // must not present an empty tree / "Close 0" while Full has people.
  // Fall back to the full tree until a nuclear relative exists.
  if (countRelatives(members) === 0 && countRelatives(tree.members) > 0) return tree;
  const ids = new Set(members.map((member) => member.id));
  return {
    ...tree,
    members: members.map((member) => {
      if (member.parent_id && !ids.has(member.parent_id)) {
        return { ...member, parent_id: undefined };
      }
      if (member.paired_with_id && !ids.has(member.paired_with_id)) {
        return { ...member, paired_with_id: undefined };
      }
      return member;
    }),
  };
}

/** Relatives are everyone except the seeded self node and placeholders. */
export function countRelatives(members: FamilyMember[]): number {
  return members.filter((member) => !member.is_self && !member.is_placeholder).length;
}

export function familyTreeDepthCounts(tree: FamilyTree): { close: number; full: number } {
  return {
    // Count the close view as rendered (including the extended-kin
    // fallback above), never a number the toggle cannot show.
    close: countRelatives(filterFamilyTreeByDepth(tree, 'close').members),
    full: countRelatives(tree.members),
  };
}
