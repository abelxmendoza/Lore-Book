/**
 * Project display status — current canon wins over a stored `active` flag.
 *
 * A career project minted from a job start ("new job at X") must not keep
 * presenting as active after that employment ended. Generic rules:
 *  - An ended_at in the past means completed, whatever status says.
 *  - A career-type project naming a company whose documented employment
 *    has ended (and which is not a current employer) means completed.
 *  - Explicit user-set terminal statuses are never overridden upward.
 * Display-only: stored rows are not mutated on read.
 */

export type EmploymentEvidence = {
  company: string;
  isCurrent?: boolean;
  endDate?: string | null;
};

export type ProjectStatusInput = {
  name: string;
  type?: string | null;
  status?: string | null;
  description?: string | null;
  ended_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

const TERMINAL_STATUSES = new Set(['completed', 'abandoned', 'archived', 'cancelled', 'canceled']);

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function mentionsCompany(project: ProjectStatusInput, company: string): boolean {
  const needle = norm(company);
  if (needle.length < 3) return false;
  const haystack = norm(`${project.name} ${project.description ?? ''}`);
  return haystack.includes(needle);
}

export function deriveProjectDisplayStatus(
  project: ProjectStatusInput,
  employment: EmploymentEvidence[] = [],
  nowMs: number = Date.now(),
): { status: string; basis: 'stored' | 'ended_at' | 'employment_ended' } {
  const stored = norm(project.status) || 'active';
  if (TERMINAL_STATUSES.has(stored)) return { status: stored, basis: 'stored' };

  if (project.ended_at) {
    const endedMs = Date.parse(project.ended_at);
    if (Number.isFinite(endedMs) && endedMs < nowMs) {
      return { status: 'completed', basis: 'ended_at' };
    }
  }

  const isCareerProject =
    norm(project.type) === 'career'
    || /\b(new job|job at|working at|role at|started at)\b/i.test(project.name);
  if (isCareerProject && employment.length > 0) {
    const currentCompanies = new Set(
      employment.filter((e) => e.isCurrent && !e.endDate).map((e) => norm(e.company)),
    );
    const endedMatch = employment.find((e) =>
      !e.isCurrent
      && Boolean(e.endDate)
      && !currentCompanies.has(norm(e.company))
      && mentionsCompany(project, e.company));
    if (endedMatch) return { status: 'completed', basis: 'employment_ended' };
  }

  return { status: stored, basis: 'stored' };
}
