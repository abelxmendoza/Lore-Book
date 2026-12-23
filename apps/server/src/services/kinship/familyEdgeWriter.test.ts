import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  inverseFamilyEdgeType,
  kinshipStringToEdgeType,
  kinshipStringToTreeRelation,
  normalizeFamilyEdgeType,
  normalizeTreeRelation,
} from './familyEdgeWriter';
import {
  extractRelationalKinshipClaims,
  parseFocusedKinshipAssertion,
} from './kinshipGlossary';

const fromMock = vi.fn();

vi.mock('../supabaseClient', () => ({
  supabaseAdmin: { from: (...args: unknown[]) => fromMock(...args) },
}));
vi.mock('../../logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

type Row = Record<string, unknown>;

/** Chainable stub matching the subset of the Supabase query builder this
 *  service uses (select/eq/or/in/update/upsert, all resolving via `then`). */
function chain(data: Row[] | Row | null, error: unknown = null, spies: Record<string, (...a: unknown[]) => unknown> = {}) {
  const builder: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'or', 'in', 'update', 'upsert']) {
    builder[m] = (...args: unknown[]) => {
      spies[m]?.(...args);
      return builder;
    };
  }
  builder.then = (resolve: (v: { data: unknown; error: unknown }) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve({ data, error }).then(resolve, reject);
  return builder;
}

describe('familyEdgeWriter — type normalization', () => {
  it('maps surface kin labels to typed edges', () => {
    expect(normalizeFamilyEdgeType('mother')).toBe('parent_of');
    expect(normalizeFamilyEdgeType('tía')).toBe('aunt_of');
    expect(normalizeFamilyEdgeType('abuela')).toBe('grandparent_of');
    expect(normalizeFamilyEdgeType('stepdad')).toBe('step_parent_of');
    expect(normalizeFamilyEdgeType('grandson')).toBe('grandchild_of');
    expect(normalizeFamilyEdgeType('granddaughter')).toBe('grandchild_of');
    expect(normalizeFamilyEdgeType('robot')).toBe('pet_of');
    expect(normalizeFamilyEdgeType('android')).toBe('pet_of');
  });

  it('inverts directed family edges bidirectionally', () => {
    expect(inverseFamilyEdgeType('parent_of')).toBe('child_of');
    expect(inverseFamilyEdgeType('child_of')).toBe('parent_of');
    expect(inverseFamilyEdgeType('aunt_of')).toBe('niece_of');
    expect(inverseFamilyEdgeType('sibling_of')).toBe('sibling_of');
    expect(inverseFamilyEdgeType('spouse_of')).toBe('spouse_of');
  });

  it('maps kinship strings onto tree editor relations', () => {
    expect(kinshipStringToTreeRelation('mother')).toBe('parent');
    expect(kinshipStringToTreeRelation('tía')).toBe('aunt');
    expect(kinshipStringToTreeRelation('abuela')).toBe('grandparent');
    expect(kinshipStringToTreeRelation('grandson')).toBe('grandchild');
    expect(kinshipStringToTreeRelation('granddaughter')).toBe('grandchild');
    expect(normalizeTreeRelation('grandson')).toBe('grandson');
    expect(normalizeTreeRelation('cousin')).toBe('cousin');
    expect(normalizeTreeRelation('not_a_relation')).toBeNull();
  });
});

describe('retireFamilyEdgesOfTypesBetween', () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it('supersedes only the requested typed edges (and inverses), leaving other kinship intact', async () => {
    const inSpy = vi.fn();
    fromMock
      .mockImplementationOnce(() =>
        chain([
          { id: 'e-parent', relationship_type: 'parent_of' },
          { id: 'e-child', relationship_type: 'child_of' },
          { id: 'e-sibling', relationship_type: 'sibling_of' },
        ]),
      )
      .mockImplementationOnce(() => chain(null, null, { in: inSpy }));

    const { retireFamilyEdgesOfTypesBetween } = await import('./familyEdgeWriter');
    const n = await retireFamilyEdgesOfTypesBetween('user-1', 'you', 'riley', ['parent_of']);

    expect(n).toBe(2);
    expect(inSpy).toHaveBeenCalledWith('id', ['e-parent', 'e-child']);
  });
});

