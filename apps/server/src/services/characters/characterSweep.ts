/**
 * Character sweep — pure proposal builder (no DB imports, no I/O).
 *
 * Wisp 👻 looks over the character graph and *proposes* cleanups; nothing
 * here mutates anything. The owner approves / rejects / edits each card
 * (see characterSweepService.ts, which regenerates these proposals
 * server-side and only mutates on an explicit decision).
 *
 * Proposal kinds:
 *  - merge_duplicate     same normalized name under two types (e.g. a
 *                        product/team filed once as a place, once as an
 *                        organization) → keep organization > person >
 *                        place, archive the other, transfer its aliases.
 *  - retype              a "person" that is really an organization
 *                        (employer evidence, org suffix) → organization.
 *  - archive_junk        extraction fragments ("In December",
 *                        "Grandma's Costco", "X's Friend from …") →
 *                        archive. Never delete.
 *  - relationship_signal blocked / casual one-night / ended, so known-
 *                        but-not-important people stay out of
 *                        people-who-matter. Importance never comes from
 *                        mention frequency.
 *  - subtitle            placeholder ("still being written"), missing, or
 *                        sensitive self-card subtitle → a neutral line
 *                        generated from references, editable by the owner.
 *
 * Deterministic: same entities in → same proposals out, same ids, same
 * order, regardless of input order. No owner-specific names are hardcoded.
 */

export type SweepEntityType = 'person' | 'organization' | 'place' | (string & {});

export interface SweepEntity {
  id: string;
  name: string;
  type: SweepEntityType;
  aliases?: string[];
  summary?: string | null;
  subtitle?: string | null;
  status?: string | null;
  metadata?: Record<string, unknown> | null;
  relationshipDepth?: string | null;
  mentionCount?: number | null;
  firstMention?: string | null;
  lastMention?: string | null;
  /** Extra text (e.g. journal snippets near the name) to scan for signals. */
  evidenceText?: string | null;
}

export type SweepProposalKind =
  | 'retype'
  | 'merge_duplicate'
  | 'archive_junk'
  | 'relationship_signal'
  | 'subtitle';

export type RelationshipSignal = 'blocked' | 'casual_one_night' | 'ended';

export const RELATIONSHIP_SIGNALS: readonly RelationshipSignal[] = [
  'blocked',
  'casual_one_night',
  'ended',
];

export type SweepAction =
  | { type: 'retype'; fromType: string; toType: 'organization' }
  | {
      type: 'merge_duplicate';
      keepEntityId: string;
      keepEntityName: string;
      keepType: string;
      archiveEntityId: string;
      transferAliases: string[];
    }
  | { type: 'archive_junk'; archiveEntityId: string }
  | { type: 'relationship_signal'; signal: RelationshipSignal }
  | { type: 'subtitle'; subtitle: string; previousSubtitle: string | null };

export type SweepConfidence = 'high' | 'review';

export interface SweepProposal {
  /** Deterministic: `sweep:<kind>:<entityId>:<target>`. */
  id: string;
  kind: SweepProposalKind;
  /**
   * 'high' = obvious fix, eligible for one-tap bulk approve.
   * 'review' = ambiguous, stays a manual card. Assigned by the builder
   * from the trigger evidence, never by the client.
   */
  confidence: SweepConfidence;
  confidenceReason: string;
  entityId: string;
  entityName: string;
  /** Wisp 👻, plain language, one question the owner can answer in a tap. */
  question: string;
  reason: string;
  evidence?: string;
  action: SweepAction;
  editable?: {
    field: 'subtitle' | 'signal';
    value: string;
    options?: string[];
  };
}

/** Subtitle length cap, shared with the service's edit validation. */
export const MAX_SUBTITLE_LENGTH = 140;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function normalizeSweepName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

function proposalId(kind: SweepProposalKind, entityId: string, target: string): string {
  return `sweep:${kind}:${entityId}:${target}`;
}

function isArchived(entity: SweepEntity): boolean {
  if (String(entity.status ?? '').toLowerCase() === 'archived') return true;
  const metadata = entity.metadata ?? {};
  return metadata.archived === true || metadata.lifecycle_status === 'archived';
}

