import { logger } from '../../logger';
import { normalizeNameKey } from '../../utils/nameNormalization';
import {
  stitchedTimelineService,
  type StitchedTimelineItem,
} from '../chronologyV2/stitchedTimelineService';
import { searchEntities, validateEntityOwnership } from '../search/entitySearchService';
import type {
  EntitySearchMatchKind,
  EntitySearchResult,
  EntitySearchType,
} from '../search/entitySearchTypes';
import { supabaseAdmin } from '../supabaseClient';
import { isSoftArchived } from '../reviewableRecord';
import {
  classifyPersonAttribution,
  classifyPlaceAttribution,
} from '../attribution/eventEntityAttribution';

import {
  loadThreadTimelineEvidence,
  reconcileProvisionalTimelineItems,
} from './threadTimelineEvidence';

export type SubjectTimelineMode =
  | 'SUBJECT_TIMELINE'
  | 'EMPLOYMENT_TIMELINE'
  | 'RELATIONSHIP_TIMELINE'
  | 'PROJECT_TIMELINE'
  | 'PLACE_TIMELINE'
  | 'DATE_TIMELINE'
  | 'EVIDENCE_SEARCH';

export type SubjectTimelinePhase =
  | 'prelude'
  | 'beginning'
  | 'active_period'
  | 'turning_point'
  | 'transition'
  | 'aftermath'
  | 'related_context';

export type SubjectRelation =
  | 'DIRECT_PERIOD'
  | 'DIRECT_EVENT'
  | 'DIRECT_WORK_ACTIVITY'
  | 'PREPARATION'
  | 'TRANSITION'
  | 'AFTERMATH'
  | 'SUBJECT_ASSOCIATION'
  | 'INCIDENTAL_MENTION';

export type SubjectTimelineIntent = {
  rawQuery: string;
  mode: SubjectTimelineMode;
  subjectQuery: string;
  perspective:
    | 'FIRST_PERSON_EXPERIENCE'
    | 'RELATIONSHIP_HISTORY'
    | 'PROJECT_EVOLUTION'
    | 'ALL_RELEVANT';
  expectedPhases: SubjectTimelinePhase[];
  exactDate?: string;
};

export type ResolvedTimelineSubject = {
  entityId: string;
  entityType: EntitySearchType;
  displayName: string;
  aliases: string[];
  confidence: number;
  matchKind?: EntitySearchMatchKind;
};

export type CompiledSubjectTimelineEvent = {
  id: string;
  start_time: string;
  end_time?: string | null;
  title: string;
  content: string;
  timeline_names: string[];
  source_kind: StitchedTimelineItem['sourceKind'];
  source_id: string;
  source_ids: string[];
  source_type: string;
  time_precision: string;
  time_confidence: number;
  occurrence_status?: StitchedTimelineItem['occurrenceStatus'];
  occurred_at: string | null;
  mentioned_at: string | null;
  recorded_at: string | null;
  known_from: string | null;
  valid_from: string | null;
  valid_until: string | null;
  temporal_provenance: NonNullable<StitchedTimelineItem['temporal']>['provenance'];
  phase: SubjectTimelinePhase;
  subjectRelation: SubjectRelation;
  relevance: number;
  significance: 'low' | 'medium' | 'high';
  evidenceCount: number;
  whyIncluded: string;
  focusedEvidence: string;
};

export type SubjectTimelineCoverage = {
  score: number;
  coveredPhases: SubjectTimelinePhase[];
  missingPhases: SubjectTimelinePhase[];
  isComplete: boolean;
};

export type SubjectTimelineCompilation = {
  query: string;
  intent: SubjectTimelineIntent;
  subject: ResolvedTimelineSubject | null;
  ambiguity: ResolvedTimelineSubject[];
  period: {
    start: string;
    end: string;
    label: string;
  } | null;
  coverage: SubjectTimelineCoverage;
  events: CompiledSubjectTimelineEvent[];
  contextEvents: CompiledSubjectTimelineEvent[];
  sources: string[];
  warnings: string[];
};

type DirectLinks = {
  sourceIds: Set<string>;
  relatedTerms: string[];
};

const STOP_WORDS = new Set([
  'about',
  'all',
  'and',
  'at',
  'everything',
  'for',
  'from',
  'how',
  'in',
  'involving',
  'me',
  'my',
  'of',
  'our',
  'the',
  'time',
  'timeline',
  'with',
]);

const WORK_CUES =
  /\b(work|worked|working|job|role|career|hire|hired|started|joined|employment|employer|interview|recruit|offer|onboard|training|team|manager|coworker|contract|shift|lab|ticket|project|task|promotion|promoted|terminated|fired|laid off|quit|resigned|graduated|degree|certification)\b/i;
const PRELUDE_CUES =
  /\b(interview|recruit|application|applied|offer|background check|identity verification|preparing|before starting|onboard)\b/i;
const BEGINNING_CUES =
  /\b(first day|started|begin|began|joined|met the team|introduced|orientation|onboard)\b/i;
const ACTIVE_CUES =
  /\b(worked|working|built|created|tested|investigat|trained|learned|project|task|ticket|milestone|performed|managed|practiced|visited|spent time)\b/i;
const TURNING_POINT_CUES =
  /\b(conflict|concern|problem|failure|failed|breakthrough|changed|turning point|argument|promotion|major finding)\b/i;
const TRANSITION_CUES =
  /\b(ended|left|last day|quit|resigned|terminated|fired|laid off|moved away|broke up|completed|finished)\b/i;