describe('upsertBidirectionalFamilyEdge — stale edge retirement', () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it('retires a stale conflicting specific-type edge when a correction is asserted', async () => {
    const inSpy = vi.fn();
    fromMock
      .mockImplementationOnce(() => chain(null, null)) // upsert grandparent_of (abuela -> jerry)
      .mockImplementationOnce(() => chain(null, null)) // upsert grandchild_of (jerry -> abuela)
      .mockImplementationOnce(() =>
        chain([
          { id: 'stale-aunt-edge', relationship_type: 'aunt_of' },
          { id: 'current-edge', relationship_type: 'grandparent_of' },
        ]),
      ) // select active family edges between the pair
      .mockImplementationOnce(() => chain(null, null, { in: inSpy })); // update .in(staleIds)

    const { upsertBidirectionalFamilyEdge } = await import('./familyEdgeWriter');
    const ok = await upsertBidirectionalFamilyEdge('user-1', 'abuela', 'jerry', 'grandparent_of');

    expect(ok).toBe(true);
    expect(inSpy).toHaveBeenCalledWith('id', ['stale-aunt-edge']);
  });

  it('does not touch anything when no conflicting edge exists', async () => {
    const updateSpy = vi.fn();
    fromMock
      .mockImplementationOnce(() => chain(null, null))
      .mockImplementationOnce(() => chain(null, null))
      .mockImplementationOnce(() => chain([{ id: 'current-edge', relationship_type: 'grandparent_of' }]))
      .mockImplementationOnce(() => chain(null, null, { update: updateSpy }));

    const { upsertBidirectionalFamilyEdge } = await import('./familyEdgeWriter');
    await upsertBidirectionalFamilyEdge('user-1', 'abuela', 'jerry', 'grandparent_of');

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('a generic "related_to" assertion never retires an existing specific edge', async () => {
    // "related_to" has no known inverse, so only its own direction is upserted —
    // and since it's generic, no select/update retirement pass follows.
    fromMock.mockImplementationOnce(() => chain(null, null));

    const { upsertBidirectionalFamilyEdge } = await import('./familyEdgeWriter');
    await upsertBidirectionalFamilyEdge('user-1', 'abel', 'lourdes', 'related_to');

    expect(fromMock).toHaveBeenCalledTimes(1);
  });
});

describe('kinshipGlossary — relational chat claims', () => {
  it('extracts "Name is my kin" claims', () => {
    const claims = extractRelationalKinshipClaims('Grace is my aunt and James is my cousin.');
    expect(claims.some((c) => c.sourcePhrase === 'Grace' && c.role === 'AUNT')).toBe(true);
    expect(claims.some((c) => c.sourcePhrase === 'James' && c.role === 'COUSIN')).toBe(true);
  });

  it('extracts "my kin Name" claims', () => {
    const claims = extractRelationalKinshipClaims('I saw my uncle Ben at dinner.');
    expect(claims.some((c) => c.sourcePhrase === 'Ben' && c.role === 'UNCLE')).toBe(true);
  });

  it('parses focused-character kinship corrections', () => {
    expect(parseFocusedKinshipAssertion("actually she's my aunt")).toMatchObject({
      kinship: 'aunt',
      role: 'AUNT',
    });
    expect(parseFocusedKinshipAssertion("she's my aunt, not my cousin")).toMatchObject({
      kinship: 'aunt',
      role: 'AUNT',
      replaces: 'cousin',
    });
    expect(parseFocusedKinshipAssertion('he is my stepdad')).toMatchObject({
      kinship: 'stepfather',
      role: 'STEPFATHER',
    });
    expect(parseFocusedKinshipAssertion('just hanging out')).toBeNull();
  });
});

describe('applyKinshipLabelToCharacter', () => {
  let updateSpy: (patch: Record<string, unknown>) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    updateSpy = vi.fn();
  });

  async function mockCharacterRow(row: {
    name?: string;
    metadata: Record<string, unknown> | null;
    archetype?: string | null;
    relationship_depth?: string | null;
  }) {
    const { supabaseAdmin } = await import('../supabaseClient');
    (supabaseAdmin as any).from = vi.fn(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: row, error: null }),
          }),
        }),
      }),
      update: (patch: Record<string, unknown>) => {
        updateSpy(patch);
        return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
      },
    }));
  }

  it('sets kinship_label and kinship_role from a chat-detected kinship term', async () => {
    await mockCharacterRow({ name: 'Ben', metadata: {}, archetype: null });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'uncle', {
      characterName: 'Uncle Ben',
      explicitClaim: true,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kinship_role: 'uncle',
          kinship_label: 'Uncle',
          relationship_type: 'family',
          kinship_source: 'chat_asserted',
          relationship_to_user: 'uncle',
          relationship_to_user_source: 'chat_asserted',
        }),
        archetype: 'family',
      }),
    );
  });

  it('upgrades a stale mentioned_only depth when kinship evidence lands', async () => {
    await mockCharacterRow({
      name: 'Elena',
      metadata: {},
      archetype: null,
      relationship_depth: 'mentioned_only',
    });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'mother', {
      characterName: 'Elena',
      explicitClaim: true,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        archetype: 'family',
        relationship_depth: 'close',
        metadata: expect.objectContaining({
          kinship_label: 'Mother',
          relationship_to_user: 'mother',
        }),
      }),
    );
  });

  it('auto-sets relationship_to_user for title-leading Cousin James', async () => {
    await mockCharacterRow({ name: 'Cousin James', metadata: {}, archetype: null });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'cousin', {
      characterName: 'Cousin James',
      context: 'catching up with cousin james',
      explicitClaim: false,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kinship_label: 'Cousin',
          relationship_to_user: 'cousin',
          relationship_to_user_source: 'chat_inferred',
        }),
      }),
    );
  });

  it('does not stamp family onto Goth Tio stage personas', async () => {
    await mockCharacterRow({ name: 'Goth Tio', metadata: {}, archetype: null });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'uncle', {
      characterName: 'Goth Tio',
      context: 'saw Goth Tio at the warehouse goth show',
      explicitClaim: false,
    });

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('does not overwrite a user-confirmed kinship label', async () => {
    await mockCharacterRow({
      name: 'Ben',
      metadata: { kinship_label: 'Stepdad', kinship_source: 'user_confirmed' },
      archetype: 'family',
    });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'father');

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('does not overwrite a user-confirmed relationship_to_user', async () => {
    await mockCharacterRow({
      name: 'Cousin James',
      metadata: {
        relationship_to_user: 'friend',
        relationship_to_user_source: 'user_confirmed',
      },
      archetype: null,
    });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'cousin', {
      characterName: 'Cousin James',
      explicitClaim: true,
    });

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('does not stamp family onto an unrequited crush without an explicit kinship claim', async () => {
    await mockCharacterRow({
      name: 'Renna',
      metadata: {},
      archetype: 'unrequited_crush',
    });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', 'char-1', 'cousin', {
      characterName: 'Renna',
      context: 'Renna came to the family barbecue',
      explicitClaim: false,
    });

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('is a no-op for a synthetic/placeholder character id', async () => {
    await mockCharacterRow({ metadata: {}, archetype: null });
    const { applyKinshipLabelToCharacter } = await import('./familyEdgeWriter');

    await applyKinshipLabelToCharacter('user-1', '__placeholder', 'aunt');

    expect(updateSpy).not.toHaveBeenCalled();
  });
});
