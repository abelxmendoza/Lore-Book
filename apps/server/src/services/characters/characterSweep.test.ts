import { describe, expect, it } from 'vitest';

import { buildSweepProposals, summarizeSweepProposals, type SweepEntity } from './characterSweep';

const person = (overrides: Partial<SweepEntity>): SweepEntity => ({
  id: 'p1',
  name: 'Jamie Rivera',
  type: 'person',
  subtitle: 'A friend from school',
  ...overrides,
});

const kindsFor = (entities: SweepEntity[], entityId: string) =>
  buildSweepProposals(entities)
    .filter((proposal) => proposal.entityId === entityId)
    .map((proposal) => proposal.kind);

describe('buildSweepProposals — retype', () => {
  it('retypes an employer filed as a person to organization', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'org-as-person',
        name: 'Northwind Signal',
        summary: 'Your employer since November; you work at Northwind Signal on the test bench.',
        subtitle: null,
      }),
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].kind).toBe('retype');
    expect(proposals[0].id).toBe('sweep:retype:org-as-person:organization');
    expect(proposals[0].action).toEqual({
      type: 'retype',
      fromType: 'person',
      toType: 'organization',
    });
    expect(proposals[0].evidence).toContain('employer');
  });

  it('retypes on an organization suffix alone', () => {
    expect(
      kindsFor([person({ id: 'suffix', name: 'Acme Robotics Technologies' })], 'suffix'),
    ).toEqual(['retype']);
    expect(kindsFor([person({ id: 'llc', name: 'Harbor Labs LLC' })], 'llc')).toEqual([
      'retype',
    ]);
  });

  it('does not retype an employee whose summary names their employer', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'employee',
        name: 'Luis Park',
        summary: 'Bench partner. Luis works at Northwind Signal and was hired by Northwind Signal in 2024.',
        metadata: { primary_organization: 'Northwind Signal' },
      }),
    ]);
    expect(proposals.filter((p) => p.kind === 'retype')).toEqual([]);
  });
});

describe('buildSweepProposals — merge_duplicate', () => {
  it('keeps the organization card over the place card and transfers aliases', () => {
    const proposals = buildSweepProposals([
      { id: 'ring-place', name: 'Acme Ring', type: 'place', aliases: ['Ring HQ'] },
      {
        id: 'ring-org',
        name: 'Acme Ring',
        type: 'organization',
        aliases: ['Ring'],
        subtitle: 'Doorbell camera team',
      },
    ]);
    const merges = proposals.filter((p) => p.kind === 'merge_duplicate');
    expect(merges).toHaveLength(1);
    expect(merges[0].entityId).toBe('ring-place');
    expect(merges[0].action).toEqual({
      type: 'merge_duplicate',
      keepEntityId: 'ring-org',
      keepEntityName: 'Acme Ring',
      keepType: 'organization',
      archiveEntityId: 'ring-place',
      transferAliases: ['Ring HQ'],
    });
    // The archived duplicate gets no further proposals piled on.
    expect(kindsFor(
      [
        { id: 'ring-place', name: 'Acme Ring', type: 'place' },
        { id: 'ring-org', name: 'Acme Ring', type: 'organization', subtitle: 'Team' },
      ],
      'ring-place',
    )).toEqual(['merge_duplicate']);
  });

  it('keeps person over place, and ignores same-type duplicates', () => {
    const proposals = buildSweepProposals([
      { id: 'a-place', name: 'Jordan', type: 'place' },
      person({ id: 'a-person', name: 'Jordan' }),
      person({ id: 'b1', name: 'Sam Ortiz' }),
      person({ id: 'b2', name: 'Sam Ortiz' }),
    ]);
    const merges = proposals.filter((p) => p.kind === 'merge_duplicate');
    expect(merges.map((p) => p.entityId)).toEqual(['a-place']);
  });
});

