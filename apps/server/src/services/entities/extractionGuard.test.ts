import { describe, it, expect } from 'vitest';
import {
  assessExtractionCandidate,
  buildExtractionGuardProposals,
  hasOrganizationContext,
  isJunkEntityName,
} from './extractionGuard';
import { EntityExtractor } from './entityExtractor';

describe('junk-entity guard — phrase fragments go to confirm queue', () => {
  it.each(['Assembly Integration', 'Technician Ego', 'Longest Distance', 'Me'])(
    'flags %s as a fragment, never a person',
    (name) => {
      expect(isJunkEntityName(name)).toBe(true);
      const a = assessExtractionCandidate(name, `${name} came up again today`);
      expect(a.disposition).toBe('confirm_queue');
      expect(a.suggestedType).toBe('unknown');
    },
  );

  it('flags title spans, pronouns, and sentence fragments', () => {
    for (const name of ['Quality Assurance', 'Technician', 'Myself', 'In December']) {
      expect(isJunkEntityName(name), name).toBe(true);
    }
  });

  it('does not flag real people, including month names and noun surnames', () => {
    for (const name of ['Luis Canul', 'Omid Amini', 'May', 'June Carter', 'Grace Hopper', 'AnySignal', 'The Smith Family', 'The Goon Squad']) {
      expect(isJunkEntityName(name), name).toBe(false);
    }
  });

  it('junk wins over org context — a department fragment is not minted as an org', () => {
    const a = assessExtractionCandidate(
      'Assembly Integration',
      'I joined Assembly Integration in November',
    );
    expect(a.disposition).toBe('confirm_queue');
  });
});

describe('org-typing — company context is never a person', () => {
  it.each([
    'I started a new job at AnySignal in November',
    'I joined AnySignal in November',
    'I joined AnySignal as a technician',
    'My employer is AnySignal',
    'AnySignal is a company in Torrance',
    'I work at AnySignal',
    'I was hired by AnySignal',
    'I got a job offer from AnySignal',
    'I applied to AnySignal last month',
    'a startup called AnySignal',
    'I do calibration at AnySignal as a technician',
  ])('types AnySignal as organization in: %s', (context) => {
    const a = assessExtractionCandidate('AnySignal', context);
    expect(a.disposition).toBe('accept');
    expect(a.suggestedType).toBe('organization');
  });

  it('types org-suffix names as organization without context', () => {
    expect(assessExtractionCandidate('Darkstar Robotics').suggestedType).toBe('organization');
    expect(assessExtractionCandidate('Omega Technologies').suggestedType).toBe('organization');
  });

  it('does not turn a person into an org on ambiguous verbs', () => {
    expect(hasOrganizationContext('Luis', 'I joined Luis for dinner')).toBe(false);
    expect(hasOrganizationContext('Luis', 'Luis works at AnySignal')).toBe(false);
    expect(hasOrganizationContext('AnySignal', 'Luis works at AnySignal')).toBe(true);
    expect(assessExtractionCandidate('Luis Canul', 'Luis Canul said hi').suggestedType).toBe('unknown');
  });
});

describe('retro-sweep proposals — confirm-only, sweep-compatible ids', () => {
  const roster = [
    { id: '1', name: 'AnySignal', type: 'person', evidenceText: 'Started a new job at AnySignal in November' },
    { id: '2', name: 'Assembly Integration', type: 'person' },
    { id: '3', name: 'Technician Ego', type: 'person' },
    { id: '4', name: 'Longest Distance', type: 'person' },
    { id: '5', name: 'Me', type: 'person' },
    { id: '6', name: 'Luis Canul', type: 'person', evidenceText: 'Luis Canul works at AnySignal' },
    { id: '7', name: 'Old Fragment Ego', type: 'person', status: 'archived' },
    { id: '8', name: 'Omega Technologies', type: 'person' },
  ];

  it('proposes archive for junk and retype for org-as-person, nothing else', () => {
    const proposals = buildExtractionGuardProposals(roster);
    const byId = new Map(proposals.map((p) => [p.entityId, p]));
    expect(byId.get('1')?.kind).toBe('retype');
    expect(byId.get('1')?.id).toBe('sweep:retype:1:organization');
    expect(byId.get('1')?.action).toEqual({ type: 'retype', fromType: 'person', toType: 'organization' });
    for (const id of ['2', '3', '4', '5']) {
      expect(byId.get(id)?.kind, id).toBe('archive_junk');
      expect(byId.get(id)?.id).toBe(`sweep:archive_junk:${id}:archive`);
    }
    expect(byId.get('8')?.kind).toBe('retype');
    // Real coworker and already-archived cards get no proposal.
    expect(byId.has('6')).toBe(false);
    expect(byId.has('7')).toBe(false);
    expect(proposals).toHaveLength(6);
  });

  it('is deterministic regardless of input order', () => {
    const a = buildExtractionGuardProposals(roster).map((p) => p.id);
    const b = buildExtractionGuardProposals([...roster].reverse()).map((p) => p.id);
    expect(b).toEqual(a);
  });
});

describe('EntityExtractor integration', () => {
  it('never emits the employer as person and queues fragments', () => {
    const extractor = new EntityExtractor();
    const out = extractor.extract([
      {
        id: 'm1',
        content:
          'I started a new job at AnySignal doing Assembly Integration work with Luis Canul.',
        date: '2026-11-16',
        user_id: 'u1',
      },
    ]);
    const anysignal = out.filter((e) => e.raw === 'AnySignal');
    expect(anysignal).toHaveLength(1);
    expect(anysignal[0].type).toBe('org');
    const fragment = out.find((e) => e.raw === 'Assembly Integration');
    expect(fragment?.type).toBe('unknown');
    expect(fragment?.disposition).toBe('confirm_queue');
    expect(out.some((e) => e.raw === 'Assembly Integration' && e.type === 'person')).toBe(false);
  });
});
