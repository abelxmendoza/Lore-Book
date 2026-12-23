import { describe, it, expect, vi, beforeEach } from 'vitest';
import { supabaseFromMock, makeSupabaseChain } from '../../setup';

const { classifyForCreation } = vi.hoisted(() => ({
  classifyForCreation: vi.fn(),
}));

vi.mock('../../../src/services/characterRegistry', () => ({
  characterRegistry: {
    classifyForCreation,
    mergeMention: vi.fn(),
    recordPendingQuestion: vi.fn(),
    runExclusive: vi.fn(),
  },
}));
vi.mock('../../../src/services/characterAuthorityService', () => ({
  characterAuthorityService: {
    registerCharacterAuthority: vi.fn().mockResolvedValue(undefined),
    linkSourceRecord: vi.fn().mockResolvedValue(undefined),
    invalidateCache: vi.fn(),
  },
}));
vi.mock('../../../src/services/characterAvatarService', () => ({
  assignCharacterAvatar: vi.fn().mockResolvedValue(null),
}));
vi.mock('../../../src/services/characters/relationalPossessorService', () => ({
  scheduleEnsureRelationalPossessor: vi.fn(),
}));
vi.mock('../../../src/services/misclassifiedEntityRouter', () => ({
  misclassifiedEntityRouter: { routeRejectedMention: vi.fn().mockResolvedValue(undefined) },
}));

import {
  characterFoundationService,
  explicitCloseRoleForPerson,
  hasExplicitCloseRelationship,
} from '../../../src/services/characterFoundationService';

describe('explicitCloseRoleForPerson', () => {
  it.each([
    ['My mother Jamie called me yesterday.', 'Jamie', 'mother'],
    ['My best friend, Marcus, helped me move.', 'Marcus', 'best friend'],
    ['My roommate is Alex.', 'Alex', 'roommate'],
    ["My sister's name is Priya.", 'Priya', 'sister'],
    ['My partner named Sam cooks on Sundays.', 'Sam', 'partner'],
    ['Jamie is my mother.', 'Jamie', 'mother'],
    ['Marcus, my brother, lives nearby.', 'Marcus', 'brother'],
    ['Alex (my husband) works nights.', 'Alex', 'husband'],
    // First token of a multi-word entity name matches.
    ['My daughter Jamie starts school soon.', 'Jamie Rivera', 'daughter'],
    ['Jamie Rivera is my daughter.', 'Jamie Rivera', 'daughter'],
  ])('ties %j to %s as %s', (message, name, role) => {
    expect(explicitCloseRoleForPerson(message, name)).toBe(role);
    expect(hasExplicitCloseRelationship(message, name)).toBe(true);
  });

  it.each([
    // Bare name-drop: no role tie.
    ['Jamie called me yesterday.', 'Jamie'],
    // Role with no name.
    ['My mother called me yesterday.', 'Jamie'],
    // Role tied to someone else; the named person is a third party.
    ['My mother met Jamie yesterday.', 'Jamie'],
    ["Jamie is my mother's friend.", 'Jamie'],
    ['My mother and Jamie went shopping.', 'Jamie'],
    // Negated tie does not match the predicate pattern.
    ['Jamie is not my sister.', 'Jamie'],
    // Empty inputs.
    ['', 'Jamie'],
    ['My mother Jamie called.', ''],
  ])('does not tie %j to %s', (message, name) => {
    expect(explicitCloseRoleForPerson(message, name)).toBeNull();
    expect(hasExplicitCloseRelationship(message, name)).toBe(false);
  });
});

describe('promoteOmegaEntityToCharacter — explicit kinship first mention', () => {
  let inserts: Array<Record<string, any>>;

  beforeEach(() => {
    inserts = [];
    classifyForCreation.mockReset();
    classifyForCreation.mockImplementation(async (_userId: string, name: string) => ({
      action: 'create',
      cleanName: name,
    }));
    supabaseFromMock.mockImplementation(() => {
      const chain: any = makeSupabaseChain({ data: [], error: null });
      chain.insert = (row: Record<string, any>) => {
        inserts.push(row);
        return chain;
      };
      return chain;
    });
  });

  const entity = (primary_name: string) => ({
    id: `omega-${primary_name}`,
    primary_name,
    type: 'PERSON',
    aliases: [],
    mention_count: 1,
  });

  it('promotes a single-mention named mother immediately', async () => {
    const result = await characterFoundationService.promoteOmegaEntityToCharacter(
      'user-kinship-1',
      entity('Jamie'),
      null,
      { messageText: 'My mother Jamie called me yesterday.' },
    );
    expect(result?.created).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].name).toBe('Jamie');
    expect(inserts[0].metadata.explicit_close_role).toBe('mother');
    // Kinship evidence derives a real depth at birth — never the
    // "only mentioned, no real relationship" tag for a parent.
    expect(inserts[0].relationship_depth).toBe('close');
  });

  it('promotes "Jamie Rivera is my sister" past the lifecycle single-mention block', async () => {
    const result = await characterFoundationService.promoteOmegaEntityToCharacter(
      'user-kinship-2',
      entity('Jamie Rivera'),
      null,
      { messageText: 'Jamie Rivera is my sister and she just moved here.' },
    );
    expect(result?.created).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].metadata.explicit_close_role).toBe('sister');
  });

  it('still defers a bare single-token name-drop', async () => {
    const result = await characterFoundationService.promoteOmegaEntityToCharacter(
      'user-kinship-3',
      entity('Jamie'),
      null,
      { messageText: 'Jamie called me yesterday.' },
    );
    expect(result).toBeNull();
    expect(inserts).toHaveLength(0);
  });

  it('still defers a bare two-token name-drop at one mention (lifecycle gate)', async () => {
    const result = await characterFoundationService.promoteOmegaEntityToCharacter(
      'user-kinship-4',
      entity('Jamie Rivera'),
      null,
      { messageText: 'Jamie Rivera called me yesterday.' },
    );
    expect(result).toBeNull();
    expect(inserts).toHaveLength(0);
  });

  it('registry junk/reject gate still wins over an explicit kinship tie', async () => {
    classifyForCreation.mockResolvedValue({ action: 'reject', reason: 'junk' });
    const result = await characterFoundationService.promoteOmegaEntityToCharacter(
      'user-kinship-5',
      entity('Jamie'),
      null,
      { messageText: 'My mother Jamie called me yesterday.' },
    );
    expect(result).toBeNull();
    expect(inserts).toHaveLength(0);
  });
});
