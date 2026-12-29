/**
 * Character sweep — DB layer.
 *
 * loadSweepProposals is read-only: it loads entities across characters /
 * locations / organizations, adds bounded journal evidence for blocked /
 * one-night signals, builds proposals with the pure builder, and filters
 * out anything the owner already decided.
 *
 * decideSweepProposal regenerates proposals server-side and matches by
 * deterministic id — the client never supplies the action payload, so a
 * stale or tampered card cannot mutate anything the builder didn't
 * propose. Only approve / edit mutate; reject records the decision and
 * nothing else. Every decision stores a snapshot of the previous values
 * in metadata.sweep_decisions[proposalId] so undoSweepDecision can
 * restore them exactly. Archiving is the strongest action taken here —
 * nothing is ever deleted.
 *
 * Reflection contract: an approval must change what the lists read, not
 * just stamp sweep metadata. Retype creates/finds the organization row
 * and marks the character `reclassified` (the canonical reclassify
 * reflection); archive writes the soft-archive flags every list loader
 * filters on (plus Places' migration/visibility flags for locations)
 * and busts the organization list cache. Approvals recorded before
 * this contract are reflected by the list loaders' metadata filters
 * and by repairSweepReflections, which replays approved archive/retype
 * decisions chronologically. Decision history is read back from the
 * recorded decisions, so any past decision — not just the last — can
 * be undone.
 */
import { logger } from '../../logger';
import { supabaseAdmin } from '../supabaseClient';
import { isArchivedRecord } from '../reviewableRecord';
import {
  buildSweepProposals,
  normalizeSweepName,
  summarizeSweepProposals,
  type SweepSummary,
  MAX_SUBTITLE_LENGTH,
  RELATIONSHIP_SIGNALS,
  type RelationshipSignal,
  type SweepEntity,
  type SweepProposal,
} from './characterSweep';

type SweepTable = 'characters' | 'locations' | 'organizations';

interface SweepRow {
  table: SweepTable;
  id: string;
  name: string;
  /** characters.alias column; null for locations/organizations. */
  alias: string[] | null;
  /** characters.status column; null for locations/organizations. */
  status: string | null;
  /** characters.relationship_depth column; null otherwise. */
  relationshipDepth: string | null;
  metadata: Record<string, unknown>;
  entity: SweepEntity;
}

export type SweepDecision = 'approve' | 'reject' | 'edit';

export interface SweepDecisionResult {
  proposalId: string;
  decision: SweepDecision;
  applied: boolean;
  reason?: 'not_found' | 'already_decided';
  proposal?: SweepProposal;
}

export interface SweepUndoResult {
  proposalId: string;
  undone: boolean;
  reason?: 'not_found';
}

const PAGE = 1000;
/** Bounded journal scan: at most this many rows per signal pattern. */
const JOURNAL_EVIDENCE_LIMIT = 200;
/** Bounded mention aggregate over character_memories. */
const MENTION_SCAN_LIMIT = 10000;
/** Characters of context either side of a signal word that still count
 *  as "near the name". */
const EVIDENCE_WINDOW = 160;

const SIGNAL_JOURNAL_PATTERNS = ['blocked', 'one night', 'one-night'];

// ---------------------------------------------------------------------------
// Loading (read-only)
// ---------------------------------------------------------------------------

async function loadTableRows(
  userId: string,
  table: SweepTable,
  columns: string,
): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Array<Record<string, unknown>>));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

function asMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : [];
}

function subtitleFromMetadata(metadata: Record<string, unknown>): string | null {
  if (typeof metadata.witty_tagline === 'string' && metadata.witty_tagline.trim()) {
    return metadata.witty_tagline;
  }
  if (typeof metadata.character_blurb === 'string' && metadata.character_blurb.trim()) {
    return metadata.character_blurb;
  }
  return null;
}

function toSweepRow(table: SweepTable, raw: Record<string, unknown>): SweepRow {
  const metadata = asMetadata(raw.metadata);
  const id = String(raw.id);
  const name = String(raw.name ?? '');
  const alias = table === 'characters' ? asStringArray(raw.alias) : null;
  const aliases = alias ?? asStringArray(metadata.aliases);
  const status =
    table === 'characters'
      ? typeof raw.status === 'string'
        ? raw.status
        : null
      : metadata.archived === true || metadata.lifecycle_status === 'archived'
        ? 'archived'
        : null;
  const relationshipDepth =
    table === 'characters' && typeof raw.relationship_depth === 'string'
      ? raw.relationship_depth
      : typeof metadata.relationship_depth === 'string'
        ? metadata.relationship_depth
        : null;
  const type =
    table === 'locations'
      ? 'place'
      : table === 'organizations'
        ? 'organization'
        : typeof metadata.entity_type === 'string'
          ? metadata.entity_type
          : 'person';
  const mentionCount =
    typeof metadata.mention_count === 'number'
      ? metadata.mention_count
      : typeof metadata.memory_count === 'number'
        ? metadata.memory_count
        : null;

  return {
    table,
    id,
    name,
    alias,
    status,
    relationshipDepth,
    metadata,
    entity: {
      id,
      name,
      type,
      aliases,
      summary: typeof raw.summary === 'string' ? raw.summary : null,
      subtitle: subtitleFromMetadata(metadata),
      status,
      metadata,
      relationshipDepth,
      mentionCount,
      firstMention:
        typeof metadata.first_mention === 'string' ? metadata.first_mention : null,
      lastMention:
        typeof metadata.last_mention === 'string' ? metadata.last_mention : null,
    },
  };
}

