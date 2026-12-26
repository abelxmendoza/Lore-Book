import { describe, expect, it } from 'vitest';

import {
  buildDuplicateReviewGroups,
  consolidationPairKey,
  planConsolidationRepairs,
  scoreConsolidationPair,
} from './characterConsolidationReviewService';
import { consolidationPairKey as pairKeyFromEvidence } from './characterNameEvidence';
import {
  filterCarriedAliases,
  pollutedAliases,
  validateAliasCandidate,
} from './aliasProvenanceValidation';
import {
  classifyCharacterLabel,
  parseSpatialOrEventDescriptor,
} from './characterLabelSemantics';

describe('character label semantics', () => {
  it('classifies scene alias + given name', () => {
    const c = classifyCharacterLabel('DJ Night', {
      aliases: ['Alex'],
      nameProfile: { nickname: 'DJ Night', givenName: 'Alex', kind: 'stage_name' },
    });
    expect(c.labelClass).toBe('NAMED_PERSON_WITH_ALIAS');
  });

  it('classifies kinship display labels', () => {
    const c = classifyCharacterLabel('Uncle Alex');
    expect(c.labelClass).toBe('NAMED_PERSON');
    expect(c.kinshipRole).toBe('uncle');
    expect(c.coreName).toBe('alex');
  });

  it('parses possessive relational descriptors with place', () => {
    const c = classifyCharacterLabel("Maya's Friend from The Venue");
    expect(c.labelClass).toBe('RELATIONAL_PERSON_DESCRIPTOR');
    expect(c.relational?.anchor).toBe('Maya');
    expect(c.relational?.relation).toBe('friend');
    expect(c.associatedPlace).toBe('The Venue');
  });

  it('resolves spatial descriptor head as Noah, not Evan', () => {
    const spatial = parseSpatialOrEventDescriptor("Noah Next to Evan's Desk");
    expect(spatial?.head).toBe('Noah');
    expect(spatial?.referencedPerson).toBe('Evan');
    expect(spatial?.context).toMatch(/desk/i);

    const c = classifyCharacterLabel("Noah Next to Evan's Desk");
    expect(c.labelClass).toBe('SPATIAL_OR_EVENT_DESCRIPTOR');
    expect(c.headPerson).toBe('Noah');
    expect(c.referencedPeople).toContain('Evan');
  });
});

describe('alias provenance validation', () => {
  it('rejects discourse / malformed aliases like Also Nights', () => {
    expect(validateAliasCandidate('Also Nights').accepted).toBe(false);
    expect(validateAliasCandidate('Also Mentions').accepted).toBe(false);
    expect(validateAliasCandidate('DJ Night').accepted).toBe(true);
  });
});

describe('shared first name — distinct people', () => {
  const djNight = {
    id: 'dj-night',
    name: 'DJ Night',
    alias: ['Alex', 'Also Nights'],
    metadata: {
      nameProfile: { nickname: 'DJ Night', givenName: 'Alex', kind: 'stage_name' },
    },
  };
  const uncleAlex = {
    id: 'uncle-alex',
    name: 'Uncle Alex',
    alias: ['Alex'],
    metadata: {},
  };

  it('recommends KEEP_SEPARATE for DJ Night vs Uncle Alex', () => {
    const scored = scoreConsolidationPair(djNight, uncleAlex);
    expect(scored).not.toBeNull();
    expect(scored!.recommendation).toBe('keep_separate');
    expect(scored!.reasonCode).toBe('SHARED_GIVEN_NAME_DISTINCT_IDENTITIES');
    expect(scored!.identityLikelihood).toBeLessThan(0.5);
    expect(scored!.actions).toContain('keep_separate');
    expect(scored!.actions).toContain('mark_distinct_people');
  });

  it('does not surface the pair as a merge group by default', () => {
    const groups = buildDuplicateReviewGroups([djNight, uncleAlex]);
    const mergeLike = groups.filter((g) =>
      ['merge', 'needs_identity_review', 'review', 'resolve_head_character'].includes(
        g.recommendation,
      ),
    );
    expect(mergeLike).toHaveLength(0);
  });

  it('still allows alias evidence for the same person with a confirmed unique alias', () => {
    const alexander = {
      id: 'alexander',
      name: 'Alexander Night',
      alias: ['DJ Night'],
      metadata: {},
    };
    const scored = scoreConsolidationPair(
      { ...djNight, alias: ['DJ Night'] },
      alexander,
    );
    expect(scored).not.toBeNull();
    expect(['merge', 'needs_identity_review', 'link_alias']).toContain(scored!.recommendation);
    expect(scored!.reasonCode).not.toBe('SHARED_GIVEN_NAME_DISTINCT_IDENTITIES');
  });
});