/** Short snippet around the first match, for the card's evidence line. */
function snippetAround(text: string, matchIndex: number, matchLength: number): string {
  const start = Math.max(0, matchIndex - 60);
  const end = Math.min(text.length, matchIndex + matchLength + 60);
  const slice = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`;
}

function firstMatch(
  text: string,
  pattern: RegExp,
): { index: number; text: string; snippet: string } | null {
  const match = pattern.exec(text);
  if (!match) return null;
  return {
    index: match.index,
    text: match[0],
    snippet: snippetAround(text, match.index, match[0].length),
  };
}

/**
 * Flatten metadata to scannable text, skipping our own bookkeeping so a
 * recorded decision can never re-trigger the proposal it decided.
 */
function metadataText(metadata: Record<string, unknown> | null | undefined): string {
  if (!metadata) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (key === 'sweep_decisions' || key === 'sweep_undo_log') continue;
    if (typeof value === 'string') parts.push(`${key}: ${value}`);
    else if (Array.isArray(value)) {
      const strings = value.filter((v): v is string => typeof v === 'string');
      if (strings.length) parts.push(`${key}: ${strings.join(', ')}`);
    }
  }
  return parts.join('\n');
}

function entityText(entity: SweepEntity): string {
  return [entity.summary ?? '', entity.subtitle ?? '', entity.evidenceText ?? '']
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Junk detection
// ---------------------------------------------------------------------------

const FRAGMENT_START = /^(In|On|The|At) [A-Z]/;
const FRIEND_FROM = /['’]s [Ff]riend from\b/;
const POSSESSIVE = /^.+['’]s\s+\S/;
const ALIAS_ONLY_JUNK = /^(in|on|the|at|and|of|a|an|to|from)$/i;

function junkReason(
  entity: SweepEntity,
): { reason: string; confidence: SweepConfidence } | null {
  const name = entity.name.trim();
  if (!name || !/[a-z]/i.test(name)) {
    return { reason: 'This card has no real name — it looks like an extraction fragment.', confidence: 'high' };
  }
  if (ALIAS_ONLY_JUNK.test(name)) {
    return { reason: `"${name}" is a fragment word, not a person, place, or organization.`, confidence: 'high' };
  }
  if (FRAGMENT_START.test(name)) {
    return { reason: `"${name}" reads like the start of a sentence, not a name — likely an extraction fragment.`, confidence: 'high' };
  }
  if (FRIEND_FROM.test(name)) {
    return { reason: `"${name}" describes someone through somebody else instead of naming them.`, confidence: 'review' };
  }
  if (POSSESSIVE.test(name) && (entity.type === 'place' || entity.type === 'organization')) {
    // Possessive places can be real ("Mom's House") — manual review.
    return { reason: `"${name}" is a possessive description, not a ${entity.type === 'place' ? 'place' : 'organization'} of its own.`, confidence: 'review' };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Retype: person → organization
// ---------------------------------------------------------------------------

const ORG_SUFFIX = /\b(Inc|LLC|Technologies|Labs|Systems)\.?$/i;
const ORG_EVIDENCE =
  /\b(employer|company|works at|work at|working at|hired by|job at|organization)\b/gi;

/**
 * A "works at / hired by / job at / employer is …" match only counts when
 * it points at *this* entity. "Luis works at Northwind" must not retype
 * Luis; "your employer" / "works at Northwind" on Northwind's own card
 * must. So: if a capitalized name follows the match and it isn't this
 * entity's name, the evidence is about somebody else — skip that match.
 */
function orgEvidence(entity: SweepEntity): string | null {
  const text = [entityText(entity), metadataText(entity.metadata)]
    .filter(Boolean)
    .join('\n');
  if (!text) return null;
  const ownName = normalizeSweepName(entity.name);
  ORG_EVIDENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ORG_EVIDENCE.exec(text)) !== null) {
    const after = text.slice(match.index + match[0].length);
    const following = /^[\s:,\-—]*(?:is\s+|at\s+|by\s+)?([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*)*)/.exec(
      after,
    );
    if (following) {
      const followingName = normalizeSweepName(following[1]);
      const ownTokens = new Set(ownName.split(' '));
      const pointsElsewhere =
        followingName !== ownName &&
        !followingName.split(' ').some((token) => ownTokens.has(token));
      if (pointsElsewhere) continue;
    }
    return snippetAround(text, match.index, match[0].length);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Relationship signals
// ---------------------------------------------------------------------------

const SIGNAL_PATTERNS: Array<{
  signal: RelationshipSignal;
  pattern: RegExp;
  question: (name: string) => string;
  reason: string;
}> = [
  {
    signal: 'blocked',
    pattern: /\bblocked\b/i,
    question: (name) =>
      `👻 Keep ${name} in your lore, but mark blocked so they stay out of people-who-matter?`,
    reason:
      'Your lore mentions blocking them. Blocked people stay in the record, but out of people-who-matter and biography highlights.',
  },
  {
    signal: 'casual_one_night',
    pattern: /\bone[-\s]night\b/i,
    question: (name) =>
      `👻 Keep ${name} in your lore, but mark it a casual one-night thing so they stay out of people-who-matter?`,
    reason:
      'Your lore describes this as a one-night thing. Casual connections stay in the record, but out of people-who-matter.',
  },
  {
    signal: 'ended',
    pattern: /\bended\b|\bex-[a-z]/i,
    question: (name) =>
      `👻 Mark ${name} as ended, so your lore stops treating them like a current connection?`,
    reason:
      'Your lore describes this connection as ended. Marking it keeps the history honest without deleting anything.',
  },
];

function existingSignals(entity: SweepEntity): Set<string> {
  const raw = entity.metadata?.relationship_signals;
  const signals = new Set<string>();
  if (!Array.isArray(raw)) return signals;
  for (const entry of raw) {
    if (typeof entry === 'string') signals.add(entry.toLowerCase());
    else if (entry && typeof entry === 'object') {
      const value = (entry as Record<string, unknown>).signal;
      if (typeof value === 'string') signals.add(value.toLowerCase());
    }
  }
  // Synonyms other writers may have used for the same signal.
  if (signals.has('casual') || signals.has('one_night') || signals.has('one-night')) {
    signals.add('casual_one_night');
  }
  return signals;
}

// ---------------------------------------------------------------------------
// Subtitles
// ---------------------------------------------------------------------------

const PLACEHOLDER_SUBTITLE = /still being written/i;
const SENSITIVE_SELF_SUBTITLE = /\b(EDD|certifying|unemployed)\b/i;

function isSelfCard(entity: SweepEntity): boolean {
  const metadata = entity.metadata ?? {};
  return (
    metadata.is_self === true ||
    metadata.self === true ||
    /^you\b/i.test(entity.name.trim())
  );
}

function monthYear(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const DEPTH_LABELS: Record<string, string> = {
  family: 'Family',
  close: 'Close to you',
  known: 'Known to you',
  casual: 'A casual connection',
  acquaintance: 'An acquaintance',
};

/**
 * Neutral subtitle generated from references only (depth, mention count,
 * first/last mention) — never from summary text, which may carry exactly
 * the stale or sensitive framing being replaced.
 */
export function generateSweepSubtitle(entity: SweepEntity): string {
  const parts: string[] = [];
  const depth = entity.relationshipDepth?.toLowerCase();
  if (depth && DEPTH_LABELS[depth]) parts.push(DEPTH_LABELS[depth]);

  const first = monthYear(entity.firstMention);
  const last = monthYear(entity.lastMention);
  if (first && last && first !== last) parts.push(`in your lore ${first} – ${last}`);
  else if (first) parts.push(`in your lore since ${first}`);

  const mentions = entity.mentionCount ?? 0;
  if (mentions > 0) {
    parts.push(`${mentions} mention${mentions === 1 ? '' : 's'}`);
  }

  if (parts.length === 0) {
    return isSelfCard(entity)
      ? 'The main character of this lore 👻'
      : 'Part of your lore';
  }
  const joined = parts.join(' · ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function subtitleProposal(entity: SweepEntity): SweepProposal | null {
  const subtitle = entity.subtitle?.trim() ?? '';
  const mentions = entity.mentionCount ?? 0;
  let reason: string | null = null;
  const confidence: SweepConfidence = 'review';

  if (subtitle && PLACEHOLDER_SUBTITLE.test(subtitle)) {
    reason =
      'This subtitle is placeholder text ("still being written") — it reads unfinished on the card.';
  } else if (!subtitle && mentions > 0) {
    reason = `${entity.name} shows up in your lore but has no subtitle yet.`;
  } else if (subtitle && isSelfCard(entity) && SENSITIVE_SELF_SUBTITLE.test(subtitle)) {
    reason =
      'Your own card leads with sensitive, stale framing. That stays in your references — the headline should be neutral.';
    confidence = 'review';
  }
  if (!reason) return null;

  const generated = generateSweepSubtitle(entity).slice(0, MAX_SUBTITLE_LENGTH);
  return {
    id: proposalId('subtitle', entity.id, 'subtitle'),
    kind: 'subtitle',
    confidence,
    confidenceReason:
      'Subtitle wording is a truth/taste judgment — only you confirm it.',
    entityId: entity.id,
    entityName: entity.name,
    question: `👻 Give ${entity.name} this subtitle instead? You can edit it first.`,
    reason,
    evidence: subtitle || undefined,
    action: {
      type: 'subtitle',
      subtitle: generated,
      previousSubtitle: subtitle || null,
    },
    editable: { field: 'subtitle', value: generated },
  };
}

// ---------------------------------------------------------------------------
// Duplicate merge
// ---------------------------------------------------------------------------

const TYPE_RANK: Record<string, number> = {
  organization: 0,
  person: 1,
  place: 2,
};

function typeRank(type: string): number {
  return TYPE_RANK[type] ?? 3;
}

function duplicateProposals(
  active: SweepEntity[],
): { proposals: SweepProposal[]; archivedIds: Set<string> } {
  const groups = new Map<string, SweepEntity[]>();
  for (const entity of active) {
    const key = normalizeSweepName(entity.name);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(entity);
    groups.set(key, group);
  }

  const proposals: SweepProposal[] = [];
  const archivedIds = new Set<string>();

  for (const group of groups.values()) {
    const types = new Set(group.map((e) => e.type));
    if (group.length < 2 || types.size < 2) continue;

    const sorted = [...group].sort(
      (a, b) =>
        typeRank(a.type) - typeRank(b.type) ||
        (b.mentionCount ?? 0) - (a.mentionCount ?? 0) ||
        a.id.localeCompare(b.id),
    );
    const keeper = sorted[0];
    const keeperAliases = new Set(
      [keeper.name, ...(keeper.aliases ?? [])].map((a) => a.toLowerCase()),
    );

    for (const duplicate of sorted.slice(1)) {
      archivedIds.add(duplicate.id);
      const transferAliases = [
        ...(duplicate.name.toLowerCase() !== keeper.name.toLowerCase()
          ? [duplicate.name]
          : []),
        ...(duplicate.aliases ?? []),
      ].filter(
        (alias, index, all) =>
          alias.trim() &&
          !keeperAliases.has(alias.toLowerCase()) &&
          all.findIndex((a) => a.toLowerCase() === alias.toLowerCase()) === index,
      );
      proposals.push({
        id: proposalId('merge_duplicate', duplicate.id, keeper.id),
        kind: 'merge_duplicate',
        confidence: 'high',
        confidenceReason: 'Mechanical: same normalized name filed under two types.',
        entityId: duplicate.id,
        entityName: duplicate.name,
        question: `👻 ${duplicate.name} exists twice — as a ${duplicate.type} and as an ${keeper.type === 'organization' ? 'organization' : keeper.type}. Keep the ${keeper.type} card and archive the ${duplicate.type} one?`,
        reason: `Same name filed under two types. Keeping the ${keeper.type} card, archiving the ${duplicate.type} card (never deleting), and moving its aliases over.`,
        action: {
          type: 'merge_duplicate',
          keepEntityId: keeper.id,
          keepEntityName: keeper.name,
          keepType: keeper.type,
          archiveEntityId: duplicate.id,
          transferAliases,
        },
      });
    }
  }

  return { proposals, archivedIds };
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

const KIND_ORDER: Record<SweepProposalKind, number> = {
  merge_duplicate: 0,
  retype: 1,
  archive_junk: 2,
  relationship_signal: 3,
  subtitle: 4,
};

/**
 * Build every sweep proposal for a set of entities. Archived entities are
 * skipped entirely. Precedence per entity, so one card never gets a pile
 * of conflicting asks: merge-archive > junk > retype > signal + subtitle
 * (signal and subtitle may co-exist).
 */
export function buildSweepProposals(entities: SweepEntity[]): SweepProposal[] {
  const active = entities.filter((entity) => entity.id && entity.name && !isArchived(entity));
  const proposals: SweepProposal[] = [];

  const { proposals: merges, archivedIds } = duplicateProposals(active);
  proposals.push(...merges);

  for (const entity of active) {
    if (archivedIds.has(entity.id)) continue;

    const junk = junkReason(entity);
    if (junk) {
      proposals.push({
        id: proposalId('archive_junk', entity.id, 'archive'),
        kind: 'archive_junk',
        confidence: junk.confidence,
        confidenceReason:
          junk.confidence === 'high'
            ? 'Mechanical: fragment syntax, not a real name.'
            : 'This could be a real person/place — your call.',
        entityId: entity.id,
        entityName: entity.name,
        question: `👻 Archive "${entity.name}"? It stays in your lore, just out of search and people lists.`,
        reason: junk.reason,
        action: { type: 'archive_junk', archiveEntityId: entity.id },
      });
      continue;
    }

    if (entity.type === 'person') {
      const suffix = ORG_SUFFIX.test(entity.name.trim());
      const evidence = suffix ? undefined : orgEvidence(entity) ?? undefined;
      if (suffix || evidence) {
        proposals.push({
          id: proposalId('retype', entity.id, 'organization'),
          kind: 'retype',
          confidence: suffix ? 'high' : 'review',
          confidenceReason: suffix
            ? 'Mechanical: organization suffix on a person card.'
            : 'Employer evidence is a truth judgment — only you confirm it.',
          entityId: entity.id,
          entityName: entity.name,
          question: `👻 ${entity.name} is filed as a person, but it looks like an organization. Retype it?`,
          reason: suffix
            ? `"${entity.name}" ends with an organization suffix, but the card is typed as a person — it will show up in people lists and people-who-matter.`
            : `Your lore describes ${entity.name} in organization terms, but the card is typed as a person — it will show up in people lists and people-who-matter.`,
          evidence,
          action: { type: 'retype', fromType: entity.type, toType: 'organization' },
        });
        continue;
      }

      const already = existingSignals(entity);
      const text = entityText(entity);
      for (const { signal, pattern, question, reason } of SIGNAL_PATTERNS) {
        if (already.has(signal)) continue;
        const match = firstMatch(text, pattern);
        if (!match) continue;
        proposals.push({
          id: proposalId('relationship_signal', entity.id, signal),
          kind: 'relationship_signal',
          confidence: 'review',
          confidenceReason:
            'Relationship/importance is your truth to confirm, never auto-applied.',
          entityId: entity.id,
          entityName: entity.name,
          question: question(entity.name),
          reason,
          evidence: match.snippet,
          action: { type: 'relationship_signal', signal },
          editable: {
            field: 'signal',
            value: signal,
            options: [...RELATIONSHIP_SIGNALS],
          },
        });
      }
    }

    const subtitle = subtitleProposal(entity);
    if (subtitle) proposals.push(subtitle);
  }

  return proposals.sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.entityName.localeCompare(b.entityName) ||
      a.id.localeCompare(b.id),
  );
}

// ---------------------------------------------------------------------------
// Bulk grouping
// ---------------------------------------------------------------------------

export interface SweepGroupSummary {
  kind: SweepProposalKind;
  total: number;
  obvious: number;
  review: number;
}

export interface SweepSummary {
  total: number;
  obvious: number;
  review: number;
  groups: SweepGroupSummary[];
}

/** Group proposals by kind + confidence for the bulk-approve summary. */
export function summarizeSweepProposals(proposals: SweepProposal[]): SweepSummary {
  const byKind = new Map<SweepProposalKind, SweepGroupSummary>();
  let obvious = 0;
  for (const proposal of proposals) {
    const group =
      byKind.get(proposal.kind) ??
      { kind: proposal.kind, total: 0, obvious: 0, review: 0 };
    group.total += 1;
    if (proposal.confidence === 'high') {
      group.obvious += 1;
      obvious += 1;
    } else {
      group.review += 1;
    }
    byKind.set(proposal.kind, group);
  }
  return {
    total: proposals.length,
    obvious,
    review: proposals.length - obvious,
    groups: [...byKind.values()].sort(
      (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
    ),
  };
}
