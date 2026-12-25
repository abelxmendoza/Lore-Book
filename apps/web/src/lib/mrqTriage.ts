import type { MemoryProposal } from '../hooks/useMemoryReviewQueue';

/**
 * MRQ triage lanes. Career first: work/occupation beliefs change current
 * context everywhere, so they are reviewed before anything else. Then
 * high-impact corrections (they supersede existing beliefs), people, rest.
 * Classification is deterministic from proposal metadata only — no text
 * guessing beyond explicit kind/domain/predicate fields.
 */
export type MrqLane = 'career' | 'high-impact' | 'people' | 'other';

export const MRQ_LANES: { key: MrqLane; label: string }[] = [
  { key: 'career', label: 'Career first' },
  { key: 'high-impact', label: 'High impact' },
  { key: 'people', label: 'People' },
  { key: 'other', label: 'Everything else' },
];

const CAREER_KINDS = new Set(['occupation', 'career', 'job', 'employment', 'work', 'role']);
const CAREER_DOMAINS = new Set(['CAREER', 'WORK', 'EMPLOYMENT', 'OCCUPATION']);
const CAREER_PREDICATES = new Set([
  'works_at', 'works_as', 'employed_by', 'job_title', 'occupation', 'hired_by', 'reports_to',
]);
const PEOPLE_KINDS = new Set(['relationship', 'family', 'person', 'kinship', 'dating', 'romance']);
const PEOPLE_DOMAINS = new Set(['PERSON', 'FAMILY', 'RELATIONSHIP']);

export function mrqLaneFor(proposal: MemoryProposal): MrqLane {
  const meta = (proposal.metadata ?? {}) as Record<string, any>;
  const cognition = meta.belief_cognition ?? {};
  const kind = String(meta.proposal_kind ?? '').toLowerCase();
  const domain = String(cognition.domain ?? meta.domain ?? '').toUpperCase();
  const predicate = String(cognition.predicate ?? '').toLowerCase();
  if (CAREER_KINDS.has(kind) || CAREER_DOMAINS.has(domain) || CAREER_PREDICATES.has(predicate)) {
    return 'career';
  }
  if (proposal.risk_level === 'HIGH' || (proposal.affected_claim_ids?.length ?? 0) > 0) {
    return 'high-impact';
  }
  if (PEOPLE_KINDS.has(kind) || PEOPLE_DOMAINS.has(domain)) return 'people';
  return 'other';
}

const LANE_RANK: Record<MrqLane, number> = { career: 0, 'high-impact': 1, people: 2, other: 3 };
const RISK_RANK = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;

/** Lane, then risk, then oldest first (queue fairness), then id for stability. */
export function compareMrqProposals(a: MemoryProposal, b: MemoryProposal): number {
  return (
    LANE_RANK[mrqLaneFor(a)] - LANE_RANK[mrqLaneFor(b)] ||
    RISK_RANK[a.risk_level] - RISK_RANK[b.risk_level] ||
    String(a.created_at).localeCompare(String(b.created_at)) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Bulk-approve safety: only low-impact, non-sensitive proposals that do not
 * change existing beliefs may ride a group approval. Everything else needs
 * its own explicit tap.
 */
export function isBulkSafeProposal(proposal: MemoryProposal): boolean {
  const meta = (proposal.metadata ?? {}) as Record<string, any>;
  return (
    proposal.risk_level === 'LOW' &&
    (proposal.affected_claim_ids?.length ?? 0) === 0 &&
    (!meta.sensitivity || meta.sensitivity === 'NORMAL')
  );
}

export function mrqLaneCounts(proposals: MemoryProposal[]): Record<MrqLane, number> {
  const counts: Record<MrqLane, number> = { career: 0, 'high-impact': 0, people: 0, other: 0 };
  for (const proposal of proposals) counts[mrqLaneFor(proposal)] += 1;
  return counts;
}