describe('relational + spatial false positives', () => {
  it('does not merge Maya with Maya\'s Friend from The Venue', () => {
    const maya = { id: 'maya', name: 'Maya', alias: [], metadata: {} };
    const friend = {
      id: 'friend',
      name: "Maya's Friend from The Venue",
      alias: ['Maya'],
      metadata: {},
    };
    const scored = scoreConsolidationPair(maya, friend);
    expect(scored!.recommendation).toBe('convert_descriptor');
    expect(scored!.reasonCode).toBe('RELATIONAL_DESCRIPTOR_NOT_ALIAS');
    expect(scored!.actions).toContain('keep_separate');
  });

  it('does not merge Evan with Noah Next to Evan\'s Desk; resolves head as Noah', () => {
    const evan = { id: 'evan', name: 'Evan', alias: [], metadata: {} };
    const noahDesk = {
      id: 'noah-desk',
      name: "Noah Next to Evan's Desk",
      alias: [],
      metadata: {},
    };
    const scored = scoreConsolidationPair(evan, noahDesk);
    expect(scored!.recommendation).toBe('resolve_head_character');
    expect(scored!.reasonCode).toBe('SPATIAL_DESCRIPTOR_HEAD_MISMATCH');
    expect(scored!.explanation.some((e) => /head person is noah/i.test(e))).toBe(true);
  });
});

describe('pair-order invariance + dry-run planner', () => {
  it('uses the same pair key for A/B and B/A', () => {
    expect(consolidationPairKey('b', 'a')).toBe(consolidationPairKey('a', 'b'));
    expect(pairKeyFromEvidence('x', 'y')).toBe('x:y');
  });

  it('plans repairs without mutating records', () => {
    const plan = planConsolidationRepairs([
      {
        id: 'dj-night',
        name: 'DJ Night',
        alias: ['Alex', 'Also Nights'],
        metadata: {
          nameProfile: { nickname: 'DJ Night', givenName: 'Alex', kind: 'stage_name' },
        },
      },
      { id: 'uncle-alex', name: 'Uncle Alex', alias: ['Alex'], metadata: {} },
      { id: 'maya', name: 'Maya', alias: [], metadata: {} },
      {
        id: 'friend',
        name: "Maya's Friend from The Venue",
        alias: [],
        metadata: {},
      },
    ]);
    expect(plan.some((p) => p.reasonCode === 'SHARED_GIVEN_NAME_DISTINCT_IDENTITIES')).toBe(true);
    expect(plan.some((p) => p.reasonCode === 'RELATIONAL_DESCRIPTOR_NOT_ALIAS')).toBe(true);
    expect(
      plan.some((p) => p.proposedActions.some((a) => a.startsWith('remove_invalid_alias:'))),
    ).toBe(true);
  });

  it('honors confirmed_distinct_from and does not re-suggest', () => {
    const a = {
      id: 'a',
      name: 'Alex',
      alias: [],
      metadata: { confirmed_distinct_from: ['b'] },
    };
    const b = { id: 'b', name: 'Alex', alias: [], metadata: {} };
    expect(scoreConsolidationPair(a, b)).toBeNull();
    expect(buildDuplicateReviewGroups([a, b])).toHaveLength(0);
  });
});