async function loadSweepRows(userId: string): Promise<SweepRow[]> {
  const [characters, locations, organizations] = await Promise.all([
    loadTableRows(
      userId,
      'characters',
      'id, name, alias, metadata, status, summary, relationship_depth',
    ),
    loadTableRows(userId, 'locations', 'id, name, metadata'),
    loadTableRows(userId, 'organizations', 'id, name, metadata'),
  ]);
  return [
    ...characters.map((row) => toSweepRow('characters', row)),
    ...locations.map((row) => toSweepRow('locations', row)),
    ...organizations.map((row) => toSweepRow('organizations', row)),
  ];
}

/**
 * Mention counts / first-last from character_memories links, bounded.
 * created_at is when the link was made, so these dates are a proxy for
 * subtitle generation only — never presented as occurred dates.
 * Existing metadata counts win; this only fills gaps.
 */
async function fillMentionStats(userId: string, rows: SweepRow[]): Promise<void> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const stats = new Map<string, { count: number; first: string; last: string }>();
  try {
    // Scoped to this user's character ids (character_memories has no
    // user_id filter in existing read paths), chunked like references.
    const characterIds = rows
      .filter((row) => row.table === 'characters')
      .map((row) => row.id);
    let scanned = 0;
    outer: for (let i = 0; i < characterIds.length; i += 200) {
      const chunk = characterIds.slice(i, i + 200);
      for (let offset = 0; ; offset += PAGE) {
        if (scanned >= MENTION_SCAN_LIMIT) break outer;
        const { data, error } = await supabaseAdmin
          .from('character_memories')
          .select('character_id, created_at')
          .in('character_id', chunk)
          .order('created_at', { ascending: true })
          .range(offset, offset + PAGE - 1);
        if (error) throw error;
        const batch = (data ?? []) as Array<{
          character_id: string;
          created_at: string | null;
        }>;
        scanned += batch.length;
        for (const link of batch) {
        if (!byId.has(link.character_id)) continue;
        const at = link.created_at ?? '';
        const current = stats.get(link.character_id);
        if (!current) {
          stats.set(link.character_id, { count: 1, first: at, last: at });
        } else {
          current.count += 1;
          if (at && (!current.first || at < current.first)) current.first = at;
          if (at && at > current.last) current.last = at;
        }
      }
        if (batch.length < PAGE) break;
      }
    }
    if (scanned >= MENTION_SCAN_LIMIT) {
      logger.warn({ userId }, 'character sweep mention scan hit its bound; counts are partial');
    }
  } catch (err) {
    logger.warn({ err, userId }, 'character sweep mention stats failed; continuing without');
    return;
  }
  for (const [id, stat] of stats) {
    const row = byId.get(id);
    if (!row) continue;
    if (row.entity.mentionCount == null) row.entity.mentionCount = stat.count;
    if (!row.entity.firstMention && stat.first) row.entity.firstMention = stat.first;
    if (!row.entity.lastMention && stat.last) row.entity.lastMention = stat.last;
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Bounded journal evidence: rows mentioning blocked / one-night, kept
 * only when a person's name or alias appears near the signal word, so
 * "blocked the doorway" next to nobody proposes nothing. Snippets are
 * attached as evidenceText for the pure builder. Read-only; failures
 * degrade to summary/subtitle evidence only.
 */
async function fillJournalEvidence(userId: string, rows: SweepRow[]): Promise<void> {
  const people = rows.filter(
    (row) => row.entity.type === 'person' && row.status !== 'archived',
  );
  if (people.length === 0) return;

  const journalRows = new Map<string, string>();
  for (const pattern of SIGNAL_JOURNAL_PATTERNS) {
    try {
      const { data, error } = await supabaseAdmin
        .from('journal_entries')
        .select('id, content, summary')
        .eq('user_id', userId)
        .ilike('content', `%${pattern}%`)
        .order('date', { ascending: false })
        .limit(JOURNAL_EVIDENCE_LIMIT);
      if (error) throw error;
      for (const row of (data ?? []) as Array<{
        id: string;
        content: string | null;
        summary: string | null;
      }>) {
        if (!journalRows.has(row.id)) {
          journalRows.set(row.id, `${row.content ?? ''}\n${row.summary ?? ''}`);
        }
      }
    } catch (err) {
      logger.warn({ err, userId, pattern }, 'character sweep journal evidence query failed');
    }
  }
  if (journalRows.size === 0) return;

  const signalWord = /\b(blocked|one[-\s]night)\b/gi;
  for (const row of people) {
    const names = [row.name, ...(row.entity.aliases ?? [])]
      .map((n) => n.trim())
      .filter((n) => n.length >= 3);
    if (names.length === 0) continue;
    const namePattern = new RegExp(
      `(?<![\\p{L}\\p{N}])(${names.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
      'iu',
    );
    const snippets: string[] = [];
    for (const text of journalRows.values()) {
      signalWord.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = signalWord.exec(text)) !== null) {
        const window = text.slice(
          Math.max(0, match.index - EVIDENCE_WINDOW),
          match.index + match[0].length + EVIDENCE_WINDOW,
        );
        if (namePattern.test(window)) {
          snippets.push(window.replace(/\s+/g, ' ').trim());
          break;
        }
      }
      if (snippets.length >= 3) break;
    }
    if (snippets.length) row.entity.evidenceText = snippets.join('\n');
  }
}

function decidedProposalIds(rows: SweepRow[]): Set<string> {
  const decided = new Set<string>();
  for (const row of rows) {
    const decisions = row.metadata.sweep_decisions;
    if (decisions && typeof decisions === 'object' && !Array.isArray(decisions)) {
      for (const proposalId of Object.keys(decisions)) decided.add(proposalId);
    }
  }
  return decided;
}

async function loadRowsWithEvidence(userId: string): Promise<SweepRow[]> {
  const rows = await loadSweepRows(userId);
  await Promise.all([fillMentionStats(userId, rows), fillJournalEvidence(userId, rows)]);
  return rows;
}

/** Read-only: current proposals, minus anything already decided. */
export async function loadSweepProposals(userId: string): Promise<SweepProposal[]> {
  const rows = await loadRowsWithEvidence(userId);
  const decided = decidedProposalIds(rows);
  return buildSweepProposals(rows.map((row) => row.entity)).filter(
    (proposal) => !decided.has(proposal.id),
  );
}

// ---------------------------------------------------------------------------
// Snapshots (audit / undo)
// ---------------------------------------------------------------------------

/** Metadata keys a sweep decision may touch; snapshotted before mutation. */
const SNAPSHOT_METADATA_KEYS = [
  'entity_type',
  'archived',
  'lifecycle_status',
  'archived_at',
  'archived_reason',
  'relationship_signals',
  'relationship_depth',
  'reclassified_from',
  'reclassified_to',
  'reclassified_at',
  'reclassified_target_id',
  'place_book_visible',
  'migration_status',
  'character_blurb',
  'witty_tagline',
  'aliases',
] as const;

interface ValueSnapshot {
  present: boolean;
  value: unknown;
}

interface RowSnapshot {
  table: SweepTable;
  entityId: string;
  status?: ValueSnapshot;
  alias?: ValueSnapshot;
  relationshipDepth?: ValueSnapshot;
  metadata: Record<string, ValueSnapshot>;
}

interface DecisionRecord {
  decision: SweepDecision;
  batch_id?: string;
  decided_at: string;
  kind: string;
  entity_id: string;
  edited_value?: string;
  snapshot: { primary: RowSnapshot; keeper?: RowSnapshot };
  /**
   * Retype target organization. `created` = this decision (or its
   * reflection repair) created the org row, so undo archives it
   * (never deletes); a pre-existing org is left alone unless this
   * decision un-archived it, in which case `snapshot` restores it.
   */
  target?: { entityId: string; created: boolean; snapshot?: RowSnapshot };
}

function snapshotRow(row: SweepRow): RowSnapshot {
  const metadata: Record<string, ValueSnapshot> = {};
  for (const key of SNAPSHOT_METADATA_KEYS) {
    metadata[key] =
      key in row.metadata
        ? { present: true, value: row.metadata[key] }
        : { present: false, value: null };
  }
  const snapshot: RowSnapshot = { table: row.table, entityId: row.id, metadata };
  if (row.table === 'characters') {
    snapshot.status = { present: row.status != null, value: row.status };
    snapshot.alias = { present: row.alias != null, value: row.alias };
    snapshot.relationshipDepth = {
      present: row.relationshipDepth != null,
      value: row.relationshipDepth,
    };
  }
  return snapshot;
}

async function updateRow(
  userId: string,
  row: SweepRow,
  patch: {
    status?: string | null;
    alias?: string[] | null;
    relationshipDepth?: string | null;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  const update: Record<string, unknown> = { metadata: patch.metadata };
  if (row.table === 'characters') {
    // updated_at is a verified characters column; not assumed elsewhere.
    update.updated_at = new Date().toISOString();
    if ('status' in patch) update.status = patch.status;
    if ('alias' in patch) update.alias = patch.alias;
    if ('relationshipDepth' in patch) update.relationship_depth = patch.relationshipDepth;
  }
  const { error } = await supabaseAdmin
    .from(row.table)
    .update(update)
    .eq('id', row.id)
    .eq('user_id', userId);
  if (error) throw error;
}

function archivedMetadata(
  metadata: Record<string, unknown>,
  reason: string,
  table?: SweepTable,
): Record<string, unknown> {
  return {
    ...metadata,
    archived: true,
    lifecycle_status: 'archived',
    archived_at: new Date().toISOString(),
    archived_reason: reason,
    // Places list filters migration_status / place_book_visible, not
    // the soft-archive flags alone — write its canonical hide too.
    ...(table === 'locations'
      ? { migration_status: 'archived', place_book_visible: false }
      : {}),
  };
}

/**
 * The Groups list is cached per user (30s TTL) and only the
 * organization service's own mutations bust it. Sweep writes go
 * straight to the tables, so bust it explicitly or an approved
 * archive/retype keeps showing until the TTL expires. Best-effort:
 * the list loaders' archived filter is the correctness floor.
 */
async function invalidateOrganizationListCache(userId: string): Promise<void> {
  try {
    const { organizationService } = await import('../organizationService');
    organizationService.invalidateOrganizations(userId);
  } catch (err) {
    logger.warn({ err, userId }, 'character sweep org cache invalidation skipped');
  }
}

function withDecision(
  metadata: Record<string, unknown>,
  proposalId: string,
  record: DecisionRecord,
): Record<string, unknown> {
  const existing =
    metadata.sweep_decisions &&
    typeof metadata.sweep_decisions === 'object' &&
    !Array.isArray(metadata.sweep_decisions)
      ? (metadata.sweep_decisions as Record<string, unknown>)
      : {};
  return {
    ...metadata,
    sweep_decisions: { ...existing, [proposalId]: record },
  };
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

function validateEditedValue(
  proposal: SweepProposal,
  decision: SweepDecision,
  editedValue: string | undefined,
): string | undefined {
  if (decision !== 'edit') return undefined;
  if (!proposal.editable) {
    throw new Error(`Proposal ${proposal.id} is not editable; approve or reject it.`);
  }
  const value = editedValue?.trim() ?? '';
  if (!value) throw new Error('Edited value must not be empty.');
  if (proposal.editable.field === 'subtitle') {
    if (value.length > MAX_SUBTITLE_LENGTH) {
      throw new Error(`Subtitle must be ${MAX_SUBTITLE_LENGTH} characters or fewer.`);
    }
  } else if (!(RELATIONSHIP_SIGNALS as readonly string[]).includes(value)) {
    throw new Error(
      `Signal must be one of: ${RELATIONSHIP_SIGNALS.join(', ')}.`,
    );
  }
  return value;
}

interface RetypeTarget {
  entityId: string;
  created: boolean;
  snapshot?: RowSnapshot;
}

/**
 * Canonical retype reflection: the organization must exist as an
 * organizations row (Groups reads that table — a metadata.entity_type
 * stamp on the character row never showed there), through the
 * organization service so dedupe-by-name and cache invalidation match
 * every other reclassify path. A pre-existing archived org with this
 * name is un-archived: the owner just approved it as an organization.
 * Its prior state is snapshotted so undo can restore it exactly.
 */
async function ensureOrganizationForRetype(
  userId: string,
  rows: SweepRow[],
  primary: SweepRow,
): Promise<RetypeTarget> {
  const { organizationService } = await import('../organizationService');
  const org = await organizationService.createOrganization(userId, {
    name: primary.name,
    aliases: primary.alias ?? [],
    description:
      primary.entity.summary ?? `Retyped from character card: ${primary.name}`,
    metadata: {
      reclassified_from: 'character',
      reclassified_from_character_id: primary.id,
      reclassified_at: new Date().toISOString(),
      sweep_retype: true,
    },
  });
  const orgId = String(org.id);
  const orgMetadata = (org.metadata ?? {}) as Record<string, unknown>;
  // createOrganization dedupes by name: provenance naming this character
  // means this retype line created the row; anything else pre-existed.
  const created = orgMetadata.reclassified_from_character_id === primary.id;
  const existingRow = rows.find((row) => row.table === 'organizations' && row.id === orgId);
  let snapshot: RowSnapshot | undefined;
  if (isArchivedRecord(orgMetadata, org.status)) {
    const rowForSnapshot: SweepRow =
      existingRow ??
      ({
        table: 'organizations',
        id: orgId,
        name: primary.name,
        alias: null,
        status: null,
        relationshipDepth: null,
        metadata: orgMetadata,
        entity: primary.entity,
      } satisfies SweepRow);
    snapshot = snapshotRow(rowForSnapshot);
    const unarchived = { ...orgMetadata };
    delete unarchived.archived;
    delete unarchived.lifecycle_status;
    delete unarchived.archived_at;
    delete unarchived.archived_reason;
    await updateRow(userId, rowForSnapshot, { metadata: unarchived });
    if (existingRow) existingRow.metadata = unarchived;
  }
  await invalidateOrganizationListCache(userId);
  return { entityId: orgId, created, ...(snapshot ? { snapshot } : {}) };
}

/**
 * Apply (approve/edit) or record (reject) one proposal. The proposal is
 * regenerated from current data and matched by id; unknown or already-
 * decided ids mutate nothing.
 */
async function applySweepDecision(
  userId: string,
  rows: SweepRow[],
  proposal: SweepProposal,
  decision: SweepDecision,
  editedValue?: string,
  batchId?: string,
): Promise<SweepDecisionResult> {
  const proposalId = proposal.id;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const primary = byId.get(proposal.entityId);
  if (!primary) {
    return { proposalId, decision, applied: false, reason: 'not_found' };
  }
  const edited = validateEditedValue(proposal, decision, editedValue);
  const keeper =
    proposal.action.type === 'merge_duplicate'
      ? byId.get(proposal.action.keepEntityId)
      : undefined;
  if (proposal.action.type === 'merge_duplicate' && !keeper) {
    return { proposalId, decision, applied: false, reason: 'not_found' };
  }
  const record: DecisionRecord = {
    decision,
    ...(batchId ? { batch_id: batchId } : {}),
    decided_at: new Date().toISOString(),
    kind: proposal.kind,
    entity_id: proposal.entityId,
    ...(edited ? { edited_value: edited } : {}),
    snapshot: {
      primary: snapshotRow(primary),
      ...(keeper ? { keeper: snapshotRow(keeper) } : {}),
    },
  };
  if (decision === 'reject') {
    const metadata = withDecision(primary.metadata, proposalId, record);
    await updateRow(userId, primary, { metadata });
    primary.metadata = metadata;
    return { proposalId, decision, applied: true, proposal };
  }
  const action = proposal.action;
  let metadata = { ...primary.metadata };
  const patch: Parameters<typeof updateRow>[2] = { metadata };
  switch (action.type) {
    case 'retype': {
      // Create/find the organization FIRST: if that fails nothing has
      // mutated and no decision is recorded. Then mark the character
      // reclassified — the status People filters on. (Previously this
      // only stamped metadata.entity_type, which no list reads, so the
      // card stayed in People and never reached Groups.)
      const target = await ensureOrganizationForRetype(userId, rows, primary);
      record.target = target;
      metadata = {
        ...metadata,
        entity_type: action.toType,
        reclassified_from: 'character',
        reclassified_to: action.toType,
        reclassified_at: new Date().toISOString(),
        reclassified_target_id: target.entityId,
      };
      if (primary.table === 'characters') patch.status = 'reclassified';
      break;
    }
    case 'archive_junk':
      metadata = archivedMetadata(metadata, 'character_sweep_junk', primary.table);
      if (primary.table === 'characters') patch.status = 'archived';
      break;
    case 'merge_duplicate':
      metadata = archivedMetadata(metadata, 'character_sweep_duplicate', primary.table);
      if (primary.table === 'characters') patch.status = 'archived';
      break;
    case 'relationship_signal': {
      const signal = (edited ?? action.signal) as RelationshipSignal;
      const existing = Array.isArray(metadata.relationship_signals)
        ? [...(metadata.relationship_signals as unknown[])]
        : [];
      const already = existing.some(
        (entry) =>
          entry === signal ||
          (entry !== null &&
            typeof entry === 'object' &&
            (entry as Record<string, unknown>).signal === signal),
      );
      if (!already) existing.push(signal);
      metadata = { ...metadata, relationship_signals: existing };
      if (signal === 'casual_one_night') {
        if (primary.table === 'characters') patch.relationshipDepth = 'casual';
        metadata = { ...metadata, relationship_depth: 'casual' };
      }
      break;
    }
    case 'subtitle': {
      const subtitle = edited ?? action.subtitle;
      metadata = { ...metadata, character_blurb: subtitle, witty_tagline: subtitle };
      break;
    }
  }
  patch.metadata = withDecision(metadata, proposalId, record);
  await updateRow(userId, primary, patch);
  // Keep in-memory row current so a batch snapshot taken later in the
  // same run includes this mutation (audit/undo correctness).
  primary.metadata = patch.metadata;
  if ('status' in patch) primary.status = patch.status ?? null;
  if ('relationshipDepth' in patch) {
    primary.relationshipDepth = patch.relationshipDepth ?? null;
  }
  if (action.type === 'merge_duplicate' && keeper && action.transferAliases.length) {
    if (keeper.table === 'characters') {
      const merged = [...(keeper.alias ?? [])];
      for (const alias of action.transferAliases) {
        if (!merged.some((a) => a.toLowerCase() === alias.toLowerCase())) merged.push(alias);
      }
      await updateRow(userId, keeper, { alias: merged, metadata: keeper.metadata });
      keeper.alias = merged;
    } else {
      const merged = asStringArray(keeper.metadata.aliases);
      for (const alias of action.transferAliases) {
        if (!merged.some((a) => a.toLowerCase() === alias.toLowerCase())) merged.push(alias);
      }
      const keeperMetadata = { ...keeper.metadata, aliases: merged };
      await updateRow(userId, keeper, { metadata: keeperMetadata });
      keeper.metadata = keeperMetadata;
    }
  }
  if (
    primary.table === 'organizations' ||
    keeper?.table === 'organizations' ||
    action.type === 'retype'
  ) {
    await invalidateOrganizationListCache(userId);
  }
  return { proposalId, decision, applied: true, proposal };
}

export async function decideSweepProposal(
  userId: string,
  proposalId: string,
  decision: SweepDecision,
  editedValue?: string,
): Promise<SweepDecisionResult> {
  const rows = await loadRowsWithEvidence(userId);
  if (decidedProposalIds(rows).has(proposalId)) {
    return { proposalId, decision, applied: false, reason: 'already_decided' };
  }
  const proposal = buildSweepProposals(rows.map((row) => row.entity)).find(
    (candidate) => candidate.id === proposalId,
  );
  if (!proposal) return { proposalId, decision, applied: false, reason: 'not_found' };
  return applySweepDecision(userId, rows, proposal, decision, editedValue);
}

export interface SweepBatchResult {
  batchId: string;
  applied: string[];
  skipped: Array<{ proposalId: string; reason: string }>;
  /** What remains for manual review after the batch. */
  remaining: SweepSummary;
}

/**
 * One-tap bulk approve of STRUCTURAL fixes only. Proposals are
 * regenerated server-side; only confidence:'high' (mechanical type /
 * duplicate / fragment-syntax fixes) are applied. Relationship,
 * importance, subtitle, and employer-evidence proposals are truth
 * judgments — they always stay for the owner's manual confirm, grouped
 * with evidence. Client sends no ids or payloads to trust.
 */
export async function decideSweepBatchObvious(
  userId: string,
): Promise<SweepBatchResult> {
  const rows = await loadRowsWithEvidence(userId);
  const decided = decidedProposalIds(rows);
  const proposals = buildSweepProposals(rows.map((row) => row.entity)).filter(
    (proposal) => !decided.has(proposal.id),
  );
  const batchId = `sweep-batch:${new Date().toISOString()}`;
  const applied: string[] = [];
  const skipped: SweepBatchResult['skipped'] = [];
  for (const proposal of proposals.filter((p) => p.confidence === 'high')) {
    try {
      const result = await applySweepDecision(userId, rows, proposal, 'approve', undefined, batchId);
      if (result.applied) applied.push(proposal.id);
      else skipped.push({ proposalId: proposal.id, reason: result.reason ?? 'not_applied' });
    } catch (err) {
      logger.warn({ err, userId, proposalId: proposal.id }, 'character sweep batch item failed');
      skipped.push({ proposalId: proposal.id, reason: 'error' });
    }
  }
  const remaining = summarizeSweepProposals(
    proposals.filter((p) => !applied.includes(p.id)),
  );
  return { batchId, applied, skipped, remaining };
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

async function restoreSnapshot(
  userId: string,
  row: SweepRow,
  snapshot: RowSnapshot,
  extraMetadata: (metadata: Record<string, unknown>) => Record<string, unknown>,
): Promise<void> {
  const metadata = { ...row.metadata };
  for (const [key, value] of Object.entries(snapshot.metadata)) {
    if (value.present) metadata[key] = value.value;
    else delete metadata[key];
  }
  const patch: Parameters<typeof updateRow>[2] = {
    metadata: extraMetadata(metadata),
  };
  if (row.table === 'characters') {
    if (snapshot.status) patch.status = (snapshot.status.value as string | null) ?? null;
    if (snapshot.alias) patch.alias = (snapshot.alias.value as string[] | null) ?? null;
    if (snapshot.relationshipDepth) {
      patch.relationshipDepth =
        (snapshot.relationshipDepth.value as string | null) ?? null;
    }
  }
  await updateRow(userId, row, patch);
}

/**
 * Undo a recorded decision: restore the snapshot exactly (including
 * un-archiving), drop the decision record so the proposal can resurface,
 * and append to sweep_undo_log so the audit trail survives.
 */
export async function undoSweepDecision(
  userId: string,
  proposalId: string,
): Promise<SweepUndoResult> {
  const rows = await loadSweepRows(userId);
  const byId = new Map(rows.map((row) => [row.id, row]));

  let owner: SweepRow | undefined;
  let record: DecisionRecord | undefined;
  for (const row of rows) {
    const decisions = row.metadata.sweep_decisions;
    if (
      decisions &&
      typeof decisions === 'object' &&
      !Array.isArray(decisions) &&
      proposalId in decisions
    ) {
      owner = row;
      record = (decisions as Record<string, DecisionRecord>)[proposalId];
      break;
    }
  }
  if (!owner || !record?.snapshot?.primary) {
    return { proposalId, undone: false, reason: 'not_found' };
  }

  const dropDecision = (metadata: Record<string, unknown>) => {
    const decisions = {
      ...((metadata.sweep_decisions as Record<string, unknown>) ?? {}),
    };
    delete decisions[proposalId];
    const undoLog = Array.isArray(metadata.sweep_undo_log)
      ? [...(metadata.sweep_undo_log as unknown[])]
      : [];
    undoLog.push({
      proposal_id: proposalId,
      decision: record?.decision,
      undone_at: new Date().toISOString(),
    });
    return { ...metadata, sweep_decisions: decisions, sweep_undo_log: undoLog };
  };

  if (record.decision === 'reject') {
    // Nothing was mutated; just forget the rejection.
    await updateRow(userId, owner, { metadata: dropDecision(owner.metadata) });
    return { proposalId, undone: true };
  }

  await restoreSnapshot(userId, owner, record.snapshot.primary, dropDecision);

  // Retype target: archive an org this decision created (never delete
  // it), restore a pre-existing org this decision un-archived, and
  // leave any other pre-existing org exactly as it was.
  if (record.target?.entityId) {
    const targetRow = byId.get(record.target.entityId);
    if (record.target.snapshot && targetRow) {
      await restoreSnapshot(userId, targetRow, record.target.snapshot, (m) => m);
    } else if (record.target.created) {
      const metadata = archivedMetadata(
        targetRow?.metadata ?? {},
        'character_sweep_undo_retype',
        'organizations',
      );
      const { error } = await supabaseAdmin
        .from('organizations')
        .update({ metadata })
        .eq('id', record.target.entityId)
        .eq('user_id', userId);
      if (error) throw error;
    }
    await invalidateOrganizationListCache(userId);
  } else if (owner.table === 'organizations') {
    await invalidateOrganizationListCache(userId);
  }

  const keeperSnapshot = record.snapshot.keeper;
  if (keeperSnapshot) {
    const keeper = byId.get(keeperSnapshot.entityId);
    if (keeper) {
      await restoreSnapshot(userId, keeper, keeperSnapshot, (metadata) => metadata);
    } else {
      logger.warn(
        { userId, proposalId },
        'character sweep undo: keeper row no longer exists; alias transfer not restored',
      );
    }
  }

  return { proposalId, undone: true };
}

export interface SweepBatchUndoResult {
  batchId: string;
  undone: string[];
  failed: string[];
}

/** Undo every decision recorded under a batch id, newest first. */
export async function undoSweepBatch(
  userId: string,
  batchId: string,
): Promise<SweepBatchUndoResult> {
  const rows = await loadSweepRows(userId);
  const entries: Array<{ proposalId: string; decidedAt: string }> = [];
  for (const row of rows) {
    const decisions = row.metadata.sweep_decisions;
    if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) continue;
    for (const [proposalId, raw] of Object.entries(decisions)) {
      const record = raw as DecisionRecord;
      if (record?.batch_id === batchId) {
        entries.push({ proposalId, decidedAt: record.decided_at ?? '' });
      }
    }
  }
  entries.sort((a, b) => b.decidedAt.localeCompare(a.decidedAt));
  const undone: string[] = [];
  const failed: string[] = [];
  for (const entry of entries) {
    const result = await undoSweepDecision(userId, entry.proposalId);
    if (result.undone) undone.push(entry.proposalId);
    else failed.push(entry.proposalId);
  }
  return { batchId, undone, failed };
}

// ---------------------------------------------------------------------------
// Decision history + reflection repair
// ---------------------------------------------------------------------------

export interface SweepHistoryEntry {
  proposalId: string;
  entityId: string;
  entityName: string;
  table: SweepTable;
  kind: string;
  decision: SweepDecision;
  decidedAt: string;
  batchId?: string;
  editedValue?: string;
}

export interface SweepHistoryRowLike {
  id: string;
  name: string;
  table: SweepTable;
  metadata: Record<string, unknown>;
}

function decisionRecords(
  rows: SweepHistoryRowLike[],
): Array<{ row: SweepHistoryRowLike; proposalId: string; record: DecisionRecord }> {
  const out: Array<{
    row: SweepHistoryRowLike;
    proposalId: string;
    record: DecisionRecord;
  }> = [];
  for (const row of rows) {
    const decisions = row.metadata.sweep_decisions;
    if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) continue;
    for (const [proposalId, raw] of Object.entries(decisions)) {
      const record = raw as DecisionRecord;
      if (!record || typeof record !== 'object' || !record.decision) continue;
      out.push({ row, proposalId, record });
    }
  }
  return out;
}

/**
 * Every recorded decision, newest first — the undo history. Pure over
 * loaded rows so it is unit-testable; loadSweepDecisionHistory is the
 * DB read. Undo was previously only the last in-session decision,
 * which vanished on reload even though the audit record persisted.
 */
export function collectSweepDecisionHistory(
  rows: SweepHistoryRowLike[],
  limit = 100,
): SweepHistoryEntry[] {
  return decisionRecords(rows)
    .map(({ row, proposalId, record }) => ({
      proposalId,
      entityId: record.entity_id ?? row.id,
      entityName: row.name,
      table: row.table,
      kind: record.kind ?? 'unknown',
      decision: record.decision,
      decidedAt: record.decided_at ?? '',
      ...(record.batch_id ? { batchId: record.batch_id } : {}),
      ...(record.edited_value ? { editedValue: record.edited_value } : {}),
    }))
    .sort(
      (a, b) =>
        b.decidedAt.localeCompare(a.decidedAt) || a.proposalId.localeCompare(b.proposalId),
    )
    .slice(0, Math.max(0, limit));
}

export async function loadSweepDecisionHistory(
  userId: string,
  limit = 100,
): Promise<SweepHistoryEntry[]> {
  const rows = await loadSweepRows(userId);
  return collectSweepDecisionHistory(rows, limit);
}

export interface SweepReflectionRepair {
  proposalId: string;
  kind: string;
  entityId: string;
  table: SweepTable;
  action: 'archive' | 'retype';
  decidedAt: string;
}

function archiveReflected(row: SweepHistoryRowLike & { status?: string | null }): boolean {
  if (!isArchivedRecord(row.metadata, row.status)) return false;
  if (row.table === 'characters' && row.status !== 'archived') return false;
  if (
    row.table === 'locations' &&
    row.metadata.migration_status !== 'archived' &&
    row.metadata.place_book_visible !== false
  ) {
    return false;
  }
  return true;
}

/**
 * Plan which past approvals still are not reflected in the lists.
 * Chronological simulation: decisions replay in decided order, so a
 * later archive of a retyped organization wins over the retype's
 * un-archive, and an already-reflected approval plans no write.
 * Pure — repairSweepReflections executes the plan.
 */
export function planSweepReflectionRepairs(
  rows: Array<SweepHistoryRowLike & { status?: string | null }>,
): SweepReflectionRepair[] {
  const orgVisibleByName = new Map<string, boolean>();
  for (const row of rows) {
    if (row.table !== 'organizations') continue;
    orgVisibleByName.set(
      normalizeSweepName(row.name),
      !isArchivedRecord(row.metadata, row.status),
    );
  }
  const archivedState = new Map<string, boolean>(
    rows.map((row) => [row.id, archiveReflected(row)]),
  );
  const reclassifiedState = new Map<string, boolean>(
    rows.map((row) => [
      row.id,
      row.status === 'reclassified' ||
        String(row.metadata.entity_type ?? '').toLowerCase() === 'organization',
    ]),
  );

  const relevant = decisionRecords(rows)
    .filter(
      ({ record }) =>
        record.decision !== 'reject' &&
        ['archive_junk', 'merge_duplicate', 'retype'].includes(record.kind),
    )
    .sort(
      (a, b) =>
        (a.record.decided_at ?? '').localeCompare(b.record.decided_at ?? '') ||
        a.proposalId.localeCompare(b.proposalId),
    );

  const repairs: SweepReflectionRepair[] = [];
  for (const { row, proposalId, record } of relevant) {
    const decidedAt = record.decided_at ?? '';
    if (record.kind === 'retype') {
      const orgKey = normalizeSweepName(row.name);
      const orgVisible = orgVisibleByName.get(orgKey) === true;
      const characterDone =
        reclassifiedState.get(row.id) === true && row.status === 'reclassified';
      if (!characterDone || !orgVisible) {
        repairs.push({
          proposalId,
          kind: record.kind,
          entityId: row.id,
          table: row.table,
          action: 'retype',
          decidedAt,
        });
      }
      reclassifiedState.set(row.id, true);
      orgVisibleByName.set(orgKey, true);
      // Un-archiving the target org means a later archive decision on
      // that org must replay too, even if its flags are present now.
      for (const orgRow of rows) {
        if (
          orgRow.table === 'organizations' &&
          normalizeSweepName(orgRow.name) === orgKey
        ) {
          archivedState.set(orgRow.id, false);
        }
      }
      continue;
    }
    // archive_junk / merge_duplicate
    if (archivedState.get(row.id) !== true) {
      repairs.push({
        proposalId,
        kind: record.kind,
        entityId: row.id,
        table: row.table,
        action: 'archive',
        decidedAt,
      });
    }
    archivedState.set(row.id, true);
    if (row.table === 'organizations') {
      orgVisibleByName.set(normalizeSweepName(row.name), false);
    }
  }
  return repairs;
}

export interface SweepReflectionRepairResult {
  checked: number;
  repaired: string[];
}

/**
 * Owner-tapped repair for approvals recorded before the reflection
 * contract: replay approved archive/retype decisions in order and
 * write only what the lists still cannot see. Idempotent — a second
 * run plans no writes. Archive only, never delete; retype creates the
 * missing organization row and marks the character reclassified.
 */
export async function repairSweepReflections(
  userId: string,
): Promise<SweepReflectionRepairResult> {
  const rows = await loadSweepRows(userId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const history = collectSweepDecisionHistory(rows, Number.MAX_SAFE_INTEGER);
  const plan = planSweepReflectionRepairs(rows);
  const repaired: string[] = [];

  for (const repair of plan) {
    const row = byId.get(repair.entityId);
    if (!row) continue;
    if (repair.action === 'archive') {
      const metadata = archivedMetadata(
        row.metadata,
        'character_sweep_reflection_repair',
        row.table,
      );
      await updateRow(userId, row, {
        metadata,
        ...(row.table === 'characters' ? { status: 'archived' } : {}),
      });
      row.metadata = metadata;
      if (row.table === 'characters') row.status = 'archived';
      repaired.push(repair.proposalId);
      continue;
    }
    const target = await ensureOrganizationForRetype(userId, rows, row);
    const decisions = {
      ...((row.metadata.sweep_decisions as Record<string, unknown>) ?? {}),
    };
    const existing = decisions[repair.proposalId] as DecisionRecord | undefined;
    if (existing && !existing.target) {
      decisions[repair.proposalId] = { ...existing, target };
    }
    const metadata: Record<string, unknown> = {
      ...row.metadata,
      entity_type: 'organization',
      reclassified_from: 'character',
      reclassified_to: 'organization',
      reclassified_at:
        typeof row.metadata.reclassified_at === 'string'
          ? row.metadata.reclassified_at
          : new Date().toISOString(),
      reclassified_target_id: target.entityId,
      sweep_decisions: decisions,
    };
    await updateRow(userId, row, {
      metadata,
      ...(row.table === 'characters' ? { status: 'reclassified' } : {}),
    });
    row.metadata = metadata;
    if (row.table === 'characters') row.status = 'reclassified';
    repaired.push(repair.proposalId);
  }

  if (repaired.length) await invalidateOrganizationListCache(userId);
  return { checked: history.length, repaired };
}