const AFTERMATH_CUES =
  /\b(afterward|afterwards|aftermath|reflected|reflection|learned|lesson|recover|looking back|since then|realized)\b/i;

function compact(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function queryTerms(query: string): string[] {
  return unique(
    normalizeNameKey(query)
      .split(/\s+/)
      .filter((term) => term.length > 2 && !STOP_WORDS.has(term)),
  );
}

function stripTimelineFraming(rawQuery: string): string {
  let value = rawQuery
    .trim()
    .replace(
      /,\s*(?:the\s+)?correct spelling(?:\s+(?:is|should be|has).*)?$/i,
      '',
    )
    .replace(/[?.!]+$/, '');
  const directPatterns = [
    /^(?:can|could|would) you (?:please )?(?:show me|pull up|bring up|give me|build|create|generate)\s+(?:a |the |my )?timeline\s+(?:of|for)\s+(?:my time as\s+)?(.+)$/i,
    /^(?:show me|pull up|bring up|give me|build|create|generate)\s+(?:a |the |my )?timeline\s+(?:of|for)\s+(?:my time as\s+)?(.+)$/i,
    /^(?:show me\s+)?my\s+(.+?)\s+timeline$/i,
    /^(?:what is|what's)\s+(?:the\s+)?timeline\s+of\s+(.+)$/i,
    /^what happened during my time (?:at|in|with|as)\s+(.+)$/i,
    /^how did\s+(.+?)\s+(?:develop(?:ed)?|evolv(?:e|ed)|chang(?:e|ed)|unfold(?:ed)?)\s+over time$/i,
  ];
  for (const pattern of directPatterns) {
    const match = value.match(pattern);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const patterns = [
    /^(?:show me\s+)?my time (?:at|with|in)\s+/i,
    /^(?:show me\s+)?my relationship with\s+/i,
    /^(?:show me\s+)?my friendship with\s+/i,
    /^(?:show me\s+)?everything (?:with|about|involving)\s+/i,
    /^(?:show me\s+)?the (?:history|story|timeline) of\s+/i,
    /^(?:tell me\s+)?(?:the\s+)?story of\s+/i,
    /^(?:how did\s+|how\s+)/i,
    /^(?:find|show)\s+(?:every|all)\s+(?:source|journal|memory|entry|mention)s?\s+(?:about|mentioning|with)\s+/i,
  ];
  for (const pattern of patterns) value = value.replace(pattern, '');
  value = value.replace(/\b(?:develop(?:ed)?|evolv(?:e|ed)|unfold(?:ed)?|chang(?:e|ed))\s+over time\b$/i, '').trim();
  return value || rawQuery.trim();
}

export function interpretSubjectTimelineQuery(rawQuery: string): SubjectTimelineIntent {
  const query = rawQuery.trim();
  const lower = query.toLowerCase();
  const exactDate = /^\d{4}-\d{2}-\d{2}$/.test(query) ? query : undefined;
  const evidenceMode =
    /\b(show|find|list)\b.*\b(source|journal|entry|entries|mention|mentions|evidence)\b/i.test(query);
  const employmentMode =
    /\b(my time at|job|career|employ|work(?:ed|ing)? at|role at)\b/i.test(query);
  const relationshipMode =
    /\b(relationship|friendship|everything with|history with)\b/i.test(query);
  const projectMode =
    /\b(project|built|developed|created|evolved)\b/i.test(query);
  const placeMode = /\b(my time in|lived in|at this place|place)\b/i.test(query);

  let mode: SubjectTimelineMode = 'SUBJECT_TIMELINE';
  let perspective: SubjectTimelineIntent['perspective'] = 'ALL_RELEVANT';
  let expectedPhases: SubjectTimelinePhase[] = [
    'beginning',
    'active_period',
    'turning_point',
    'transition',
  ];

  if (exactDate) {
    mode = 'DATE_TIMELINE';
    expectedPhases = ['active_period'];
  } else if (evidenceMode) {
    mode = 'EVIDENCE_SEARCH';
    expectedPhases = ['active_period'];
  } else if (employmentMode) {
    mode = 'EMPLOYMENT_TIMELINE';
    perspective = 'FIRST_PERSON_EXPERIENCE';
    expectedPhases = ['prelude', 'beginning', 'active_period', 'transition', 'aftermath'];
  } else if (relationshipMode) {
    mode = 'RELATIONSHIP_TIMELINE';
    perspective = 'RELATIONSHIP_HISTORY';
    expectedPhases = ['beginning', 'active_period', 'turning_point', 'transition'];
  } else if (projectMode) {
    mode = 'PROJECT_TIMELINE';
    perspective = 'PROJECT_EVOLUTION';
    expectedPhases = ['beginning', 'active_period', 'turning_point', 'transition'];
  } else if (placeMode) {
    mode = 'PLACE_TIMELINE';
    perspective = 'FIRST_PERSON_EXPERIENCE';
    expectedPhases = ['beginning', 'active_period', 'transition'];
  }

  return {
    rawQuery: query,
    mode,
    subjectQuery: exactDate ?? stripTimelineFraming(query),
    perspective,
    expectedPhases,
    exactDate,
  };
}

function toResolvedSubject(result: EntitySearchResult): ResolvedTimelineSubject {
  return {
    entityId: result.entityId,
    entityType: result.entityType,
    displayName: result.displayName,
    aliases: result.aliases,
    confidence: result.confidence,
    matchKind: result.matchKind,
  };
}

export function chooseResolvedSubject(
  results: EntitySearchResult[],
): { subject: ResolvedTimelineSubject | null; ambiguity: ResolvedTimelineSubject[] } {
  if (results.length === 0) return { subject: null, ambiguity: [] };
  const top = results[0]!;
  const second = results[1];
  const isStrong = top.matchKind === 'exact' || top.matchKind === 'alias' || top.confidence >= 0.9;
  if (!isStrong && second && Math.abs(top.confidence - second.confidence) < 0.06) {
    return { subject: null, ambiguity: results.slice(0, 3).map(toResolvedSubject) };
  }
  return { subject: toResolvedSubject(top), ambiguity: [] };
}

function sentenceCandidates(text: string): string[] {
  const normalized = compact(text);
  if (!normalized) return [];
  return normalized
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map(compact)
    .filter(Boolean);
}

export function extractFocusedEvidence(text: string, terms: string[]): string {
  const sentences = sentenceCandidates(text);
  if (sentences.length === 0) return '';
  if (terms.length === 0) return sentences.slice(0, 2).join(' ').slice(0, 520);
  const matchedIndexes = sentences
    .map((sentence, index) => ({
      index,
      hits: terms.filter((term) => normalizeNameKey(sentence).includes(term)).length,
    }))
    .filter((candidate) => candidate.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.index - b.index);
  if (matchedIndexes.length === 0) return sentences.slice(0, 2).join(' ').slice(0, 520);

  const first = matchedIndexes[0]!.index;
  const indexes = unique(
    [first, first + 1]
      .filter((index) => index >= 0 && index < sentences.length)
      .map(String),
  ).map(Number);
  return indexes.map((index) => sentences[index]).join(' ').slice(0, 520);
}

function phaseFor(text: string, mode: SubjectTimelineMode): SubjectTimelinePhase {
  if (AFTERMATH_CUES.test(text)) return 'aftermath';
  if (TRANSITION_CUES.test(text)) return 'transition';
  if (TURNING_POINT_CUES.test(text)) return 'turning_point';
  if (BEGINNING_CUES.test(text)) return 'beginning';
  if (mode === 'EMPLOYMENT_TIMELINE' && PRELUDE_CUES.test(text)) return 'prelude';
  if (ACTIVE_CUES.test(text) || mode === 'DATE_TIMELINE') return 'active_period';
  return 'active_period';
}

function phaseLabel(phase: SubjectTimelinePhase): string {
  switch (phase) {
    case 'prelude': return 'Prelude';
    case 'beginning': return 'Beginning';
    case 'active_period': return 'Active period';
    case 'turning_point': return 'Turning point';
    case 'transition': return 'Transition';
    case 'aftermath': return 'Aftermath';
    case 'related_context': return 'Related context';
  }
}

function significanceFor(item: StitchedTimelineItem, relation: SubjectRelation) {
  if (
    relation === 'DIRECT_PERIOD'
    || relation === 'TRANSITION'
    || relation === 'DIRECT_WORK_ACTIVITY'
    || item.temporalRole === 'milestone'
  ) {
    return 'high' as const;
  }
  if (relation === 'INCIDENTAL_MENTION') return 'low' as const;
  return 'medium' as const;
}

function relationFor(
  item: StitchedTimelineItem,
  intent: SubjectTimelineIntent,
  subject: ResolvedTimelineSubject | null,
  directSourceIds: Set<string>,
  subjectTerms: string[],
): { relation: SubjectRelation; relevance: number; reason: string } | null {
  const text = compact(`${item.title} ${item.body} ${(item.tags ?? []).join(' ')}`);
  const normalized = normalizeNameKey(text);
  const sourceIds = unique([item.sourceId, ...item.sourceIds]);
  const direct = sourceIds.some((id) => directSourceIds.has(id));
  const matchedTerms = subjectTerms.filter((term) => normalized.includes(term));
  const matchRatio = subjectTerms.length ? matchedTerms.length / subjectTerms.length : 0;
  const workRelated = WORK_CUES.test(text);
  const phase = phaseFor(text, intent.mode);

  if (intent.exactDate) {
    const occurredDay = (item.temporal?.occurred.start ?? item.occurredAt ?? '').slice(0, 10);
    if (!occurredDay || item.temporalSource === 'recording_fallback') return null;
    if (occurredDay !== intent.exactDate) return null;
    return { relation: 'DIRECT_EVENT', relevance: 1, reason: `Occurred on ${intent.exactDate}` };
  }

  if (subject && (direct || matchedTerms.length > 0) && intent.mode !== 'EMPLOYMENT_TIMELINE') {
    const attribution =
      subject.entityType === 'place'
        ? classifyPlaceAttribution(subject.displayName, text, { aliases: subject.aliases })
        : subject.entityType === 'person'
          ? classifyPersonAttribution(subject.displayName, text, { aliases: subject.aliases })
          : null;
    if (attribution && !attribution.accepted && attribution.reason !== 'no_mention') {
      // Weak reasons mean the classifier found the name but no grammatical
      // role either way ("Marcus graduated with me in June 2024", a place
      // named without a locative phrase). That is still subject evidence —
      // a fresh user's only mention of a person/place must not be demoted
      // to incidental context. Strong negative reasons (negation,
      // discussed_not_visited, thought_about, desire/future/hearsay, …)
      // keep the incidental demotion: the text actively says the subject
      // was not part of the event.
      if (attribution.reason === 'mention_only' || attribution.reason === 'place_mention_only') {
        return {
          relation: 'SUBJECT_ASSOCIATION',
          relevance: 0.66,
          reason: `Names ${subject.displayName} (${attribution.reason})`,
        };
      }
      return {
        relation: 'INCIDENTAL_MENTION',
        relevance: 0.32,
        reason: `Reference only (${attribution.reason})`,
      };
    }
  }

  // A generic domain timeline ("my career timeline") has no entity to anchor
  // it, so domain evidence is mandatory. This prevents retrieval vocabulary
  // such as "my" or "timeline" from admitting unrelated personal events.
  if (!subject && intent.mode === 'EMPLOYMENT_TIMELINE') {
    if (!workRelated) return null;
    return {
      relation: phase === 'transition' ? 'TRANSITION' : 'DIRECT_WORK_ACTIVITY',
      relevance: phase === 'transition' ? 0.96 : 0.9,
      reason: 'Canonical career-domain event',
    };
  }

  if (direct) {
    if (intent.mode === 'EMPLOYMENT_TIMELINE' && !workRelated) {
      return {
        relation: 'INCIDENTAL_MENTION',
        relevance: 0.35,
        reason: 'Linked to the employer but not a career event',
      };
    }
    if (phase === 'transition') {
      return { relation: 'TRANSITION', relevance: 0.99, reason: 'Directly linked transition for this subject' };
    }
    if (phase === 'aftermath') {
      return { relation: 'AFTERMATH', relevance: 0.94, reason: 'Directly linked aftermath or reflection' };
    }
    if (intent.mode === 'EMPLOYMENT_TIMELINE' && workRelated) {
      return { relation: 'DIRECT_WORK_ACTIVITY', relevance: 0.98, reason: 'Directly linked work event' };
    }
    return { relation: 'DIRECT_EVENT', relevance: 0.96, reason: 'Directly linked canonical event' };
  }

  if (matchedTerms.length > 0) {
    if (intent.mode === 'EMPLOYMENT_TIMELINE') {
      if (PRELUDE_CUES.test(text)) {
        return { relation: 'PREPARATION', relevance: 0.86, reason: 'Direct preparation for this employment subject' };
      }
      if (workRelated) {
        return { relation: 'DIRECT_WORK_ACTIVITY', relevance: 0.88, reason: 'Work activity naming the resolved subject' };
      }
      return {
        relation: 'INCIDENTAL_MENTION',
        relevance: 0.3 + Math.min(0.12, matchRatio * 0.12),
        reason: 'Names the subject without a direct employment event',
      };
    }
    return {
      relation: 'SUBJECT_ASSOCIATION',
      relevance: 0.68 + Math.min(0.2, matchRatio * 0.2),
      reason: subject ? `Names ${subject.displayName}` : 'Directly matches the requested subject',
    };
  }

  const queryMatches = queryTerms(intent.rawQuery).filter((term) => normalized.includes(term));
  if (queryMatches.length > 0) {
    return {
      relation: 'SUBJECT_ASSOCIATION',
      relevance: 0.48 + Math.min(0.14, queryMatches.length * 0.04),
      reason: 'Matches the requested subject context',
    };
  }
  return null;
}

function compileEvent(
  item: StitchedTimelineItem,
  intent: SubjectTimelineIntent,
  subject: ResolvedTimelineSubject | null,
  directSourceIds: Set<string>,
  subjectTerms: string[],
): CompiledSubjectTimelineEvent | null {
  const scored = relationFor(item, intent, subject, directSourceIds, subjectTerms);
  if (!scored) return null;
  const text = compact(`${item.title}. ${item.body}`);
  const phase =
    scored.relation === 'INCIDENTAL_MENTION'
      ? 'related_context'
      : phaseFor(text, intent.mode);
  const focusedEvidence = extractFocusedEvidence(text, subjectTerms);
  const occurredAt = item.temporalSource === 'recording_fallback'
    ? null
    : (item.temporal?.occurred.start ?? item.occurredAt ?? null);
  return {
    id: item.id,
    start_time: occurredAt ?? '',
    end_time: null,
    title: item.title || phaseLabel(phase),
    content: focusedEvidence || compact(item.body || item.title),
    timeline_names: unique([phaseLabel(phase), item.sourceType]),
    source_kind: item.sourceKind,
    source_id: item.sourceId,
    source_ids: unique([item.sourceId, ...item.sourceIds]),
    source_type: item.sourceType,
    time_precision: item.timePrecision ?? 'approximate',
    time_confidence: item.timeConfidence ?? item.confidence ?? 0.5,
    occurrence_status: occurredAt ? item.occurrenceStatus : 'unresolved',
    occurred_at: occurredAt,
    mentioned_at: item.temporal?.mentionedAt ?? item.mentionedAt ?? null,
    recorded_at: item.temporal?.recordedAt ?? item.recordedAt ?? null,
    known_from: item.temporal?.knownFrom ?? item.knownFrom ?? null,
    valid_from: item.temporal?.validFrom ?? item.validFrom ?? null,
    valid_until: item.temporal?.validUntil ?? item.validUntil ?? null,
    temporal_provenance: item.temporal?.provenance ?? [],
    phase,
    subjectRelation: scored.relation,
    relevance: Math.round(scored.relevance * 100) / 100,
    significance: significanceFor(item, scored.relation),
    evidenceCount: Math.max(item.mergedCount ?? 1, item.sourceIds.length || 1),
    whyIncluded: scored.reason,
    focusedEvidence,
  };
}

/**
 * Resolved items first, then temporally unresolved items, deduped by item id
 * and by source id (an unresolved copy of evidence already merged under a
 * resolved item must not compile twice). Unresolved items are real subject
 * evidence whose occurrence date could not be grounded — excluding them
 * emptied fresh-user subject timelines whose only events are undated.
 */
export function mergeTimelineItemsForCompilation(
  items: StitchedTimelineItem[],
  unresolvedItems: StitchedTimelineItem[] = [],
): StitchedTimelineItem[] {
  const seen = new Set<string>();
  const merged: StitchedTimelineItem[] = [];
  for (const item of [...items, ...unresolvedItems]) {
    if (seen.has(item.id) || seen.has(item.sourceId)) continue;
    seen.add(item.id);
    seen.add(item.sourceId);
    for (const sourceId of item.sourceIds ?? []) seen.add(sourceId);
    merged.push(item);
  }
  return merged;
}

const CHAT_ECHO_STOP_WORDS = new Set([
  'about', 'after', 'and', 'been', 'before', 'for', 'from', 'had', 'has',
  'have', 'into', 'just', 'that', 'the', 'their', 'them', 'then', 'there',
  'they', 'this', 'was', 'were', 'what', 'when', 'with',
]);

function chatEchoTokens(event: CompiledSubjectTimelineEvent): Set<string> {
  const stem = (token: string) =>
    token.length <= 4 ? token : token.replace(/(?:ing|ed|es|s|e)$/, '');
  return new Set(
    normalizeNameKey(event.content || event.title)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((token) => token.length >= 3 && !CHAT_ECHO_STOP_WORDS.has(token))
      .map(stem),
  );
}

function isChatEchoLike(event: CompiledSubjectTimelineEvent): boolean {
  const chatSource = /(?:chat|message|conversation|current_thread)/i.test(
    `${event.source_type} ${event.source_kind}`,
  );
  const weakDate =
    event.time_confidence < 0.3 ||
    event.time_precision === 'approximate' ||
    event.time_precision === 'unknown' ||
    event.time_precision === 'sequence_only';
  if (!chatSource && !weakDate) return false;
  // A chat retelling is dated by when it was told (start == recorded), is
  // undated/provisional, or carries only a weak date. A grounded memory
  // told in chat keeps its earlier occurrence date (start != recorded),
  // so it is the canonical side, never the echo.
  return (
    !event.start_time ||
    weakDate ||
    !event.recorded_at ||
    event.start_time.slice(0, 10) === event.recorded_at.slice(0, 10)
  );
}

/**
 * Chat-echo duplicate: the same fact compiled once as a dated/canonical
 * memory (e.g. started at Harbor Clinic, Mar 3 2025) and again as a later
 * chat retelling dated by the message day (Dec 22 2026). The paraphrase
 * escapes the identical-text merge below, and the same-day paraphrase
 * merge cannot fire across dates. Near-duplicate token containment
 * (shared / smaller token set, as in thread-evidence reconciliation)
 * identifies the pair; the dated/canonical event is returned as keeper.
 * Strongly dated non-chat repeats (two manual journal checkups) are not
 * echoes and stay separate, as do echoes naming a different year or a
 * repeat/promotion occurrence.
 */
function chatEchoCanonical(
  a: CompiledSubjectTimelineEvent,
  b: CompiledSubjectTimelineEvent,
): CompiledSubjectTimelineEvent | null {
  const pair = (
    [
      [a, b],
      [b, a],
    ] as const
  ).find(
    ([echo, canonical]) =>
      isChatEchoLike(echo) &&
      Boolean(canonical.start_time) &&
      (!echo.start_time || echo.start_time > canonical.start_time),
  );
  if (!pair) return null;
  const [echo, canonical] = pair;
  const echoText = normalizeNameKey(echo.content || echo.title);
  if (/\b(?:again|another|second|third|follow[- ]?up|returned|returning|repeat|repeated|promoted|promotion)\b/.test(echoText)) {
    return null;
  }
  const years = (event: CompiledSubjectTimelineEvent) =>
    new Set(normalizeNameKey(event.content || event.title).match(/\b(?:19|20)\d{2}\b/g) ?? []);
  const echoYears = years(echo);
  const canonicalYears = years(canonical);
  if (
    echoYears.size > 0 &&
    canonicalYears.size > 0 &&
    ![...echoYears].some((year) => canonicalYears.has(year))
  ) {
    return null;
  }
  const echoTokens = chatEchoTokens(echo);
  const canonicalTokens = chatEchoTokens(canonical);
  const smaller = Math.min(echoTokens.size, canonicalTokens.size);
  if (smaller < 4) return null;
  const shared = [...echoTokens].filter((token) => canonicalTokens.has(token)).length;
  return shared >= 4 && shared / smaller >= 0.72 ? canonical : null;
}

export function compileSubjectTimeline(input: {
  query: string;
  intent: SubjectTimelineIntent;
  subject: ResolvedTimelineSubject | null;
  ambiguity?: ResolvedTimelineSubject[];
  items: StitchedTimelineItem[];
  unresolvedItems?: StitchedTimelineItem[];
  directSourceIds?: Set<string>;
  relatedTerms?: string[];
}): SubjectTimelineCompilation {
  const directSourceIds = input.directSourceIds ?? new Set<string>();
  const subjectTerms = unique([
    ...(input.subject
      ? [input.subject.displayName, ...input.subject.aliases].flatMap(queryTerms)
      : queryTerms(input.intent.subjectQuery)),
    ...(input.relatedTerms ?? []).flatMap(queryTerms),
  ]);
  const compiledRaw = mergeTimelineItemsForCompilation(input.items, input.unresolvedItems)
    .map((item) => compileEvent(item, input.intent, input.subject, directSourceIds, subjectTerms))
    .filter((event): event is CompiledSubjectTimelineEvent => Boolean(event));
  // Same fact journaled twice (refile + backfill) compiles twice under
  // different source ids — collapse identical text + grounded period.
  const compiledByKey = new Map<string, CompiledSubjectTimelineEvent>();
  for (const event of compiledRaw) {
    const text = normalizeNameKey(event.content || event.title).replace(/[^a-z0-9]+/g, ' ').trim();
    const day = (event.start_time || '').slice(0, 10);
    const period =
      event.time_precision === 'month'
        ? day.slice(0, 7)
        : event.time_precision === 'year'
          ? day.slice(0, 4)
          : day;
    const key = text ? `${text}|${period}` : `id:${event.id}`;
    const existing = compiledByKey.get(key);
    if (!existing) {
      compiledByKey.set(key, event);
      continue;
    }
    const keep = event.relevance > existing.relevance ? event : existing;
    const drop = keep === event ? existing : event;
    keep.source_ids = [...new Set([...keep.source_ids, ...drop.source_ids])];
    keep.evidenceCount = Math.max(keep.evidenceCount, keep.source_ids.length);
    compiledByKey.set(key, keep);
  }
  // Undated identical-text copies merge into their dated twin; cross-source
  // paraphrases same day with strong token overlap merge too.
  const mergedList: CompiledSubjectTimelineEvent[] = [];
  for (const event of compiledByKey.values()) {
    const text = normalizeNameKey(event.content || event.title).replace(/[^a-z0-9]+/g, ' ').trim();
    const tokens = new Set(text.split(' ').filter((w) => w.length >= 5));
    const host = mergedList.find((h) => {
      // Later chat echo of a dated memory, paraphrased and dated by the
      // message day — cross-date near-duplicate, canonical keeper below.
      if (chatEchoCanonical(event, h)) return true;
      const hText = normalizeNameKey(h.content || h.title).replace(/[^a-z0-9]+/g, ' ').trim();
      if (text && text === hText) {
        if (!event.start_time || !h.start_time) return true;
        // Month-precision copy + day copy inside that month (Rosa Jun 2025).
        if ((event.time_precision === 'month' || h.time_precision === 'month') &&
            event.start_time.slice(0, 7) === h.start_time.slice(0, 7)) return true;
        // Recording-dated refile copy (start = recorded day, weak date
        // evidence) of a grounded fact (Harbor Mar 2025 / Dec 2026).
        const recordingDated = (e: typeof event) =>
          !!e.recorded_at && e.start_time.slice(0, 10) === e.recorded_at.slice(0, 10) &&
          (e.time_confidence < 0.3 || e.time_precision === 'approximate' || e.time_precision === 'unknown');
        if (text.length >= 24 && (recordingDated(event) || recordingDated(h))) return true;
      }
      if (!event.start_time || !h.start_time) return false;
      if (event.start_time.slice(0, 10) !== h.start_time.slice(0, 10) &&
          event.start_time.slice(0, 7) !== h.start_time.slice(0, 7)) return false;
      const hTokens = hText.split(' ').filter((w) => w.length >= 5);
      if (!hTokens.length || !tokens.size) return false;
      const overlap = hTokens.filter((w) => tokens.has(w)).length;
      return overlap >= 2 && overlap / Math.min(hTokens.length, tokens.size) >= 0.5 &&
        event.start_time.slice(0, 10) === h.start_time.slice(0, 10);
    });
    if (host) {
      const canonical = chatEchoCanonical(event, host);
      if (canonical) {
        const echo = canonical === event ? host : event;
        canonical.source_ids = [...new Set([...canonical.source_ids, ...echo.source_ids])];
        canonical.evidenceCount = Math.max(canonical.evidenceCount, canonical.source_ids.length);
        canonical.relevance = Math.max(canonical.relevance, echo.relevance);
        if (canonical === event) mergedList[mergedList.indexOf(host)] = event;
        continue;
      }
      const weak = (e: typeof event) => !e.start_time || e.time_confidence < 0.3 ||
        e.time_precision === 'approximate' || e.time_precision === 'unknown';
      const keep = weak(host) && !weak(event) ? event : host;
      const drop = keep === event ? host : event;
      keep.source_ids = [...new Set([...keep.source_ids, ...drop.source_ids])];
      keep.evidenceCount = Math.max(keep.evidenceCount, keep.source_ids.length);
      if (keep === event) mergedList[mergedList.indexOf(host)] = event;
      continue;
    }
    mergedList.push(event);
  }
  const compiled = mergedList;

  const ranked = [...compiled].sort(
    (a, b) =>
      b.relevance - a.relevance
      || b.time_confidence - a.time_confidence
      || a.start_time.localeCompare(b.start_time),
  );
  const primary = ranked
    .filter((event) => event.subjectRelation !== 'INCIDENTAL_MENTION' && event.relevance >= 0.48)
    .slice(0, 30)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const contextEvents = ranked
    .filter((event) => event.subjectRelation === 'INCIDENTAL_MENTION' || event.relevance < 0.48)
    .slice(0, 8)
    .map((event) => ({ ...event, phase: 'related_context' as const }))
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  const coveredPhases = unique(primary.map((event) => event.phase)) as SubjectTimelinePhase[];
  const missingPhases = input.intent.expectedPhases.filter((phase) => !coveredPhases.includes(phase));
  const score =
    input.intent.expectedPhases.length === 0
      ? 1
      : (input.intent.expectedPhases.length - missingPhases.length) / input.intent.expectedPhases.length;
  const dates = primary.map((event) => event.start_time).filter(Boolean).sort();
  const sources = unique(primary.map((event) => event.source_type));
  const warnings: string[] = [];
  if (input.ambiguity?.length) {
    warnings.push('The requested subject matches more than one LoreBook entity.');
  } else if (!input.subject && !input.intent.exactDate) {
    warnings.push('No exact LoreBook entity was resolved; results use subject-language matching.');
  }
  if (primary.length === 0) {
    warnings.push('No canonical events were strong enough to build this subject timeline.');
  } else if (score < 0.6 && input.intent.mode !== 'EVIDENCE_SEARCH') {
    warnings.push(`Coverage is incomplete. Missing: ${missingPhases.map(phaseLabel).join(', ')}.`);
  }

  return {
    query: input.query,
    intent: input.intent,
    subject: input.subject,
    ambiguity: input.ambiguity ?? [],
    period: dates.length
      ? {
          start: dates[0]!,
          end: dates[dates.length - 1]!,
          label: dates[0] === dates[dates.length - 1] ? 'Evidence date' : 'Evidence range',
        }
      : null,
    coverage: {
      score: Math.round(score * 100) / 100,
      coveredPhases,
      missingPhases,
      isComplete: missingPhases.length === 0,
    },
    events: primary,
    contextEvents,
    sources,
    warnings,
  };
}

async function loadDirectLinks(
  userId: string,
  subject: ResolvedTimelineSubject | null,
): Promise<DirectLinks> {
  const sourceIds = new Set<string>();
  const relatedTerms: string[] = [];
  if (!subject) return { sourceIds, relatedTerms };

  try {
    if (subject.entityType === 'person' || subject.entityType === 'place') {
      let query = supabaseAdmin
        .from('resolved_events')
        .select('id')
        .eq('user_id', userId);
      query =
        subject.entityType === 'person'
          ? query.contains('people', [subject.entityId])
          : query.contains('locations', [subject.entityId]);
      const { data } = await query.limit(300);
      for (const row of data ?? []) sourceIds.add(String(row.id));
    } else if (
      subject.entityType === 'organization'
      || subject.entityType === 'group'
      || subject.entityType === 'community'
    ) {
      const [eventsResult, storiesResult, relationshipsResult] = await Promise.all([
        supabaseAdmin
          .from('organization_events')
          .select('event_id, title')
          .eq('user_id', userId)
          .eq('organization_id', subject.entityId)
          .limit(300),
        supabaseAdmin
          .from('organization_stories')
          .select('memory_id, title')
          .eq('user_id', userId)
          .eq('organization_id', subject.entityId)
          .limit(300),
        supabaseAdmin
          .from('organization_relationships')
          .select('from_org_id, to_org_id')
          .eq('user_id', userId)
          .or(`from_org_id.eq.${subject.entityId},to_org_id.eq.${subject.entityId}`)
          .limit(50),
      ]);
      for (const row of eventsResult.data ?? []) {
        if (row.event_id) sourceIds.add(String(row.event_id));
      }
      for (const row of storiesResult.data ?? []) {
        if (row.memory_id) sourceIds.add(String(row.memory_id));
      }

      const relatedOrgIds = unique(
        (relationshipsResult.data ?? []).flatMap((row) => [
          String(row.from_org_id ?? ''),
          String(row.to_org_id ?? ''),
        ]),
      ).filter((id) => id && id !== subject.entityId);
      if (relatedOrgIds.length) {
        const { data: relatedOrganizations } = await supabaseAdmin
          .from('organizations')
          .select('name, aliases')
          .eq('user_id', userId)
          .in('id', relatedOrgIds);
        for (const organization of relatedOrganizations ?? []) {
          relatedTerms.push(String(organization.name ?? ''));
          relatedTerms.push(...((organization.aliases as string[] | null) ?? []));
        }
      }
    } else if (subject.entityType === 'event') {
      sourceIds.add(subject.entityId);
    }
  } catch (error) {
    logger.warn(
      { error, userId, subjectId: subject.entityId, subjectType: subject.entityType },
      'Subject timeline direct-link expansion degraded to text matching',
    );
  }

  return { sourceIds, relatedTerms: unique(relatedTerms) };
}

/**
 * Direct journal text search. The stitched feed can hide a journal moment
 * as evidence under a resolved event whose paraphrase never names the
 * subject, or miss it when its chronology_index row is absent — either way
 * Generate said "0 moments" for a memory visibly on the timeline. Journal
 * entries naming the subject are first-class subject evidence.
 */
export function journalRowsToTimelineItems(
  rows: Array<Record<string, any>>,
): StitchedTimelineItem[] {
  return rows
    .filter(
      (row) =>
        row?.id &&
        typeof row.content === 'string' &&
        row.content.trim() &&
        !isSoftArchived(row.metadata),
    )
    .map((row) => {
      const meta = (row.metadata ?? {}) as Record<string, unknown>;
      const date = typeof row.date === 'string' ? row.date : null;
      const confidence =
        typeof row.time_confidence === 'number' ? row.time_confidence : 0.8;
      const content = String(row.content);
      return {
        id: `moment:${row.id}`,
        kind: 'moment' as const,
        sourceId: String(row.id),
        sourceIds: [String(row.id)],
        sortTime: date ?? row.created_at ?? new Date(0).toISOString(),
        userSortIndex: null,
        title: content.length <= 72 ? content : `${content.slice(0, 69)}…`,
        body: content,
        sourceKind: 'journal_entry' as const,
        sourceType: typeof row.source === 'string' ? row.source : 'journal',
        metadata: meta,
        tags: Array.isArray(row.tags) ? row.tags : [],
        confidence,
        timePrecision:
          row.time_precision === 'day'
            ? 'date'
            : typeof row.time_precision === 'string'
              ? row.time_precision
              : 'date',
        timeConfidence: confidence,
        temporalSource:
          typeof meta.temporal_source === 'string' ? meta.temporal_source : 'user_stated',
        occurredAt: date,
        recordedAt: row.created_at ?? null,
        knownFrom: row.created_at ?? null,
      } as StitchedTimelineItem;
    });
}

async function loadJournalSubjectEvidence(
  userId: string,
  subjectTerms: string[],
): Promise<StitchedTimelineItem[]> {
  const terms = unique(subjectTerms.map((t) => t.trim()).filter((t) => t.length >= 3));
  if (terms.length === 0) return [];
  const byId = new Map<string, Record<string, any>>();
  for (const term of terms.slice(0, 4)) {
    const escaped = term.replace(/[%_\\]/g, '\\$&');
    const { data, error } = await supabaseAdmin
      .from('journal_entries')
      .select('id, content, date, source, tags, time_precision, time_confidence, created_at, metadata')
      .eq('user_id', userId)
      .ilike('content', `%${escaped}%`)
      .limit(100);
    if (error) throw error;
    for (const row of data ?? []) byId.set(String((row as any).id), row as Record<string, any>);
  }
  return journalRowsToTimelineItems([...byId.values()]);
}

export async function compileSubjectTimelineForUser(input: {
  userId: string;
  query: string;
  threadId?: string;
  subject?: {
    entityId: string;
    entityType: EntitySearchType;
  };
}): Promise<SubjectTimelineCompilation> {
  const intent = interpretSubjectTimelineQuery(input.query);
  let subject: ResolvedTimelineSubject | null = null;
  let ambiguity: ResolvedTimelineSubject[] = [];

  if (input.subject) {
    const owned = await validateEntityOwnership(
      input.userId,
      input.subject.entityId,
      input.subject.entityType,
    );
    if (!owned) throw new Error('Selected timeline subject was not found');
    const result = await searchEntities({
      userId: input.userId,
      query: intent.subjectQuery,
      types: [input.subject.entityType],
      limit: 25,
    });
    const matched = result.results.find((candidate) => candidate.entityId === input.subject!.entityId);
    subject = matched
      ? toResolvedSubject(matched)
      : {
          entityId: input.subject.entityId,
          entityType: input.subject.entityType,
          displayName: intent.subjectQuery,
          aliases: [],
          confidence: 1,
          matchKind: 'exact',
        };
  } else if (!intent.exactDate) {
    const results = await searchEntities({
      userId: input.userId,
      query: intent.subjectQuery,
      limit: 8,
    });
    ({ subject, ambiguity } = chooseResolvedSubject(results.results));
  }

  if (subject?.entityType === 'person') {
    const { data: character } = await supabaseAdmin
      .from('characters')
      .select('alias, metadata')
      .eq('user_id', input.userId)
      .eq('id', subject.entityId)
      .maybeSingle();
    const preferred = (character?.metadata as Record<string, unknown> | null)?.preferred_self_alias;
    if (typeof preferred === 'string' && preferred.trim()) {
      subject = {
        ...subject,
        displayName: preferred.trim(),
        aliases: unique([
          ...subject.aliases,
          ...((character?.alias as string[] | null) ?? []),
        ]).filter((alias) => normalizeNameKey(alias) !== normalizeNameKey(preferred)),
      };
    }
  }

  const subjectTerms = subject
    ? unique([subject.displayName, ...subject.aliases])
    : [intent.subjectQuery];
  const [timeline, directLinks, journalEvidence, provisional] = await Promise.all([
    stitchedTimelineService.getStitchedTimeline(input.userId, { scope_type: 'global' }),
    loadDirectLinks(input.userId, subject),
    loadJournalSubjectEvidence(input.userId, subjectTerms).catch((error) => {
      logger.warn({ error, userId: input.userId }, 'Journal subject evidence unavailable');
      return [] as StitchedTimelineItem[];
    }),
    loadThreadTimelineEvidence({
      userId: input.userId,
      threadId: input.threadId,
      subjectTerms,
      query: input.query,
    }).catch((error) => {
      logger.warn({ error, userId: input.userId, threadId: input.threadId }, 'Thread timeline evidence unavailable');
      return [];
    }),
  ]);
  // Journal evidence first so a visible journal memory is never displaced
  // by a paraphrased canonical copy; mergeTimelineItemsForCompilation
  // dedupes by source id, and compileSubjectTimeline by text+period.
  const items = reconcileProvisionalTimelineItems(
    [...journalEvidence, ...timeline.items],
    provisional,
  );
  const threadSourceIds = provisional.map((item) => item.sourceId);

  return compileSubjectTimeline({
    query: input.query,
    intent,
    subject,
    ambiguity,
    items,
    unresolvedItems: timeline.unresolved_items ?? [],
    directSourceIds: new Set([...directLinks.sourceIds, ...threadSourceIds]),
    relatedTerms: directLinks.relatedTerms,
  });
}
