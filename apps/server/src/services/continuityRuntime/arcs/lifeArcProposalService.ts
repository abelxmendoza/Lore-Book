import { createHash } from 'node:crypto';

import { logger } from '../../../logger';
import {
  extractLoreEntityRefsFromMetadata,
  extractLoreSourcesFromMetadata,
  intakeChannelFromSourceType,
  type LoreEntityRef,
  type LoreIntakeChannel,
  type LoreSourceRef,
} from '@lorebook/api-contracts';
import {
  stitchedTimelineService,
  type StitchedTimelineItem,
} from '../../chronologyV2/stitchedTimelineService';
import type { JournalBackfillSummary } from '../../conversationCentered/journalBackfillService';
import { isSupabaseConfigured, supabaseAdmin } from '../../supabaseClient';

import { arcService, type ArcTrack, type ArcType, type LifeArc } from './arcService';
import { lifeArcBarEligibility, type LifeArcSuppressionReason } from './lifeArcEligibility';

const DAY_MS = 86_400_000;
const MAX_CLUSTER_GAP_DAYS = 180;
const IMPORT_CLUSTER_GAP_DAYS = 730;
const MIN_EVIDENCE = 2;
const IMPORT_MIN_EVIDENCE = 1;
const MIN_ITEM_CONFIDENCE = 0.4;
const IMPORT_MIN_ITEM_CONFIDENCE = 0.35;
const MIN_CLUSTER_SPAN_DAYS = 2;
const IMPORT_MIN_CLUSTER_SPAN_DAYS = 1;

const IMPORT_SOURCE_TYPES = new Set(['chatgpt_export', 'chatgpt_memory_handoff']);

function isImportTaggedTimelineItem(item: StitchedTimelineItem): boolean {
  const sourceType = item.sourceType ?? item.sourceKind;
  if (IMPORT_SOURCE_TYPES.has(sourceType)) return true;
  const metadata = (item.metadata ?? {}) as Record<string, unknown>;
  const source = metadata.source;
  if (source === 'chatgpt_export' || source === 'chatgpt_memory_handoff') return true;
  return intakeChannelFromSourceType(sourceType) === 'external_conversation';
}

export type LifeArcProposalEvidence = {
  sourceKind: StitchedTimelineItem['sourceKind'];
  sourceId: string;
  sourceIds: string[];
  title: string;
  occurredAt: string;
  confidence: number;
  sourceType: string;
  intakeChannel: LoreIntakeChannel;
  sources: LoreSourceRef[];
  entities: LoreEntityRef[];
};

export type LifeArcProposalDraft = {
  fingerprint: string;
  title: string;
  arc_type: Exclude<ArcType, 'occasion'>;
  track: ArcTrack;
  start_date: string;
  end_date: string;
  confidence: number;
  explanation: string;
  source_record_ids: string[];
  evidence: LifeArcProposalEvidence[];
  metadata: Record<string, unknown>;
};