describe('buildSweepProposals — archive_junk', () => {
  it('archives sentence fragments, possessive places/orgs, and friend-from cards', () => {
    const proposals = buildSweepProposals([
      person({ id: 'frag', name: 'In December', aliases: ['In'] }),
      { id: 'poss-place', name: "Grandma's Costco", type: 'place' },
      { id: 'poss-org', name: "Grandma's Family", type: 'organization' },
      person({ id: 'friend', name: "Riley's Friend from the Compound" }),
      person({ id: 'alias-only', name: 'In' }),
    ]);
    expect(proposals.map((p) => p.kind)).toEqual([
      'archive_junk',
      'archive_junk',
      'archive_junk',
      'archive_junk',
      'archive_junk',
    ]);
    expect(proposals.every((p) => p.action.type === 'archive_junk')).toBe(true);
    expect(proposals[0].question).toContain('Archive');
    expect(proposals[0].question).not.toContain('Delete');
  });

  it('does not junk a real person with a possessive-free name', () => {
    expect(kindsFor([person({ id: 'real', name: 'Costco Dan' })], 'real')).toEqual([]);
  });
});

describe('buildSweepProposals — relationship_signal', () => {
  it('proposes blocked with known-but-not-important framing', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'promoter',
        name: 'Marco Vale',
        summary: 'Party promoter. You blocked him after the warehouse show.',
        subtitle: 'Keeps in touch off-screen',
      }),
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].kind).toBe('relationship_signal');
    expect(proposals[0].action).toEqual({
      type: 'relationship_signal',
      signal: 'blocked',
    });
    expect(proposals[0].question).toContain('mark blocked');
    expect(proposals[0].question).toContain('people-who-matter');
    expect(proposals[0].editable).toEqual({
      field: 'signal',
      value: 'blocked',
      options: ['blocked', 'casual_one_night', 'ended'],
    });
  });

  it('proposes casual_one_night from summary and from journal evidence', () => {
    const fromSummary = buildSweepProposals([
      person({ id: 'casual', name: 'Alex Noor', summary: 'A one night stand from the rave.' }),
    ]);
    expect(fromSummary[0].action).toEqual({
      type: 'relationship_signal',
      signal: 'casual_one_night',
    });

    const fromEvidence = buildSweepProposals([
      person({
        id: 'casual2',
        name: 'Alex Noor',
        summary: 'Met at a show.',
        evidenceText: '…that one-night thing with Alex Noor, never again…',
      }),
    ]);
    expect(fromEvidence.map((p) => p.kind)).toEqual(['relationship_signal']);
  });

  it('proposes ended for ex- / ended language', () => {
    const proposals = buildSweepProposals([
      person({ id: 'ex', name: 'Robin Cho', summary: 'Ex-partner; it ended in spring.' }),
    ]);
    expect(proposals[0].action).toEqual({
      type: 'relationship_signal',
      signal: 'ended',
    });
  });

  it('skips signals already recorded in metadata', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'already',
        name: 'Marco Vale',
        summary: 'You blocked him.',
        metadata: { relationship_signals: ['blocked'] },
      }),
      person({
        id: 'already-obj',
        name: 'Alex Noor',
        summary: 'A one-night thing.',
        metadata: { relationship_signals: [{ signal: 'casual' }] },
      }),
    ]);
    expect(proposals).toEqual([]);
  });
});

describe('buildSweepProposals — subtitle', () => {
  it('replaces a placeholder subtitle with one generated from references', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'mom-like',
        name: 'Ana Park',
        subtitle: 'Ana is still being written into your lore',
        relationshipDepth: 'family',
        mentionCount: 14,
        firstMention: '2024-01-15T00:00:00Z',
        lastMention: '2026-12-01T00:00:00Z',
      }),
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].kind).toBe('subtitle');
    expect(proposals[0].editable?.field).toBe('subtitle');
    expect(proposals[0].editable?.value).toContain('Family');
    expect(proposals[0].editable?.value).toContain('14 mentions');
    expect(proposals[0].editable?.value).not.toContain('still being written');
    expect(proposals[0].evidence).toContain('still being written');
  });

  it('proposes a subtitle when empty but mentioned, not when unmentioned', () => {
    expect(
      kindsFor(
        [person({ id: 'empty', name: 'Pat Kim', subtitle: null, mentionCount: 3 })],
        'empty',
      ),
    ).toEqual(['subtitle']);
    expect(
      kindsFor(
        [person({ id: 'quiet', name: 'Pat Kim', subtitle: null, mentionCount: 0 })],
        'quiet',
      ),
    ).toEqual([]);
  });

  it('replaces a sensitive self-card subtitle with a neutral one', () => {
    const proposals = buildSweepProposals([
      person({
        id: 'self',
        name: 'You (Jamie)',
        subtitle: 'Certifying for EDD while unemployed',
        metadata: { is_self: true },
        mentionCount: 40,
        firstMention: '2023-05-01T00:00:00Z',
        lastMention: '2026-12-20T00:00:00Z',
      }),
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0].kind).toBe('subtitle');
    expect(proposals[0].editable?.value).not.toMatch(/EDD|certifying|unemployed/i);
  });

  it('leaves a good subtitle alone', () => {
    expect(kindsFor([person({ id: 'good' })], 'good')).toEqual([]);
  });
});

