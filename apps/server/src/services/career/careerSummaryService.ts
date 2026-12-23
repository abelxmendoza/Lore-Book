/**
 * Career summary read model — aggregates resume parse, claims, skills, orgs, timeline.
 */
import { profileClaimsService } from '../profileClaims/profileClaimsService';
import { resumeParsingService } from '../profileClaims/resumeParsingService';
import { detectEmploymentGaps, normalizeResumeDate } from '../profileClaims/resumeLorePopulationService';
import type { ParsedResume, ResumeContact, ResumeEmployment } from '../profileClaims/resumeStructuredTypes';
import { skillService } from '../skills/skillService';
import { supabaseAdmin } from '../supabaseClient';
import { isReviewPending } from '../reviewableRecord';

export type CareerTimelineItem = {
  id: string;
  kind: 'employment' | 'education' | 'gap' | 'event';
  title: string;
  subtitle?: string;
  startDate: string | null;
  endDate: string | null;
  source: 'resume' | 'timeline' | 'inferred';
};

export type CareerSummary = {
  generatedAt: string;
  hasResumeData: boolean;
  currentRole: {
    title: string;
    company: string;
    startDate?: string | null;
    endDate?: string | null;
    /** 'marked-current': a document says Present/current. 'most-recent': no
     * document proves current; this is simply the latest-dated role and must
     * be labeled as such, never presented as the current job. */
    basis: 'marked-current' | 'most-recent';
    /** Upload date of the document this role came from (provenance). */
    sourceUploadedAt: string | null;
  } | null;
  contact: ResumeContact;
  employment: ResumeEmployment[];
  education: ParsedResume['education'];
  employmentGaps: ParsedResume['employmentGaps'];
  skills: Array<{ id: string; name: string; category: string; fromResume: boolean }>;
  employers: Array<{ id: string; name: string; status?: string }>;
  timeline: CareerTimelineItem[];
  stats: {
    jobCount: number;
    schoolCount: number;
    skillCount: number;
    employerCount: number;
    unverifiedClaims: number;
    resumeUploadCount: number;
    timelineEventCount: number;
  };
  latestResume: {
    documentId: string;
    fileId: string | null;
    fileName: string;
    uploadedAt: string;
  } | null;
};

function pickStructured(resume: { parsed_data: Record<string, unknown> }): ParsedResume | null {
  const structured = resume.parsed_data?.structured as ParsedResume | undefined;
  if (!structured) return null;
  return structured;
}

export type SourcedEmployment = ResumeEmployment & { sourceUploadedAt: string | null };

function roleDateKey(e: ResumeEmployment): string {
  return normalizeResumeDate(e.endDate) ?? normalizeResumeDate(e.startDate) ?? '0000';
}

/**
 * Current role across ALL uploaded documents, by date evidence — never
 * "first job on the most recently uploaded resume" (that presented a stale
 * historical role as current when an old resume was uploaded last).
 */
export function resolveCurrentRole(employment: SourcedEmployment[]): CareerSummary['currentRole'] {
  if (!employment.length) return null;
  const markedCurrent = employment
    .filter((e) => e.isCurrent && !normalizeResumeDate(e.endDate))
    .sort((a, b) => (normalizeResumeDate(b.startDate) ?? '').localeCompare(normalizeResumeDate(a.startDate) ?? ''));
  const picked = markedCurrent[0]
    ?? [...employment].sort((a, b) => roleDateKey(b).localeCompare(roleDateKey(a)))[0];
  return {
    title: picked.title,
    company: picked.company,
    startDate: picked.startDate ?? null,
    endDate: picked.endDate ?? null,
    basis: markedCurrent[0] ? 'marked-current' : 'most-recent',
    sourceUploadedAt: picked.sourceUploadedAt ?? null,
  };
}

