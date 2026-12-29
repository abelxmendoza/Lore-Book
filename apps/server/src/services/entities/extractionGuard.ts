/**
 * Extraction guard — org/person typing + junk-entity rejection.
 *
 * Why this exists (AnySignal nesting audit, 2026-12-28): extraction typed
 * an employer ("AnySignal") as a *person* and minted person cards out of
 * phrase fragments ("Assembly Integration", "Technician Ego",
 * "Longest Distance", "Me"). Co-mention then nested those junk "people"
 * under the employer. Two rules fix the source:
 *
 *  1. Organization/company context is never a person. "joined X",
 *     "started a new job at X", "my employer is X", "X is a company",
 *     an org suffix ("… Technologies / Robotics / Inc"), etc. type X as
 *     an organization, full stop.
 *  2. Phrase fragments fail a person-name shape test and go to the
 *     confirm queue instead of minting a card. Nothing is deleted and
 *     nothing is auto-archived: a fragment is *proposed* for the owner
 *     to confirm (see buildExtractionGuardProposals, whose proposal
 *     shape/ids match characterSweep.ts so the two lists dedupe by id).
 *
 * Pure and deterministic: no DB imports, no I/O, no owner-specific
 * names hardcoded. Confirm-only truth — this module proposes, the
 * owner decides.
 */

export type ExtractionDisposition = 'accept' | 'confirm_queue';
export type ExtractionSuggestedType = 'person' | 'organization' | 'unknown';

export interface ExtractionAssessment {
  disposition: ExtractionDisposition;
  /** 'organization' only on positive org evidence; never guessed. */
  suggestedType: ExtractionSuggestedType;
  /** Machine-readable signal, e.g. 'junk:non_person_phrase'. */
  signal: string;
  /** Plain-language reason for the confirm card / logs. */
  reason: string;
}

// ---------------------------------------------------------------------------
// Junk phrase fragments
// ---------------------------------------------------------------------------

const SELF_OR_PRONOUN = new Set([
  'me', 'i', 'you', 'myself', 'yourself', 'him', 'her', 'them', 'us', 'we',
  'he', 'she', 'they', 'it', 'this', 'that', 'someone', 'somebody',
  'everyone', 'everybody', 'anyone', 'anybody', 'nobody',
]);

const FRAGMENT_WORD = new Set([
  'in', 'on', 'the', 'at', 'and', 'of', 'a', 'an', 'to', 'from', 'for',
  'with', 'my', 'our', 'his', 'their',
  // Month names are deliberately absent: May/June/August are people too.
  // "In December" is caught by the sentence-fragment pattern below.
  // "The …" is deliberately not a fragment: The Smith Family / The
  // Goon Squad are real group names the classifier types as such.
]);

/** Job functions / departments — a name made only of these is a title span. */
const FUNCTION_TOKEN = new Set([
  'assembly', 'integration', 'engineering', 'engineer', 'technician',
  'testing', 'test', 'quality', 'assurance', 'operations', 'manufacturing',
  'production', 'maintenance', 'logistics', 'administration', 'management',
  'development', 'design', 'software', 'hardware', 'support', 'service',
  'services', 'sales', 'marketing', 'finance', 'accounting', 'research',
  'safety', 'compliance', 'procurement', 'shipping', 'receiving',
  'inspection', 'calibration', 'fabrication', 'installation', 'repair',
  'manager', 'supervisor', 'specialist', 'coordinator', 'analyst',
  'associate', 'operator', 'developer', 'designer', 'recruiter', 'intern',
  'lead', 'director', 'executive', 'assistant', 'representative',
  'consultant', 'contractor', 'department', 'division', 'team', 'group',
]);

/** Abstract nouns that end up capitalized mid-sentence, never surnames here. */
const ABSTRACT_TOKEN = new Set([
  'ego', 'distance', 'journey', 'moment', 'memory', 'memories', 'feeling',
  'feelings', 'thought', 'thoughts', 'idea', 'ideas', 'dream', 'dreams',
  'life', 'time', 'day', 'night', 'morning', 'evening', 'thing', 'things',
  'stuff', 'way', 'ways', 'part', 'kind', 'type', 'level', 'point',
  'place', 'places', 'world', 'home', 'work', 'job', 'career', 'future',
  'past', 'present', 'history', 'story', 'stories', 'lore', 'chapter',
]);