export type LifeArcProposal = LifeArcProposalDraft & {
  id: string;
  user_id: string;
  status: 'pending' | 'created' | 'merged' | 'dismissed';
  created_arc_id: string | null;
  merged_into_arc_id: string | null;
  decision_reason: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LifeArcProposalAudit = {
  canonicalItems: number;
  datedItems: number;
  eligibleItems: number;
  unresolvedItems: number;
  existingArcs: number;
  drawableArcs: number;
  suppressedArcs: Partial<Record<LifeArcSuppressionReason, number>>;
  proposedArcs: number;
  entityProposedArcs: number;
  futureGoalProposals: number;
  dataErrors: Array<{ source: string; message: string }>;
};

type DatedEvidence = LifeArcProposalEvidence & {
  dateMs: number;
  track: ArcTrack;
  importTagged: boolean;
};

const TRACK_TITLES: Record<ArcTrack, string> = {
  career: 'Career chapter',
  romance: 'Love and dating chapter',
  relationships: 'Relationships chapter',
  creative: 'Creative chapter',
  health: 'Health chapter',
  inner: 'Inner life chapter',
  mixed: 'Life chapter',
  custom: 'Life chapter',
};

function textTrack(item: StitchedTimelineItem): ArcTrack {
  const explicit = item.timelineTrack?.toLowerCase();
  if (explicit && ['career', 'romance', 'relationships', 'creative', 'health', 'inner', 'mixed', 'custom'].includes(explicit)) {
    return explicit as ArcTrack;
  }
  const text = `${item.title} ${item.body} ${(item.tags ?? []).join(' ')}`.toLowerCase();
  if (/\b(job|work|career|company|interview|hired|project|business|school|college|university)\b/.test(text)) return 'career';
  if (/\b(date|dating|romance|romantic|girlfriend|boyfriend|partner|breakup|engaged|married)\b/.test(text)) return 'romance';
  if (/\b(friend|family|mother|father|sister|brother|community|relationship)\b/.test(text)) return 'relationships';
  if (/\b(write|writing|music|art|design|photo|creative|paint|draw)\b/.test(text)) return 'creative';
  if (/\b(health|doctor|hospital|therapy|gym|workout|running|injury|recovery)\b/.test(text)) return 'health';
  return 'inner';
}

function evidenceProvenance(item: StitchedTimelineItem): Pick<
  LifeArcProposalEvidence,
  'sourceType' | 'intakeChannel' | 'sources' | 'entities'
> {
  const metadata = (item.metadata ?? {}) as Record<string, unknown>;
  const sourceType = item.sourceType ?? item.sourceKind;
  return {
    sourceType,
    intakeChannel: intakeChannelFromSourceType(sourceType),
    sources: extractLoreSourcesFromMetadata(metadata, {
      sourceType,
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
    }),
    entities: extractLoreEntityRefsFromMetadata(metadata),
  };
}

function arcTypeForTrack(track: ArcTrack): Exclude<ArcType, 'occasion'> {
  if (track === 'career') return 'work';
  if (track === 'creative' || track === 'health') return 'skill';
  return 'life_era';
}

export const PROPOSAL_PRESENT_REACHING_DAYS = 45;

/**
 * Lifecycle for an arc materialized from a proposal. A cluster whose latest
 * evidence reaches the present is an ongoing chapter, not a closed one:
 * persist it active with an open end so it draws start -> today and appears
 * in "Active now" instead of ending at its last evidence date.
 */
export function proposalArcLifecycle(
  proposal: Pick<LifeArcProposalDraft, 'end_date'>,
  now: Date = new Date(),
): { is_active: boolean; end_date: string | null } {
  const end = new Date(proposal.end_date).getTime();
  // A future-dated goal is not ongoing yet: keep its end date, never open it
  // into a present bar the canvas cannot honestly draw.
  const presentReaching =
    Number.isFinite(end) &&
    end <= now.getTime() + 14 * DAY_MS &&
    now.getTime() - end <= PROPOSAL_PRESENT_REACHING_DAYS * DAY_MS;
  return presentReaching
    ? { is_active: true, end_date: null }
    : { is_active: false, end_date: proposal.end_date };
}

/** Pure merge patch — promote multi-day occasions so they can render as bars. */
export function buildMergeUpdatePatch(
  target: Pick<LifeArc, 'arc_type' | 'track' | 'start_date' | 'end_date' | 'confidence' | 'metadata'> &
    Partial<Pick<LifeArc, 'is_active'>>,
  proposal: Pick<LifeArcProposalDraft, 'arc_type' | 'track' | 'start_date' | 'end_date' | 'confidence' | 'source_record_ids' | 'fingerprint'>,
  now: Date = new Date(),
): Partial<LifeArc> {
  const startDate = [target.start_date, proposal.start_date].filter(Boolean).sort()[0] ?? proposal.start_date;
  const endDate = [target.end_date, proposal.end_date].filter(Boolean).sort().at(-1) ?? proposal.end_date;
  const priorSourceIds = Array.isArray((target.metadata as { source_record_ids?: unknown }).source_record_ids)
    ? ((target.metadata as { source_record_ids: unknown[] }).source_record_ids.filter((id): id is string => typeof id === 'string'))
    : [];
  const spanDays = Math.round(
    (new Date(endDate).getTime() - new Date(startDate).getTime()) / DAY_MS,
  );
  const promoteOccasion = target.arc_type === 'occasion' && Number.isFinite(spanDays) && spanDays >= 2;
  const metadata: Record<string, unknown> = {
    ...target.metadata,
    source_record_ids: [...new Set([...priorSourceIds, ...proposal.source_record_ids])],
    merged_proposal_fingerprints: [
      ...new Set([
        ...(Array.isArray(target.metadata.merged_proposal_fingerprints)
          ? target.metadata.merged_proposal_fingerprints.filter((value): value is string => typeof value === 'string')
          : []),
        proposal.fingerprint,
      ]),
    ],
  };
  if (promoteOccasion) {
    delete metadata.occasion_key;
    delete metadata.occasion_day;
    metadata.promoted_from_occasion = true;
  }
  const lifecycle = proposalArcLifecycle(proposal, now);
  return {
    start_date: startDate,
    // Present-reaching evidence reopens the merged arc as ongoing; an
    // already-active target stays active and open-ended.
    end_date: lifecycle.is_active || target.is_active ? null : endDate,
    is_active: lifecycle.is_active || target.is_active === true,
    confidence: Math.max(target.confidence, proposal.confidence),
    ...(promoteOccasion
      ? { arc_type: proposal.arc_type, track: proposal.track }
      : {}),
    metadata,
  };
}

function proposalFingerprint(track: ArcTrack, evidence: LifeArcProposalEvidence[]): string {
  const stableIds = evidence
    .flatMap((item) => item.sourceIds.map((id) => `${item.sourceKind}:${id}`))
    .sort();
  return createHash('sha256').update(`${track}|${stableIds.join('|')}`).digest('hex');
}

function asDateOnly(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function proposalTitle(track: ArcTrack, startMs: number, endMs: number): string {
  const startYear = new Date(startMs).getUTCFullYear();
  const endYear = new Date(endMs).getUTCFullYear();
  const years = startYear === endYear ? String(startYear) : `${startYear}–${endYear}`;
  return `${TRACK_TITLES[track]} · ${years}`;
}

function datedEvidenceFromItems(items: StitchedTimelineItem[]): Array<DatedEvidence & { item: StitchedTimelineItem }> {
  return items.flatMap((item) => {
    const occurredAt = item.occurredAt ?? item.temporalProjection?.occurredStart ?? null;
    if (!occurredAt || item.occurrenceStatus === 'unresolved' || item.projectionRole === 'unresolved') return [];
    const dateMs = new Date(occurredAt).getTime();
    if (!Number.isFinite(dateMs)) return [];
    const importTagged = isImportTaggedTimelineItem(item);
    const confidence = Math.max(0, Math.min(1, Number(item.timeConfidence ?? item.confidence ?? 0.5)));
    const minConfidence = importTagged ? IMPORT_MIN_ITEM_CONFIDENCE : MIN_ITEM_CONFIDENCE;
    if (confidence < minConfidence) return [];
    return [{
      sourceKind: item.sourceKind,
      sourceId: item.sourceId,
      sourceIds: [...new Set(item.sourceIds.length ? item.sourceIds : [item.sourceId])],
      title: item.title,
      occurredAt,
      confidence,
      dateMs,
      track: textTrack(item),
      importTagged,
      item,
      ...evidenceProvenance(item),
    }];
  });
}

export function buildArcProposalsFromItems(items: StitchedTimelineItem[]): LifeArcProposalDraft[] {
  const dated = datedEvidenceFromItems(items);

  const proposals: LifeArcProposalDraft[] = [];
  for (const track of ['career', 'romance', 'relationships', 'creative', 'health', 'inner'] as ArcTrack[]) {
    const trackItems = dated.filter((item) => item.track === track).sort((a, b) => a.dateMs - b.dateMs);
    const clusters: DatedEvidence[][] = [];
    for (const item of trackItems) {
      const current = clusters.at(-1);
      const previous = current?.at(-1);
      const gapLimit = item.importTagged || previous?.importTagged
        ? IMPORT_CLUSTER_GAP_DAYS
        : MAX_CLUSTER_GAP_DAYS;
      if (!current || !previous || (item.dateMs - previous.dateMs) / DAY_MS > gapLimit) {
        clusters.push([item]);
      } else {
        current.push(item);
      }
    }

    for (const cluster of clusters) {
      const importCluster = cluster.some((item) => item.importTagged);
      const minEvidence = importCluster ? IMPORT_MIN_EVIDENCE : MIN_EVIDENCE;
      if (cluster.length < minEvidence) continue;
      const startMs = cluster[0].dateMs;
      const endMs = cluster.at(-1)!.dateMs;
      const minSpanDays = importCluster ? IMPORT_MIN_CLUSTER_SPAN_DAYS : MIN_CLUSTER_SPAN_DAYS;
      if (Math.round((endMs - startMs) / DAY_MS) < minSpanDays) continue;
      const evidence = cluster.map(({ dateMs: _dateMs, track: _track, importTagged: _importTagged, item: _item, ...item }) => item);
      const confidence = Number((evidence.reduce((sum, item) => sum + item.confidence, 0) / evidence.length).toFixed(3));
      const startDate = asDateOnly(startMs);
      const endDate = asDateOnly(endMs);
      proposals.push({
        fingerprint: proposalFingerprint(track, evidence),
        title: proposalTitle(track, startMs, endMs),
        arc_type: arcTypeForTrack(track),
        track,
        start_date: startDate,
        end_date: endDate,
        confidence,
        explanation: `${evidence.length} dated moment${evidence.length === 1 ? '' : 's'} in the ${TRACK_TITLES[track].toLowerCase()} connect across ${startDate} to ${endDate}.`,
        source_record_ids: [...new Set(evidence.flatMap((item) => item.sourceIds.map((id) => `${item.sourceKind}:${id}`)))],
        evidence,
        metadata: {
          detector: 'canonical_stitched_chronology',
          evidence_count: evidence.length,
          ...(importCluster ? { import_tagged: true } : {}),
        },
      });
    }
  }
  return proposals;
}

export type EntityArcSeedKind = 'organization' | 'project' | 'goal';

export type EntityArcSeed = {
  kind: EntityArcSeedKind;
  id: string;
  name: string;
  /** Organization type / project type, when known — drives track inference. */
  subtype?: string | null;
  status?: string | null;
  /** Goal target date (metadata), ISO date — future goals stay proposals, never fake bars. */
  targetDate?: string | null;
  /** Project started_at, when recorded. */
  startedAt?: string | null;
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function seedTrack(seed: EntityArcSeed, evidence: DatedEvidence[]): ArcTrack {
  if (seed.kind === 'goal') return 'inner';
  const subtype = (seed.subtype ?? '').toLowerCase();
  if (/school|university|college|education/.test(subtype)) return 'career';
  if (/family|community|social|club/.test(subtype)) return 'relationships';
  if (seed.kind === 'organization') return 'career';
  // Projects: majority track of their evidence, creative as the default home.
  const counts = new Map<ArcTrack, number>();
  for (const item of evidence) counts.set(item.track, (counts.get(item.track) ?? 0) + 1);
  let best: ArcTrack = 'creative';
  let bestCount = 0;
  for (const [track, count] of counts) {
    if (count > bestCount) { best = track; bestCount = count; }
  }
  return best;
}

function evidenceMatchesSeed(
  entry: DatedEvidence & { item: StitchedTimelineItem },
  seed: EntityArcSeed,
  namePattern: RegExp | null,
): boolean {
  if (entry.entities.some((ref) => ref.id === seed.id)) return true;
  const attributions = entry.item.organizationAttributions ?? [];
  if (attributions.some((a) => a.organizationId === seed.id)) return true;
  if (namePattern) {
    if (attributions.some((a) => a.organizationName && namePattern.test(a.organizationName))) return true;
    if (namePattern.test(`${entry.item.title} ${entry.item.body}`)) return true;
  }
  return false;
}

/**
 * Entity-anchored suggestions: one named era per organization / project /
 * goal with dated evidence, alongside (not instead of) track clusters.
 * A single present-reaching dated moment is enough — "started at <Org>"
 * filed today is an era beginning, and proposalArcLifecycle opens it to
 * today. A single old moment is not: it would materialize as a suppressed
 * single-day dot wearing an era title.
 *
 * Future goals (target date or evidence beyond the canvas horizon) produce
 * a proposal flagged metadata.future_goal. It stays pending and labelled;
 * it is never auto-created and never drawn as a past/present bar.
 */
export function buildEntityArcProposalsFromItems(
  items: StitchedTimelineItem[],
  seeds: EntityArcSeed[],
  now: Date = new Date(),
): LifeArcProposalDraft[] {
  const dated = datedEvidenceFromItems(items);
  const proposals: LifeArcProposalDraft[] = [];
  const seenNames = new Set<string>();

  for (const seed of seeds) {
    const name = seed.name.trim();
    if (name.length < 3) continue;
    const nameKey = `${seed.kind}:${name.toLowerCase()}`;
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    if (seed.status && /abandoned|archived|deleted/i.test(seed.status)) continue;

    // Lookarounds, not \b: names ending in punctuation ("Acme, Inc.",
    // "Acme (US)") have no word boundary after the final character, so
    // \b anchors made them unmatchable in timeline text.
    const namePattern = new RegExp(`(?<![\\w])${escapeRegExp(name)}(?![\\w])`, 'i');
    const matched = dated
      .filter((entry) => evidenceMatchesSeed(entry, seed, namePattern))
      .sort((a, b) => a.dateMs - b.dateMs);

    const targetMs = seed.targetDate ? new Date(seed.targetDate).getTime() : NaN;
    const hasFutureTarget = Number.isFinite(targetMs) && targetMs > now.getTime() + 14 * DAY_MS;
    const startedMs = seed.startedAt ? new Date(seed.startedAt).getTime() : NaN;

    if (matched.length === 0 && !hasFutureTarget) continue;

    const evidenceMs = matched.map((entry) => entry.dateMs);
    const startMs = Math.min(
      ...(evidenceMs.length ? evidenceMs : [targetMs]),
      ...(Number.isFinite(startedMs) ? [startedMs] : []),
    );
    const lastEvidenceMs = evidenceMs.length ? Math.max(...evidenceMs) : startMs;
    const presentReaching = now.getTime() - lastEvidenceMs <= PROPOSAL_PRESENT_REACHING_DAYS * DAY_MS
      && lastEvidenceMs <= now.getTime() + 14 * DAY_MS;
    const futureGoal = seed.kind === 'goal' && (hasFutureTarget || startMs > now.getTime() + 14 * DAY_MS);
    const spanDays = Math.round((lastEvidenceMs - startMs) / DAY_MS);

    if (!futureGoal && matched.length < 2 && !presentReaching) continue;
    if (!futureGoal && matched.length >= 2 && spanDays < MIN_CLUSTER_SPAN_DAYS && !presentReaching) continue;

    const endMs = futureGoal && hasFutureTarget ? targetMs : lastEvidenceMs;
    const track = seedTrack(seed, matched);
    const evidence = matched.map(({ dateMs: _d, track: _t, importTagged: _i, item: _item, ...item }) => item);
    const confidence = evidence.length
      ? Number((evidence.reduce((sum, item) => sum + item.confidence, 0) / evidence.length).toFixed(3))
      : 0.5;
    const startDate = asDateOnly(startMs);
    const endDate = asDateOnly(Math.max(endMs, startMs));
    const title = seed.kind === 'goal' ? name : `${name} era`;
    proposals.push({
      fingerprint: createHash('sha256')
        .update(`entity|${seed.kind}|${seed.id}|${evidence.flatMap((item) => item.sourceIds.map((id) => `${item.sourceKind}:${id}`)).sort().join('|')}|${futureGoal ? endDate : ''}`)
        .digest('hex'),
      title,
      arc_type: seed.kind === 'goal' ? 'life_era' : arcTypeForTrack(track),
      track,
      start_date: startDate,
      end_date: endDate,
      confidence,
      explanation: futureGoal
        ? `Future goal${hasFutureTarget ? ` targeted for ${endDate}` : ''} — kept as a labelled suggestion until its time comes, not drawn as a bar yet.`
        : `${evidence.length} dated moment${evidence.length === 1 ? '' : 's'} mention${evidence.length === 1 ? 's' : ''} ${name} across ${startDate} to ${endDate}.`,
      source_record_ids: [...new Set(evidence.flatMap((item) => item.sourceIds.map((id) => `${item.sourceKind}:${id}`)))],
      evidence,
      metadata: {
        detector: 'entity_anchored',
        entity_kind: seed.kind,
        entity_id: seed.id,
        entity_name: name,
        evidence_count: evidence.length,
        ...(futureGoal ? { future_goal: true, not_drawable_until: endDate } : {}),
        ...(presentReaching && !futureGoal ? { present_reaching: true } : {}),
      },
    });
  }
  return proposals;
}

/**
 * Entity eras win over anonymous track chapters covering the same evidence:
 * drop a cluster draft whose evidence is a subset of an entity draft's and
 * whose span overlaps it. Clusters with evidence beyond the entity era stay.
 */
export function dedupeClusterDraftsAgainstEntityDrafts(
  clusterDrafts: LifeArcProposalDraft[],
  entityDrafts: LifeArcProposalDraft[],
): LifeArcProposalDraft[] {
  if (entityDrafts.length === 0) return clusterDrafts;
  return clusterDrafts.filter((cluster) => {
    const clusterIds = new Set(cluster.source_record_ids);
    return !entityDrafts.some((entity) => {
      if (entity.metadata.future_goal) return false;
      const entityIds = new Set(entity.source_record_ids);
      const subset = [...clusterIds].every((id) => entityIds.has(id));
      if (!subset) return false;
      return cluster.start_date <= entity.end_date && entity.start_date <= cluster.end_date;
    });
  });
}


export const AUTO_CREATE_MIN_CONFIDENCE = 0.75;
export const AUTO_CREATE_MIN_SPAN_DAYS = 14;
export const AUTO_CREATE_MIN_EVIDENCE = 2;
export const AUTO_CREATE_STRONG_EVIDENCE = 3;

function proposalSpanDays(proposal: Pick<LifeArcProposalDraft, 'start_date' | 'end_date'>): number {
  const start = new Date(proposal.start_date).getTime();
  const end = new Date(proposal.end_date).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / DAY_MS);
}

/** High-signal proposals safe to materialize without per-card review. */
export function proposalReadyForAutoCreate(
  proposal: Pick<LifeArcProposalDraft, 'confidence' | 'start_date' | 'end_date' | 'evidence'> &
    Partial<Pick<LifeArcProposalDraft, 'metadata'>>,
): boolean {
  // Future goals are labelled suggestions, never auto-materialized bars.
  if (proposal.metadata?.future_goal) return false;
  if (proposal.confidence < AUTO_CREATE_MIN_CONFIDENCE) return false;
  if (proposal.evidence.length < AUTO_CREATE_MIN_EVIDENCE) return false;
  const spanDays = proposalSpanDays(proposal);
  if (spanDays < 2) return false;
  if (spanDays < AUTO_CREATE_MIN_SPAN_DAYS && proposal.evidence.length < AUTO_CREATE_STRONG_EVIDENCE) {
    return false;
  }
  return true;
}

/**
 * Overlap guard for auto-create: does an existing arc on the same track
 * already cover the proposal's span? Open-ended arcs (end_date null) and
 * active arcs run start → today, matching how swimlane bars draw them —
 * treating them as ending on their start date let duplicate arcs
 * auto-create on top of a still-running chapter.
 */
export function overlapsExistingArc(
  proposal: Pick<LifeArcProposalDraft, 'track' | 'start_date' | 'end_date'>,
  existing: LifeArc[],
  now: number = Date.now(),
): boolean {
  const start = new Date(proposal.start_date).getTime();
  const end = new Date(proposal.end_date).getTime();
  return existing.some((arc) => {
    if (arc.track !== proposal.track || arc.arc_type === 'occasion') return false;
    if (!arc.start_date) return false;
    const arcStart = new Date(arc.start_date).getTime();
    const arcEnd = !arc.end_date || arc.is_active ? now : new Date(arc.end_date).getTime();
    return start <= arcEnd && arcStart <= end;
  });
}

export function proposalMatchesPriorDecision(
  draft: LifeArcProposalDraft,
  prior: Pick<LifeArcProposal, 'track' | 'start_date' | 'end_date' | 'source_record_ids' | 'status'>,
): boolean {
  if (prior.status === 'pending' || prior.track !== draft.track) return false;
  const draftStart = new Date(draft.start_date).getTime();
  const draftEnd = new Date(draft.end_date).getTime();
  const priorStart = new Date(prior.start_date).getTime();
  const priorEnd = new Date(prior.end_date).getTime();
  const datesOverlap = draftStart <= priorEnd && priorStart <= draftEnd;
  if (!datesOverlap) return false;
  const priorIds = new Set(prior.source_record_ids);
  return draft.source_record_ids.some((id) => priorIds.has(id));
}

function countSuppressed(arcs: LifeArc[]): Partial<Record<LifeArcSuppressionReason, number>> {
  const counts: Partial<Record<LifeArcSuppressionReason, number>> = {};
  for (const arc of arcs) {
    const result = lifeArcBarEligibility(arc);
    if (result.reason) counts[result.reason] = (counts[result.reason] ?? 0) + 1;
  }
  return counts;
}

async function loadEntityArcSeeds(userId: string): Promise<EntityArcSeed[]> {
  const [orgs, projects, goals] = await Promise.all([
    supabaseAdmin.from('organizations').select('id, name, type, status').eq('user_id', userId).limit(200),
    supabaseAdmin.from('projects').select('id, name, type, status, started_at').eq('user_id', userId).limit(200),
    supabaseAdmin.from('goals').select('id, title, status, metadata').eq('user_id', userId).neq('status', 'abandoned').limit(200),
  ]);
  const seeds: EntityArcSeed[] = [];
  for (const row of orgs.data ?? []) {
    seeds.push({ kind: 'organization', id: row.id, name: row.name, subtype: row.type, status: row.status });
  }
  for (const row of projects.data ?? []) {
    seeds.push({ kind: 'project', id: row.id, name: row.name, subtype: row.type, status: row.status, startedAt: row.started_at });
  }
  for (const row of goals.data ?? []) {
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    const target = [metadata.target_date, metadata.targetDate, metadata.deadline, metadata.due_date]
      .find((value): value is string => typeof value === 'string' && Number.isFinite(new Date(value).getTime()));
    seeds.push({ kind: 'goal', id: row.id, name: row.title, status: row.status, targetDate: target ?? null });
  }
  return seeds;
}

export class LifeArcProposalService {
  async audit(userId: string): Promise<{ audit: LifeArcProposalAudit; drafts: LifeArcProposalDraft[] }> {
    const [timeline, arcs, seeds] = await Promise.all([
      stitchedTimelineService.getStitchedTimeline(userId, { scope_type: 'global' }),
      arcService.listForUser(userId),
      loadEntityArcSeeds(userId).catch((err) => {
        logger.warn({ err, userId }, 'Entity arc seed load failed; track clusters only');
        return [] as EntityArcSeed[];
      }),
    ]);
    const existingTitles = arcs
      .filter((arc) => arc.arc_type !== 'occasion')
      .map((arc) => (arc.title ?? '').toLowerCase());
    const entityDrafts = buildEntityArcProposalsFromItems(timeline.items, seeds)
      .filter((draft) => !existingTitles.some((title) => title.includes(String(draft.metadata.entity_name).toLowerCase())));
    const clusterDrafts = dedupeClusterDraftsAgainstEntityDrafts(
      buildArcProposalsFromItems(timeline.items),
      entityDrafts,
    );
    const drafts = [...entityDrafts, ...clusterDrafts];
    const datedItems = timeline.items.filter((item) => {
      const date = item.occurredAt ?? item.temporalProjection?.occurredStart;
      return Boolean(date && Number.isFinite(new Date(date).getTime()));
    }).length;
    const dataErrors = (timeline.data_errors ?? []).filter((error) => !(
      error.source === 'timeline_events'
      && /does not exist|schema cache|PGRST205/i.test(error.message)
    ));
    return {
      drafts,
      audit: {
        canonicalItems: timeline.items.length,
        datedItems,
        eligibleItems: drafts.reduce((sum, draft) => sum + draft.evidence.length, 0),
        unresolvedItems: timeline.unresolved_items?.length ?? 0,
        existingArcs: arcs.length,
        drawableArcs: arcs.filter((arc) => lifeArcBarEligibility(arc).drawable).length,
        suppressedArcs: countSuppressed(arcs),
        proposedArcs: drafts.length,
        entityProposedArcs: entityDrafts.length,
        futureGoalProposals: entityDrafts.filter((draft) => draft.metadata.future_goal).length,
        dataErrors,
      },
    };
  }

  async build(
    userId: string,
    persist: boolean,
    opts: { autoCreateReady?: boolean; backfillJournal?: boolean } = {},
  ): Promise<{
    audit: LifeArcProposalAudit;
    proposals: LifeArcProposal[] | LifeArcProposalDraft[];
    autoCreated?: LifeArc[];
    journalBackfill?: JournalBackfillSummary | { error: string };
  }> {
    // Persist builds first idempotently journal any stored EXPERIENCE /
    // DECISION / CLAIM units that never reached the journal, so the audit
    // and proposals below see that evidence in the same pass. Dry runs
    // never write. A backfill failure degrades to proposals-only.
    let journalBackfill: JournalBackfillSummary | { error: string } | undefined;
    // Auto-run only against a real database; explicit true forces it
    // (integration tests), explicit false disables it.
    const shouldBackfill =
      persist && (opts.backfillJournal === true || (opts.backfillJournal !== false && isSupabaseConfigured));
    if (shouldBackfill) {
      try {
        const { backfillJournalFromExtractedUnits } = await import(
          '../../conversationCentered/journalBackfillService'
        );
        journalBackfill = await backfillJournalFromExtractedUnits(userId);
      } catch (error) {
        logger.warn({ error, userId }, 'Journal backfill before life-arc build failed; continuing');
        journalBackfill = {
          error: error instanceof Error ? error.message : 'journal backfill failed',
        };
      }
    }
    const { audit, drafts } = await this.audit(userId);
    if (!persist) return { audit, proposals: drafts };
    // No fresh drafts this pass must not skip autoCreateReady — a caller
    // like scheduleLifeArcProposalRefresh asks for it specifically to
    // materialize already-pending proposals that satisfy the ready
    // threshold, independent of whether anything new was drafted this time.
    // Mirrors the `rows.length === 0` fast-path below.
    if (drafts.length === 0) {
      const pending = await this.list(userId, 'pending');
      const autoCreated = opts.autoCreateReady ? (await this.createReadyArcs(userId)).created : undefined;
      return { audit, proposals: pending, autoCreated, journalBackfill };
    }

    const prior = await this.list(userId);
    const reviewable = drafts.filter((draft) => !prior.some((row) => proposalMatchesPriorDecision(draft, row)));
    const rows = reviewable.map((draft) => ({ ...draft, user_id: userId, status: 'pending' }));
    if (rows.length === 0) {
      const pending = await this.list(userId, 'pending');
      const autoCreated = opts.autoCreateReady ? (await this.createReadyArcs(userId)).created : undefined;
      return { audit: { ...audit, proposedArcs: 0 }, proposals: pending, autoCreated, journalBackfill };
    }
    const { error } = await supabaseAdmin
      .from('life_arc_proposals')
      .upsert(rows, { onConflict: 'user_id,fingerprint', ignoreDuplicates: true });
    if (error) throw error;

    const autoCreated = opts.autoCreateReady ? (await this.createReadyArcs(userId)).created : undefined;
    return {
      audit: { ...audit, proposedArcs: reviewable.length },
      proposals: await this.list(userId, 'pending'),
      autoCreated,
      journalBackfill,
    };
  }

  async list(userId: string, status?: LifeArcProposal['status']): Promise<LifeArcProposal[]> {
    let query = supabaseAdmin.from('life_arc_proposals').select('*').eq('user_id', userId);
    if (status) query = query.eq('status', status);
    const { data, error } = await query.order('start_date', { ascending: true });
    if (error) throw error;
    return (data ?? []) as LifeArcProposal[];
  }

  async get(userId: string, proposalId: string): Promise<LifeArcProposal | null> {
    const { data, error } = await supabaseAdmin
      .from('life_arc_proposals')
      .select('*')
      .eq('user_id', userId)
      .eq('id', proposalId)
      .maybeSingle();
    if (error) throw error;
    return (data as LifeArcProposal | null) ?? null;
  }

  async updateDraft(userId: string, proposalId: string, patch: Partial<Pick<LifeArcProposalDraft, 'title' | 'track' | 'arc_type' | 'start_date' | 'end_date'>>): Promise<LifeArcProposal> {
    const { data, error } = await supabaseAdmin
      .from('life_arc_proposals')
      .update(patch)
      .eq('user_id', userId)
      .eq('id', proposalId)
      .eq('status', 'pending')
      .select('*')
      .single();
    if (error) throw error;
    return data as LifeArcProposal;
  }

  async createArc(userId: string, proposalId: string): Promise<{ proposal: LifeArcProposal; arc: LifeArc }> {
    const proposal = await this.requirePending(userId, proposalId);
    const arc = await this.createCanonicalArc(userId, proposal);
    await this.linkCanonicalEvidence(userId, arc.id, proposal);
    const decided = await this.decide(userId, proposalId, { status: 'created', created_arc_id: arc.id });
    return { proposal: decided, arc };
  }

  async createReadyArcs(userId: string): Promise<{ created: LifeArc[]; skipped: number }> {
    const pending = await this.list(userId, 'pending');
    const existing = await arcService.listForUser(userId);
    const created: LifeArc[] = [];
    let skipped = 0;

    for (const proposal of pending) {
      if (!proposalReadyForAutoCreate(proposal) || overlapsExistingArc(proposal, existing)) {
        skipped += 1;
        continue;
      }
      try {
        const result = await this.createArc(userId, proposal.id);
        created.push(result.arc);
        existing.push(result.arc);
      } catch (err) {
        logger.warn({ err, userId, proposalId: proposal.id }, 'lifeArcProposal auto-create skipped');
        skipped += 1;
      }
    }

    return { created, skipped };
  }

  private async linkCanonicalEvidence(userId: string, arcId: string, proposal: LifeArcProposal): Promise<void> {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    for (const item of proposal.evidence) {
      if (item.sourceKind === 'timeline_event' || !uuid.test(item.sourceId)) continue;
      const row = {
        user_id: userId,
        arc_id: arcId,
        resolved_event_id: item.sourceKind === 'resolved_event' ? item.sourceId : null,
        journal_entry_id: item.sourceKind === 'journal_entry' ? item.sourceId : null,
        user_presence: item.sourceKind === 'journal_entry' ? 'attended' : 'unknown',
        temporal_role: 'during',
        sort_time: item.occurredAt,
        importance_score: item.confidence,
        metadata: { proposal_fingerprint: proposal.fingerprint },
      };
      const { error } = await supabaseAdmin.from('arc_event_links').insert(row);
      if (error && error.code !== '23505') throw error;
    }
  }

  private async createCanonicalArc(userId: string, proposal: LifeArcProposal): Promise<LifeArc> {
    const existing = await this.findCanonicalArc(userId, proposal.fingerprint);
    if (existing) return existing;

    const metadata = {
      ...proposal.metadata,
      proposal_fingerprint: proposal.fingerprint,
      source_record_ids: proposal.source_record_ids,
    };
    const lifecycle = proposalArcLifecycle(proposal);
    const { data, error } = await supabaseAdmin
      .from('life_arcs')
      .insert({
        user_id: userId,
        title: proposal.title,
        arc_type: proposal.arc_type,
        track: proposal.track,
        start_date: proposal.start_date,
        end_date: lifecycle.end_date,
        is_active: lifecycle.is_active,
        confidence: proposal.confidence,
        summary: proposal.explanation,
        source: 'inferred',
        metadata,
      })
      .select('id')
      .single();
    if (error) {
      if (error.code === '23505') {
        const raced = await this.findCanonicalArc(userId, proposal.fingerprint);
        if (raced) return raced;
      }
      throw error;
    }
    const created = await arcService.getById(userId, data.id as string);
    if (!created) throw new Error('Created arc could not be reloaded');
    return created;
  }

  private async findCanonicalArc(userId: string, fingerprint: string): Promise<LifeArc | null> {
    const { data, error } = await supabaseAdmin
      .from('life_arcs')
      .select('id')
      .eq('user_id', userId)
      .contains('metadata', { proposal_fingerprint: fingerprint })
      .maybeSingle();
    if (error) throw error;
    if (!data?.id) return null;
    return arcService.getById(userId, data.id as string);
  }

  async merge(userId: string, proposalId: string, arcId: string): Promise<LifeArcProposal> {
    const proposal = await this.requirePending(userId, proposalId);
    const target = await arcService.getById(userId, arcId);
    if (!target) throw new Error('Target arc not found');
    await arcService.update(userId, target.id, buildMergeUpdatePatch(target, proposal));
    await this.linkCanonicalEvidence(userId, target.id, proposal);
    return this.decide(userId, proposalId, { status: 'merged', merged_into_arc_id: target.id });
  }

  async dismiss(userId: string, proposalId: string, reason?: string): Promise<LifeArcProposal> {
    await this.requirePending(userId, proposalId);
    return this.decide(userId, proposalId, { status: 'dismissed', decision_reason: reason ?? null });
  }

  private async requirePending(userId: string, proposalId: string): Promise<LifeArcProposal> {
    const proposal = await this.get(userId, proposalId);
    if (!proposal) throw new Error('Proposal not found');
    if (proposal.status !== 'pending') throw new Error(`Proposal already ${proposal.status}`);
    return proposal;
  }

  private async decide(
    userId: string,
    proposalId: string,
    patch: { status: LifeArcProposal['status']; created_arc_id?: string; merged_into_arc_id?: string; decision_reason?: string | null },
  ): Promise<LifeArcProposal> {
    const { data, error } = await supabaseAdmin
      .from('life_arc_proposals')
      .update({ ...patch, decided_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('id', proposalId)
      .eq('status', 'pending')
      .select('*')
      .single();
    if (error) {
      logger.error({ error, userId, proposalId }, 'lifeArcProposal decision failed');
      throw error;
    }
    return data as LifeArcProposal;
  }
}

export const lifeArcProposalService = new LifeArcProposalService();