/**
 * Merge employment across every resume; dedupe same title/company/start.
 *
 * When documents disagree about the same job, the most recently uploaded
 * document's evidence wins on end-date/current status: an older resume that
 * marked a job "current" must not overwrite a newer resume's end date for
 * that job (that resurfaced a former role as Current). Descriptive fields
 * the winning record omits (location/description) fall back to the older
 * record; status fields never do.
 */
export function mergeEmployment(
  resumes: Array<{ uploaded_at: string; parsed_data: Record<string, unknown> }>
): SourcedEmployment[] {
  const byKey = new Map<string, SourcedEmployment>();
  for (const resume of resumes) {
    const structured = pickStructured(resume);
    const uploadedAt = resume.uploaded_at ?? null;
    for (const job of structured?.employment ?? []) {
      const key = [job.title, job.company, normalizeResumeDate(job.startDate) ?? '']
        .join('|').toLowerCase().replace(/\s+/g, ' ');
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, { ...job, sourceUploadedAt: uploadedAt });
        continue;
      }
      const incoming = uploadedAt ?? '';
      const current = existing.sourceUploadedAt ?? '';
      // Newer document wins outright. Within one document, a record carrying
      // an end date is more specific than a bare "current" duplicate.
      const wins = incoming > current
        || (incoming === current && Boolean(job.endDate) && !existing.endDate);
      if (wins) {
        byKey.set(key, {
          ...job,
          location: job.location ?? existing.location,
          description: job.description ?? existing.description,
          sourceUploadedAt: uploadedAt,
        });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => roleDateKey(b).localeCompare(roleDateKey(a)));
}

/**
 * Honest display label for a derived current role, shared by every surface
 * that shows the user's occupation (home, Characters self-card, profile).
 * A role no document marks current is labeled most-recent-documented —
 * never presented as the current job, and never left as whatever stale
 * string an old extraction wrote into characters.role.
 */
export function formatCurrentRoleLabel(
  currentRole: CareerSummary['currentRole'],
): { label: string; basis: 'marked-current' | 'most-recent' } | null {
  if (!currentRole?.title?.trim()) return null;
  const role = currentRole.company?.trim()
    ? `${currentRole.title.trim()} at ${currentRole.company.trim()}`
    : currentRole.title.trim();
  return currentRole.basis === 'marked-current'
    ? { label: role, basis: 'marked-current' }
    : { label: `Most recent documented role: ${role}`, basis: 'most-recent' };
}

function buildTimeline(
  structured: ParsedResume | null,
  events: Array<{ id: string; title: string; start_time: string | null; end_time: string | null }>
): CareerTimelineItem[] {
  const items: CareerTimelineItem[] = [];

  if (structured) {
    for (const job of structured.employment) {
      items.push({
        id: `job-${job.company}-${job.title}`,
        kind: 'employment',
        title: job.title,
        subtitle: job.company,
        startDate: normalizeResumeDate(job.startDate),
        endDate: job.isCurrent ? null : normalizeResumeDate(job.endDate),
        source: 'resume',
      });
    }
    for (const edu of structured.education) {
      items.push({
        id: `edu-${edu.institution}`,
        kind: 'education',
        title: [edu.degree, edu.field].filter(Boolean).join(' in ') || 'Education',
        subtitle: edu.institution,
        startDate: normalizeResumeDate(edu.startDate),
        endDate: normalizeResumeDate(edu.endDate),
        source: 'resume',
      });
    }
    for (const gap of structured.employmentGaps ?? []) {
      items.push({
        id: `gap-${gap.startDate}`,
        kind: 'gap',
        title: 'Between jobs',
        subtitle: gap.label,
        startDate: gap.startDate,
        endDate: gap.endDate,
        source: 'inferred',
      });
    }
  }

  for (const ev of events) {
    items.push({
      id: ev.id,
      kind: 'event',
      title: ev.title,
      startDate: ev.start_time?.split('T')[0] ?? null,
      endDate: ev.end_time?.split('T')[0] ?? null,
      source: 'timeline',
    });
  }

  return items.sort((a, b) => {
    const da = a.startDate ?? '0000';
    const db = b.startDate ?? '0000';
    return db.localeCompare(da);
  });
}

