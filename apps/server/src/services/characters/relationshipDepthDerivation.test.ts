import { describe, expect, it } from 'vitest';
import { deriveRelationshipDepth } from './relationshipDepthDerivation';

describe('deriveRelationshipDepth', () => {
  it('kinship evidence beats a stale mentioned_only tag', () => {
    // Synthetic fresh-user shape: Family reads kinship metadata and shows
    // Mother, while the stored depth seed never got upgraded.
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        archetype: 'family',
        metadata: {
          kinship_label: 'Mother',
          kinship_role: 'mother',
          relationship_type: 'family',
          relationship_to_user: 'mother',
        },
      }),
    ).toBe('close');
  });

  it('derives from relationship_to_user alone, kin and non-kin', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { relationship_to_user: 'cousin' },
      }),
    ).toBe('close');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { relationship_to_user: 'coworker' },
      }),
    ).toBe('moderate');
    expect(
      deriveRelationshipDepth({
        storedDepth: null,
        metadata: { explicit_close_role: 'best friend' },
      }),
    ).toBe('moderate');
  });

  it('generic family stamp derives moderate, not close', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        archetype: 'family',
        metadata: { relationship_type: 'family' },
      }),
    ).toBe('moderate');
  });

  it('never overwrites a stored real depth', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'casual',
        archetype: 'family',
        metadata: { kinship_label: 'Mother', relationship_to_user: 'mother' },
      }),
    ).toBe('casual');
  });

  it('keeps mentioned_only when there is no relationship evidence', () => {
    expect(deriveRelationshipDepth({ storedDepth: 'mentioned_only', metadata: {} })).toBe(
      'mentioned_only',
    );
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { relationship_to_user: 'public_figure' },
      }),
    ).toBe('mentioned_only');
    expect(deriveRelationshipDepth({ storedDepth: null, metadata: {} })).toBeNull();
  });

  it('family exclusion and public-figure flags retire kinship evidence', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        archetype: 'family',
        metadata: {
          kinship_label: 'Uncle',
          family_excluded: { value: true },
        },
      }),
    ).toBe('mentioned_only');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { kinship_label: 'Uncle', is_public_figure: true },
      }),
    ).toBe('mentioned_only');
  });

  it('relationship row type mother beats mentioned_only (round5 Rosa)', () => {
    expect(deriveRelationshipDepth({storedDepth:'mentioned_only',archetype:'family',relationshipTypes:['mother']})).toBe('close');
  });
});

describe('round6 Rosa evidence fields', () => {
  it('book_category family + context mother beats mentioned_only', () => {
    expect(deriveRelationshipDepth({storedDepth:'mentioned_only',metadata:{book_category:'family',context:'My mother Rosa moved to Austin.'}})).toBe('close');
    expect(deriveRelationshipDepth({storedDepth:'mentioned_only',metadata:{book_category:'family'}})).toBe('moderate');
    expect(deriveRelationshipDepth({storedDepth:'mentioned_only',relationshipTypes:['family_member']})).toBe('moderate');
    expect(deriveRelationshipDepth({storedDepth:'mentioned_only',tags:['mother']})).toBe('close');
  });
});

describe('round8 mother/family evidence outside metadata', () => {
  it('top-level summary/context kin phrase derives close', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        archetype: 'family',
        metadata: {},
        summary: 'Elena is my mother. She moved in during June 2025.',
      }),
    ).toBe('close');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: {},
        contextOfMention: 'Moved in with my mother in June 2025',
      }),
    ).toBe('close');
  });

  it('"What I Know" facts derive close; family category alone derives moderate', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: {},
        factTexts: ['Elena is my mother'],
        factCategories: ['family'],
      }),
    ).toBe('close');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: {},
        factTexts: ['Elena lives in Austin'],
        factCategories: ['family'],
      }),
    ).toBe('moderate');
  });

  it('compound Mother/Family role and nested metadata derive close', () => {
    expect(
      deriveRelationshipDepth({ storedDepth: 'mentioned_only', role: 'Mother / Family', metadata: {} }),
    ).toBe('close');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { relationship_to_user: { value: 'mother' } },
      }),
    ).toBe('close');
  });

  it('guards still stand: public figure, family exclusion, stored real depth', () => {
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { is_public_figure: true },
        factTexts: ['She played my mother in a film'],
      }),
    ).toBe('mentioned_only');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'mentioned_only',
        metadata: { family_excluded: true },
        summary: 'Elena is my mother',
        factCategories: ['mother'],
      }),
    ).toBe('mentioned_only');
    expect(
      deriveRelationshipDepth({
        storedDepth: 'casual',
        metadata: {},
        factTexts: ['Elena is my mother'],
      }),
    ).toBe('casual');
  });
});