describe('dedupe queue — kinship title vs named person (synthetic)', () => {
  const mom = { id: 'mom-card', name: 'Mom', alias: [], metadata: {} };
  const rosa = {
    id: 'rosa-card',
    name: 'Rosa Vega',
    alias: ['Mom'],
    metadata: { relationship_to_user: 'mother' },
  };

  it('queues Mom vs the named mother for user confirmation, suggesting the named card', () => {
    const groups = buildDuplicateReviewGroups([mom, rosa]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('kinship_title');
    expect(groups[0].reasonCode).toBe('KINSHIP_TITLE_MATCH');
    expect(groups[0].recommendation).toBe('needs_identity_review');
    expect(groups[0].suggested_target_id).toBe('rosa-card');
    expect(groups[0].actions).toContain('keep_separate');
  });

  it('does not queue Mom against someone with no mother evidence', () => {
    const groups = buildDuplicateReviewGroups([
      mom,
      { id: 'jamie-card', name: 'Jamie Lee', alias: [], metadata: {} },
    ]);
    expect(groups).toHaveLength(0);
  });

  it('honors keep-separate for Mom vs Rosa', () => {
    const groups = buildDuplicateReviewGroups([
      { ...mom, metadata: { confirmed_distinct_from: ['rosa-card'] } },
      rosa,
    ]);
    expect(groups).toHaveLength(0);
  });
});

describe('dedupe queue — self duplicates (synthetic)', () => {
  const you = { id: 'you-card', name: 'You', alias: ['Jamie'], metadata: {} };
  const jamieSelf = {
    id: 'jamie-self',
    name: 'Jamie',
    alias: [],
    metadata: { is_self: true },
  };

  it('queues You vs the protagonist card, suggesting the protagonist as survivor', () => {
    const groups = buildDuplicateReviewGroups([you, jamieSelf]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('self_duplicate');
    expect(groups[0].reasonCode).toBe('SELF_DUPLICATE');
    expect(groups[0].suggested_target_id).toBe('jamie-self');
  });

  it('queues You (alias Jamie) vs an unflagged Jamie card for review', () => {
    const groups = buildDuplicateReviewGroups([
      you,
      { id: 'jamie-card', name: 'Jamie', alias: [], metadata: {} },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('self_duplicate');
    expect(groups[0].recommendation).toBe('needs_identity_review');
    expect(groups[0].suggested_target_id).toBe('jamie-card');
  });

  it('queues two flagged protagonist cards', () => {
    const groups = buildDuplicateReviewGroups([
      jamieSelf,
      { id: 'you-self', name: 'You', alias: [], metadata: { is_self: true } },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('self_duplicate');
    expect(groups[0].suggested_target_id).toBe('jamie-self');
  });

  it('never pairs the protagonist card with an unrelated person', () => {
    const groups = buildDuplicateReviewGroups([
      jamieSelf,
      { id: 'rosa-card', name: 'Rosa Vega', alias: ['Jamie'], metadata: {} },
    ]);
    expect(groups.filter((g) => g.queue_kind === 'self_duplicate')).toHaveLength(0);
  });
});

describe('alias pollution', () => {
  it('rejects self-reference, generic, and bare kinship aliases for scoring', () => {
    expect(validateAliasCandidate('You').reason).toBe('self_reference');
    expect(validateAliasCandidate('Me').accepted).toBe(false);
    expect(validateAliasCandidate('someone').accepted).toBe(false);
    expect(validateAliasCandidate('Mom').reason).toBe('bare_kinship_title');
    expect(validateAliasCandidate('Rosa').accepted).toBe(true);
  });

  it('a shared polluted alias does not create a merge group', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'a', name: 'Rosa Vega', alias: ['You'], metadata: {} },
      { id: 'b', name: 'Jamie Lee', alias: ['You'], metadata: {} },
    ]);
    expect(groups).toHaveLength(0);
  });

  it('surfaces polluted aliases on the queue group', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'a', name: 'Rosa Vega', alias: ['You', 'Also Nights'], metadata: {} },
      { id: 'b', name: 'Rosa Vega', alias: [], metadata: {} },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].alias_warnings).toEqual([
      { character_id: 'a', character_name: 'Rosa Vega', aliases: ['You', 'Also Nights'] },
    ]);
  });

  it('confirmed merges drop pollution but keep a kinship title alias', () => {
    expect(pollutedAliases(['You', 'Mom', 'Rosie'])).toEqual(['You', 'Mom']);
    expect(filterCarriedAliases(['You', 'Mom', 'Rosie', 'Also Nights'])).toEqual([
      'Mom',
      'Rosie',
    ]);
  });
});