describe('buildSweepProposals — invariants', () => {
  it('skips archived entities entirely', () => {
    const proposals = buildSweepProposals([
      person({ id: 'arch1', name: 'In December', status: 'archived' }),
      person({
        id: 'arch2',
        name: 'Marco Vale',
        summary: 'You blocked him.',
        metadata: { archived: true },
      }),
      { id: 'arch3', name: "Grandma's Costco", type: 'place', status: 'archived' },
    ]);
    expect(proposals).toEqual([]);
  });

  it('is deterministic regardless of input order', () => {
    const entities: SweepEntity[] = [
      person({ id: 'z-frag', name: 'In December' }),
      person({
        id: 'a-org',
        name: 'Northwind Signal',
        summary: 'Your employer.',
        subtitle: null,
      }),
      person({ id: 'm-blocked', name: 'Marco Vale', summary: 'You blocked him.' }),
      { id: 'ring-place', name: 'Acme Ring', type: 'place' },
      { id: 'ring-org', name: 'Acme Ring', type: 'organization', subtitle: 'Team' },
    ];
    const forward = buildSweepProposals(entities);
    const reversed = buildSweepProposals([...entities].reverse());
    expect(reversed).toEqual(forward);
    expect(forward.map((p) => p.kind)).toEqual([
      'merge_duplicate',
      'retype',
      'archive_junk',
      'relationship_signal',
    ]);
    // Ids are stable across runs.
    expect(buildSweepProposals(entities).map((p) => p.id)).toEqual(
      forward.map((p) => p.id),
    );
  });
});

describe('bulk confidence — structural only', () => {
  it('marks mechanical fixes high and truth judgments review', () => {
    const proposals = buildSweepProposals([
      person({ id: 'suffix', name: 'Harbor Labs LLC' }),
      person({ id: 'employer', name: 'Northwind Signal', summary: 'Your employer; you work at Northwind Signal.', subtitle: null }),
      { id: 'ring-place', name: 'Acme Ring', type: 'place' },
      { id: 'ring-org', name: 'Acme Ring', type: 'organization', subtitle: 'Team' },
      person({ id: 'frag', name: 'In December' }),
      { id: 'poss', name: "Grandma's Costco", type: 'place' },
      person({ id: 'ink', name: 'Ink', summary: 'Promoter Abel blocked on Instagram.' }),
      person({ id: 'sub', name: 'Jamie', subtitle: 'Still being written into your lore' }),
    ]);
    const byId = new Map(proposals.map((p) => [p.id, p.confidence]));
    expect(byId.get('sweep:retype:suffix:organization')).toBe('high');
    expect(byId.get('sweep:retype:employer:organization')).toBe('review');
    expect(byId.get('sweep:merge_duplicate:ring-place:ring-org')).toBe('high');
    expect(byId.get('sweep:archive_junk:frag:archive')).toBe('high');
    expect(byId.get('sweep:archive_junk:poss:archive')).toBe('review');
    expect(byId.get('sweep:relationship_signal:ink:blocked')).toBe('review');
    expect(byId.get('sweep:subtitle:sub:subtitle')).toBe('review');
    const summary = summarizeSweepProposals(proposals);
    expect(summary.obvious).toBe(3);
    expect(summary.review).toBe(summary.total - 3);
    expect(summary.groups.find((g) => g.kind === 'retype')).toEqual({
      kind: 'retype', total: 2, obvious: 1, review: 1,
    });
  });
});