const SUPERLATIVE_TOKEN = new Set([
  'longest', 'shortest', 'biggest', 'smallest', 'greatest', 'highest',
  'lowest', 'fastest', 'slowest', 'earliest', 'latest', 'oldest',
  'youngest', 'strongest', 'weakest', 'hardest', 'easiest',
]);

const GERUND_FRAGMENT_START = new Set([
  'working', 'going', 'coming', 'looking', 'feeling', 'trying', 'getting',
  'making', 'taking', 'being', 'having', 'doing', 'seeing', 'thinking',
]);

const NON_PERSON_TOKEN = new Set([
  ...FUNCTION_TOKEN,
  ...ABSTRACT_TOKEN,
  ...SUPERLATIVE_TOKEN,
]);

function tokensOf(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export interface JunkVerdict {
  isJunk: boolean;
  signal: string;
  reason: string;
}

const NOT_JUNK: JunkVerdict = { isJunk: false, signal: 'name_shape_ok', reason: '' };

/**
 * Person-name shape test for extraction fragments. Conservative by
 * design: it only fires when *every* token is a function/title/
 * abstract/superlative word, or the whole name is a pronoun/fragment —
 * so a real name that merely contains one such word ("Grace Hopper"
 * style, or a surname that is also a noun) is untouched.
 */
export function junkEntityVerdict(name: string): JunkVerdict {
  const trimmed = name.trim();
  if (!trimmed || !/[a-z]/i.test(trimmed)) {
    return {
      isJunk: true,
      signal: 'junk:empty_or_symbolic',
      reason: 'This card has no real name — it looks like an extraction fragment.',
    };
  }
  const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (SELF_OR_PRONOUN.has(lower)) {
    return {
      isJunk: true,
      signal: 'junk:self_or_pronoun',
      reason: `"${trimmed}" is a pronoun/self-reference, not a separate person, place, or organization.`,
    };
  }
  if (FRAGMENT_WORD.has(lower) || /^(In|On|At)\s+[A-Z]/.test(trimmed)) {
    return {
      isJunk: true,
      signal: 'junk:sentence_fragment',
      reason: `"${trimmed}" reads like the start of a sentence, not a name — likely an extraction fragment.`,
    };
  }
  const tokens = tokensOf(trimmed);
  if (tokens.length === 0) return NOT_JUNK;
  if (tokens.length >= 2 && GERUND_FRAGMENT_START.has(tokens[0]) && NON_PERSON_TOKEN.has(tokens[1])) {
    return {
      isJunk: true,
      signal: 'junk:gerund_phrase',
      reason: `"${trimmed}" is a verb phrase, not a person, place, or organization.`,
    };
  }
  if (tokens.every((t) => NON_PERSON_TOKEN.has(t))) {
    return {
      isJunk: true,
      signal: 'junk:non_person_phrase',
      reason: `"${trimmed}" is a job-title/abstract phrase, not a person, place, or organization.`,
    };
  }
  return NOT_JUNK;
}

export function isJunkEntityName(name: string): boolean {
  return junkEntityVerdict(name).isJunk;
}

// ---------------------------------------------------------------------------
// Organization context
// ---------------------------------------------------------------------------

const ORG_SUFFIX =
  /\b(Inc|LLC|Corp|Corporation|Company|Technologies|Labs|Systems|Robotics|Industries|Holdings|Solutions|Networks|Ventures)\.?$/i;

export function hasOrganizationSuffix(name: string): boolean {
  return ORG_SUFFIX.test(name.trim());
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Positive evidence that `name` is being used as an organization/company
 * in `context`. Every pattern points *at this name* ("Luis works at
 * Northwind" is evidence about Northwind, never about Luis), and the
 * ambiguous verbs are fenced: "joined Luis for dinner" is not org
 * evidence, "joined AnySignal in November / as a technician" is.
 */
export function organizationContextSignal(
  name: string,
  context?: string | null,
): string | null {
  if (!context) return null;
  const n = escapeRe(name.trim());
  if (!n) return null;
  const patterns: Array<[string, RegExp]> = [
    // Employment at/for/with the name.
    ['employment_at', new RegExp(`\\b(?:work|works|worked|working|employed|employment|job|role|position|internship|interning|onboarding)\\b[^.!?]{0,60}?\\b(?:at|for)\\s+${n}\\b`, 'i')],
    ['started_job_at', new RegExp(`\\b(?:started|starting|began|beginning)\\b[^.!?]{0,60}?\\b(?:at)\\s+${n}\\b`, 'i')],
    ['hired_by', new RegExp(`\\b(?:hired|recruited)\\s+(?:by|at)\\s+${n}\\b`, 'i')],
    ['job_offer_from', new RegExp(`\\b(?:job\\s+offer|offer\\s+letter)\\b[^.!?]{0,40}?\\bfrom\\s+${n}\\b`, 'i')],
    ['interview_org', new RegExp(`\\b(?:interview|phone screen|job application)\\b[^.!?]{0,80}?\\b(?:at|for|with)\\s+${n}\\b`, 'i')],
    ['applied_to', new RegExp(`\\bapplied\\s+(?:to|at)\\s+${n}\\b`, 'i')],
    ['left_org', new RegExp(`\\b(?:resigned\\s+from|laid\\s+off\\s+from|fired\\s+from)\\s+${n}\\b`, 'i')],
    // "joined X" only with employment fencing (date / role / team / end).
    ['joined_org', new RegExp(`\\bjoined\\s+${n}(?:['’]s\\s+team)?\\b(?=\\s+(?:as|in\\s+(?:\\d{4}|january|february|march|april|may|june|july|august|september|october|november|december)|on\\s|last\\b|this\\b|recently\\b|full[- ]time\\b|part[- ]time\\b|remotely\\b)|\\s*[.!?,;]|\\s*$)`, 'i')],
    ['joined_team_at', new RegExp(`\\bjoined\\b[^.!?]{0,40}?\\bteam\\s+at\\s+${n}\\b`, 'i')],
    // Employer/company apposition.
    ['employer_is', new RegExp(`\\b(?:my|our|the)\\s+employer\\s+(?:is\\s+)?${n}\\b`, 'i')],
    ['employer_named', new RegExp(`\\bemployer\\s+(?:called|named)\\s+${n}\\b`, 'i')],
    ['company_called', new RegExp(`\\b(?:company|startup|organization|organisation|firm|business)\\s+(?:called|named)\\s+${n}\\b`, 'i')],
    ['is_a_company', new RegExp(`\\b${n}\\s+is\\s+(?:an?\\s+)?(?:company|startup|organization|organisation|employer|business|firm|corporation)\\b`, 'i')],
    // "at X as a technician/engineer/…" — role apposition.
    ['role_at_org', new RegExp(`\\b(?:at|for)\\s+${n}\\s+as\\s+an?\\s+(?:[a-z-]+\\s+){0,3}(?:technician|engineer|manager|developer|designer|analyst|specialist|intern|contractor|employee)\\b`, 'i')],
  ];
  for (const [signal, re] of patterns) {
    if (re.test(context)) return signal;
  }
  return null;
}

export function hasOrganizationContext(name: string, context?: string | null): boolean {
  return organizationContextSignal(name, context) !== null;
}

/**
 * Single-token CamelCase compound ("AnySignal", "DarkStar") — brand-like.
 * Used only to *suppress* weaker mistypings (locative → place); it never
 * asserts organization on its own. Mc/Mac surnames are excluded.
 */
export function isBrandLikeCompound(name: string): boolean {
  const trimmed = name.trim();
  if (/\s/.test(trimmed)) return false;
  if (/^(mc|mac)/i.test(trimmed)) return false;
  return /^[A-Z][a-z]{1,}[A-Z][a-z]+$/.test(trimmed);
}

// ---------------------------------------------------------------------------
// Combined assessment (extraction-time gate)
// ---------------------------------------------------------------------------

export function assessExtractionCandidate(
  name: string,
  context?: string | null,
): ExtractionAssessment {
  const junk = junkEntityVerdict(name);
  if (junk.isJunk) {
    return {
      disposition: 'confirm_queue',
      suggestedType: 'unknown',
      signal: junk.signal,
      reason: junk.reason,
    };
  }
  const orgSignal = organizationContextSignal(name, context);
  if (orgSignal) {
    return {
      disposition: 'accept',
      suggestedType: 'organization',
      signal: `org_context:${orgSignal}`,
      reason: `"${name.trim()}" is described in organization/company terms — typed organization, never person.`,
    };
  }
  if (hasOrganizationSuffix(name)) {
    return {
      disposition: 'accept',
      suggestedType: 'organization',
      signal: 'org_suffix',
      reason: `"${name.trim()}" ends with an organization suffix — typed organization, never person.`,
    };
  }
  return {
    disposition: 'accept',
    suggestedType: 'unknown',
    signal: 'no_guard_signal',
    reason: '',
  };
}

// ---------------------------------------------------------------------------
// Retro-sweep proposals (confirm-only; shape/ids match characterSweep.ts)
// ---------------------------------------------------------------------------

export interface GuardSweepEntity {
  id: string;
  name: string;
  type: string;
  status?: string | null;
  summary?: string | null;
  subtitle?: string | null;
  evidenceText?: string | null;
  metadata?: Record<string, unknown> | null;
}

export type GuardProposalKind = 'archive_junk' | 'retype';

export interface GuardProposal {
  /** Same scheme as characterSweep: `sweep:<kind>:<entityId>:<target>`. */
  id: string;
  kind: GuardProposalKind;
  entityId: string;
  entityName: string;
  question: string;
  reason: string;
  evidence?: string;
  action:
    | { type: 'archive_junk'; archiveEntityId: string }
    | { type: 'retype'; fromType: string; toType: 'organization' };
}

function isArchived(entity: GuardSweepEntity): boolean {
  if (String(entity.status ?? '').toLowerCase() === 'archived') return true;
  const metadata = entity.metadata ?? {};
  return metadata.archived === true || metadata.lifecycle_status === 'archived';
}

function evidenceSnippet(entity: GuardSweepEntity): string | undefined {
  const text = [entity.evidenceText ?? '', entity.summary ?? '']
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return undefined;
  return text.length > 180 ? `${text.slice(0, 177)}…` : text;
}

/**
 * Retro-sweep over the existing roster: junk fragments already minted
 * as cards, and person-typed cards with organization evidence, become
 * confirm-queue proposals. Nothing mutates here; archived cards are
 * skipped; junk wins over retype (a fragment is not an org either).
 * Deterministic order: archive_junk before retype, then by name.
 */
export function buildExtractionGuardProposals(
  entities: GuardSweepEntity[],
): GuardProposal[] {
  const proposals: GuardProposal[] = [];
  for (const entity of entities) {
    if (!entity.id || isArchived(entity)) continue;
    const junk = junkEntityVerdict(entity.name);
    if (junk.isJunk) {
      proposals.push({
        id: `sweep:archive_junk:${entity.id}:archive`,
        kind: 'archive_junk',
        entityId: entity.id,
        entityName: entity.name,
        question: `👻 ${entity.name} looks like an extraction fragment, not a real card. Archive it? (Nothing is deleted.)`,
        reason: junk.reason,
        evidence: evidenceSnippet(entity),
        action: { type: 'archive_junk', archiveEntityId: entity.id },
      });
      continue;
    }
    if (entity.type === 'person') {
      const text = [entity.evidenceText ?? '', entity.summary ?? '', entity.subtitle ?? '']
        .filter(Boolean)
        .join('\n');
      const orgSignal = organizationContextSignal(entity.name, text);
      const suffix = hasOrganizationSuffix(entity.name);
      if (orgSignal || suffix) {
        proposals.push({
          id: `sweep:retype:${entity.id}:organization`,
          kind: 'retype',
          entityId: entity.id,
          entityName: entity.name,
          question: `👻 ${entity.name} is filed as a person, but it looks like an organization. Retype it?`,
          reason: suffix && !orgSignal
            ? `"${entity.name}" ends with an organization suffix, but the card is typed as a person — it will show up in people lists and people-who-matter.`
            : `Your lore describes ${entity.name} in organization/company terms, but the card is typed as a person — it will show up in people lists and people-who-matter.`,
          evidence: evidenceSnippet(entity),
          action: { type: 'retype', fromType: entity.type, toType: 'organization' },
        });
      }
    }
  }
  const kindOrder: Record<GuardProposalKind, number> = { archive_junk: 0, retype: 1 };
  return proposals.sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      a.entityName.localeCompare(b.entityName) ||
      a.entityId.localeCompare(b.entityId),
  );
}