describe('dedupe queue — identity conflation regressions (synthetic)', () => {
  it('queues "You (Sam)" as a self duplicate of the protagonist card', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'you-sam', name: 'You (Sam)', alias: ['Bagel'], metadata: {} },
      { id: 'sam-self', name: 'Sam Lee', alias: [], metadata: { is_self: true } },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('self_duplicate');
    expect(groups[0].suggested_target_id).toBe('sam-self');
  });

  it('queues Mom (alias Rosa Vega) vs Rosa Vega even without role evidence on Rosa', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'mom-card', name: 'Mom', alias: ['Rosa Vega'], metadata: {} },
      { id: 'rosa-card', name: 'Rosa Vega', alias: ['Rosa'], metadata: {} },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].queue_kind).toBe('kinship_title');
    expect(groups[0].suggested_target_id).toBe('rosa-card');
    expect(groups[0].confidence).toBeGreaterThanOrEqual(0.9);
    expect(groups[0].recommendation).not.toBe('keep_separate');
  });

  it('keeps cousin Rosa and mother Rosa Vega separate despite the shared name', () => {
    const groups = buildDuplicateReviewGroups([
      {
        id: 'cousin-rosa',
        name: 'Rosa',
        alias: [],
        metadata: { relationship_to_user: 'cousin' },
      },
      {
        id: 'mother-rosa',
        name: 'Rosa Vega',
        alias: ['Rosa'],
        metadata: { relationship_to_user: 'mother' },
      },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].recommendation).toBe('keep_separate');
    expect(groups[0].reason).toMatch(/cousin vs mother|mother vs cousin/);
    expect(groups[0].actions).toContain('mark_distinct_people');
  });
});

describe('dedupe queue — one-way canonical alias pollution (synthetic)', () => {
  it('does not score a one-way alias equal to another card name as a confirmed merge', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'marcus-card', name: 'Marcus Vale', alias: ['Jamie Lee'], metadata: {} },
      { id: 'jamie-card', name: 'Jamie Lee', alias: [], metadata: {} },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].recommendation).toBe('needs_identity_review');
    expect(groups[0].confidence).toBeLessThan(0.88);
    expect(groups[0].reason).toMatch(/alias pollution/);
    expect(groups[0].alias_warnings).toEqual([
      { character_id: 'marcus-card', character_name: 'Marcus Vale', aliases: ['Jamie Lee'] },
    ]);
    expect(groups[0].actions).toContain('keep_separate');
  });

  it('keeps reciprocal aliases as a confirmed merge candidate with no pollution warning', () => {
    const groups = buildDuplicateReviewGroups([
      { id: 'stage-card', name: 'DJ Night', alias: ['Jamie Lee'], metadata: {} },
      { id: 'jamie-card', name: 'Jamie Lee', alias: ['DJ Night'], metadata: {} },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].recommendation).toBe('merge');
    expect(groups[0].alias_warnings).toEqual([]);
  });
});