class CareerSummaryService {
  async getSummary(userId: string): Promise<CareerSummary> {
    const [resumes, claims, skills, orgsResult, eventsResult] = await Promise.all([
      resumeParsingService.getResumeDocuments(userId).catch(() => []),
      profileClaimsService.getClaims(userId, { source: 'resume' }).catch(() => []),
      skillService.getSkills(userId, { active_only: true, displayable_only: true }).catch(() => []),
      supabaseAdmin
        .from('organizations')
        .select('id, name, status, metadata')
        .eq('user_id', userId)
        .in('type', ['company', 'other'])
        .order('updated_at', { ascending: false })
        .limit(20)
        .then((r) => r.data ?? [])
        .catch(() => []),
      supabaseAdmin
        .from('resolved_events')
        .select('id, title, start_time, end_time, tags, metadata')
        .eq('user_id', userId)
        .contains('tags', ['resume'])
        .order('start_time', { ascending: false })
        .limit(30)
        .then((r) => (r.data ?? []).filter((event) => !isReviewPending(event.metadata)))
        .catch(() => []),
    ]);

    const latestResume = resumes[0] ?? null;
    let structured = latestResume ? pickStructured(latestResume) : null;
    const mergedEmployment = mergeEmployment(resumes);

    if (structured && (!structured.employmentGaps?.length) && structured.employment.length > 1) {
      structured = {
        ...structured,
        employmentGaps: detectEmploymentGaps(structured.employment),
      };
    }

    const resumeSkillNames = new Set((structured?.skills ?? []).map((s) => s.toLowerCase()));
    const resumeFileId = latestResume
      ? (latestResume.parsed_data as { source_file_id?: string })?.source_file_id ?? null
      : null;

    const unverifiedClaims = claims.filter(
      (c) => !c.user_confirmed && c.verified_status === 'unverified'
    ).length;

    const visibleOrganizations = (orgsResult ?? []).filter((organization) => !isReviewPending(organization.metadata));
    const employersFromResume = visibleOrganizations.filter(
      (o) => (o.metadata as Record<string, unknown>)?.source_file_id || (o.metadata as Record<string, unknown>)?.provenance === 'resume_lore_population'
    );

    return {
      generatedAt: new Date().toISOString(),
      hasResumeData: mergedEmployment.length > 0,
      currentRole: resolveCurrentRole(mergedEmployment),
      contact: structured?.contact ?? {},
      employment: mergedEmployment,
      education: structured?.education ?? [],
      employmentGaps: structured?.employmentGaps ?? [],
      skills: skills.slice(0, 25).map((s) => ({
        id: s.id,
        name: s.skill_name,
        category: s.skill_category,
        fromResume:
          resumeSkillNames.has(s.skill_name.toLowerCase()) ||
          Boolean((s.metadata as Record<string, unknown>)?.provenance === 'resume_lore_population'),
      })),
      employers: (employersFromResume.length ? employersFromResume : visibleOrganizations)
        .slice(0, 10)
        .map((o) => ({ id: o.id, name: o.name, status: o.status })),
      timeline: buildTimeline(structured, eventsResult ?? []),
      stats: {
        jobCount: mergedEmployment.length,
        schoolCount: structured?.education?.length ?? 0,
        skillCount: skills.length,
        employerCount: visibleOrganizations.length,
        unverifiedClaims,
        resumeUploadCount: resumes.length,
        timelineEventCount: eventsResult?.length ?? 0,
      },
      latestResume: latestResume
        ? {
            documentId: latestResume.id,
            fileId: resumeFileId,
            fileName: latestResume.file_name,
            uploadedAt: latestResume.uploaded_at,
          }
        : null,
    };
  }
}

export const careerSummaryService = new CareerSummaryService();
