import { describe, expect, it } from 'vitest';
import { deriveKeyPeople, type KeyPersonCandidate } from './keyPeopleDerivation';

const NOW = Date.parse('2026-12-22T00:00:00Z');
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

function person(partial: Partial<KeyPersonCandidate>): KeyPersonCandidate {
  return { name: 'Jamie', relationship: 'friend', status: 'active', evidenceCount: 5, ...partial };
}

describe('deriveKeyPeople', () => {
  it('excludes self, blocked, negative, and one-night contacts', () => {
    const people = deriveKeyPeople([
      person({ name: 'Marcus', isSelf: true, evidenceCount: 99 }),
      person({ name: 'Blocked Promoter', relationship: 'promoter', status: 'blocked', evidenceCount: 40 }),
      person({ name: 'Hostile Contact', sentiment: 'negative', evidenceCount: 40 }),
      person({ name: 'Casual Encounter', archetype: 'one_night_stand', relationship: 'romantic', evidenceCount: 40 }),
      person({ name: 'Hookup Past', relationship: 'one night stand', evidenceCount: 40 }),
      person({ name: 'Grandma Rose', relationship: 'family', evidenceCount: 10, lastInteractionAt: daysAgo(3) }),
    ], { nowMs: NOW });
    expect(people.map((p) => p.name)).toEqual(['Grandma Rose']);
  });

  it('excludes blocked-flag metadata and ended relationships', () => {
    const people = deriveKeyPeople([
      person({ name: 'Flagged', metadata: { blocked: true }, evidenceCount: 50 }),
      person({ name: 'Former Friend', status: 'ended', evidenceCount: 50 }),
      person({ name: 'Teammate', relationship: 'colleague', evidenceCount: 4, lastInteractionAt: daysAgo(1) }),
    ], { nowMs: NOW });
    expect(people.map((p) => p.name)).toEqual(['Teammate']);
  });

  it('drops casual-past contacts without recent repeated evidence', () => {
    const people = deriveKeyPeople([
      person({ name: 'Old Casual', relationshipDepth: 'casual', evidenceCount: 20, lastInteractionAt: daysAgo(400) }),
      person({ name: 'Thin Casual', relationshipDepth: 'casual', evidenceCount: 1, lastInteractionAt: daysAgo(2) }),
      person({ name: 'Close Friend', relationshipDepth: 'close', evidenceCount: 3, lastInteractionAt: daysAgo(30) }),
    ], { nowMs: NOW });
    expect(people.map((p) => p.name)).toEqual(['Close Friend']);
  });

  it('ranks recent canon above old evidence volume', () => {
    const people = deriveKeyPeople([
      person({ name: 'Old Volume', evidenceCount: 60, lastInteractionAt: daysAgo(900) }),
      person({ name: 'Current Colleague', relationship: 'colleague', evidenceCount: 6, lastInteractionAt: daysAgo(1), closenessScore: 6 }),
    ], { nowMs: NOW });
    expect(people[0].name).toBe('Current Colleague');
  });

  it('returns an honest empty list when nobody qualifies', () => {
    expect(deriveKeyPeople([
      person({ name: 'Marcus', isSelf: true }),
      person({ name: 'Gone', status: 'ended' }),
    ], { nowMs: NOW })).toEqual([]);
  });
});
