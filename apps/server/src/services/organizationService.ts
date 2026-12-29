// =====================================================
// ORGANIZATION SERVICE
// Purpose: Manage organizations with members, stories, events, locations
// =====================================================

import {
  ORG_COLS,
  ORG_MEMBER_COLS,
  ORG_STORY_COLS,
  ORG_EVENT_COLS,
  ORG_LOCATION_COLS,
} from '../db/organizationColumns';
import { logger } from '../logger';
import {
  normalizeNameKey,
  normalizeDuplicateKey,
  isTrailingPossessiveVariant,
  namesOverlapByContainment,
  splitPersonName,
} from '../utils/nameNormalization';

import { groupAnalyticsService, type GroupAnalytics } from './groupAnalyticsService';
import { BOOK_QUERY_SOURCE_ROW_CAP } from './query/bookQuerySourceCaps';
import { isArchivedRecord } from './reviewableRecord';
import { supabaseAdmin } from './supabaseClient';
import { stitchedTimelineService } from './chronologyV2/stitchedTimelineService';

// ── Canonical group type enum ─────────────────────────────────────────
export type GroupType =
  | 'friend_group'
  | 'band'
  | 'sports_team'
  | 'company'
  | 'club'
  | 'nonprofit'
  | 'family'
  | 'household'
  | 'martial_arts'
  | 'scene'
  | 'community'
  | 'crew'
  | 'collective'
  | 'institution'
  | 'public_entity'
  | 'brand'
  | 'vendor'
  | 'team'
  | 'project'
  | 'event_group'
  | 'care_team'
  | 'support_network'
  | 'software'
  | 'other';

// ── Membership model ──────────────────────────────────────────────────
// strict = defined roster | fuzzy = participatory | none = reference only
export type MembershipModel = 'strict' | 'fuzzy' | 'none';

// ── listOrganizations egress cache ────────────────────────────────────
// Production pg_stat_statements showed GET /api/organizations dominating
// Supabase egress: listOrganizations fans out to 5 tables (organizations +
// members + stories + events + locations) and was invoked ~2.2M times in 45
// days (a client refetch loop) on a DB with 6 orgs. A short per-user TTL
// collapses that storm to one DB read per window; the service's own mutations
// bust the user's entry so reads stay fresh immediately after a write.
const ORG_LIST_TTL_MS = 30_000;
/** Bound process-lifetime cache growth across many tenants. */
const ORG_LIST_CACHE_MAX_ENTRIES = 500;
type OrgListCacheEntry = { at: number; data: unknown[] };
const orgListCache = new Map<string, OrgListCacheEntry>();
/** Collapse concurrent cache misses for the same user into one DB fan-out. */
const orgListInflight = new Map<string, Promise<Organization[]>>();

function setOrgListCache(userId: string, data: unknown[]): void {
  orgListCache.set(userId, { at: Date.now(), data });
  if (orgListCache.size <= ORG_LIST_CACHE_MAX_ENTRIES) return;

  const now = Date.now();
  for (const [key, entry] of orgListCache) {
    if (now - entry.at > ORG_LIST_TTL_MS) orgListCache.delete(key);
  }
  while (orgListCache.size > ORG_LIST_CACHE_MAX_ENTRIES) {
    const oldest = orgListCache.keys().next().value;
    if (oldest === undefined) break;
    orgListCache.delete(oldest);
  }
}

// ── User relationship to this group ──────────────────────────────────
export type UserRelationship =
  | 'founder'
  | 'leader'
  | 'member'
  | 'former_member'
  | 'collaborator'
  | 'adjacent'
  | 'fan'
  | 'aware_of'
  | 'referenced'
  | 'alumnus'
  | 'employee'
  | 'former_employee'
  | 'applicant'
  | 'interview_candidate'
  | 'recruiter'
  | 'hiring_manager'
  | 'customer'
  | 'volunteer'
  | 'contractor'
  | 'investor'
  | 'advisor'
  | 'mentor'
  | 'vendor'
  | 'client'
  | 'sponsor'
  | 'organizer'
  | 'moderator'
  | 'performer'
  | 'student';

// ── Backward-compat alias (legacy type column) ────────────────────────
export type OrganizationType =
  | 'friend_group'
  | 'company'
  | 'sports_team'
  | 'club'
  | 'nonprofit'
  | 'affiliation'
  | 'family'
  | 'martial_arts'
  | 'other';

export type OrganizationStatus = 'active' | 'inactive' | 'dissolved';

// ── Relationship between two groups ──────────────────────────────────
export type OrgRelationshipType =
  | 'part_of'
  | 'affiliated_with'
  | 'rival_of'
  | 'spawned_from'
  | 'collaborated_with'
  | 'succeeded_by'
  | 'merged_with';

export interface OrganizationRelationship {
  id: string;
  user_id: string;
  from_org_id: string;
  to_org_id: string;
  relationship_type: OrgRelationshipType;
  notes?: string;
  created_at: string;
}

export interface OrganizationMember {
  id: string;
  organization_id: string;
  character_id?: string;
  character_name: string;
  role?: string;
  joined_date?: string;
  left_at?: string;
  status: 'active' | 'former' | 'honorary';
  notes?: string;
}

export interface OrganizationStory {
  id: string;
  organization_id: string;
  memory_id?: string;
  title: string;
  summary: string;
  date: string;
  related_member_ids?: string[];
}

export interface OrganizationEvent {
  id: string;
  organization_id: string;
  event_id?: string;
  title: string;
  date: string;
  type: 'meeting' | 'game' | 'social' | 'work' | 'other';
}

export interface OrganizationLocation {
  id: string;
  organization_id: string;
  location_id?: string;
  location_name: string;
  visit_count: number;
  last_visited?: string;
}

// ── Conversation-derived context ──────────────────────────────────────
// Events come from canonical organization attribution
// (resolved_events.metadata.organizationAttributions → stitched org scope).
// Member roster only annotates who among the group was in people[].
// Membership + a person's other life events must not manufacture org chronology.
// Locations still overlay from locations.associated_character_ids (presence, not when).
export interface DerivedGroupEvent {
  id: string;
  title: string;
  date: string | null;
  type: string;
  summary?: string;
  involved: string[]; // member names tied to this event
  user_was_present?: boolean;
  /** with_user | without_user | group_wide — how the event relates to you & the group */
  audience?: GroupEventAudience;
  /** direct roster vs subgroup-only vs spans hierarchy */
  scope?: 'direct' | 'subgroup' | 'hierarchy';
  subgroup_names?: string[];
  source: 'conversation' | 'user_posted';
}

export type GroupEventAudience = 'with_user' | 'without_user' | 'group_wide';

export interface DerivedGroupHierarchyNode {
  id: string;
  name: string;
  group_type?: string;
  relationship_type?: OrgRelationshipType;
  member_count?: number;
  inferred?: boolean;
}

export interface DerivedGroupHierarchy {
  parent?: DerivedGroupHierarchyNode;
  subgroups: DerivedGroupHierarchyNode[];
  related: DerivedGroupHierarchyNode[];
}

export interface DerivedGroupLocation {
  id: string;
  name: string;
  type?: string;
  importance_score?: number;
  involved: string[]; // member names tied to this location
  source: 'conversation';
}

export interface DerivedGroupContext {
  events: DerivedGroupEvent[];
  locations: DerivedGroupLocation[];
  hierarchy: DerivedGroupHierarchy;
}

export type OrganizationMentionSource = 'chat_messages' | 'conversation_messages' | 'entity_facts';

export interface OrganizationMentionTrace {
  id: string;
  source: OrganizationMentionSource;
  source_id: string;
  session_id?: string | null;
  thread_title?: string | null;
  role?: string | null;
  matched_label: string;
  occurrence_count: number;
  snippet: string;
  created_at?: string | null;
  metadata?: Record<string, any> | null;
}

export interface OrganizationMentionTraceResult {
  labels: string[];
  total_mentions: number;
  source_counts: Record<OrganizationMentionSource, number>;
  mentions: OrganizationMentionTrace[];
  facts: Array<{
    id: string;
    fact: string;
    category?: string | null;
    confidence?: number | null;
    status?: string | null;
    metadata?: Record<string, any> | null;
    created_at?: string | null;
    updated_at?: string | null;
  }>;
}

export interface Organization {
  id: string;
  user_id: string;
  name: string;
  aliases: string[];

  // ── Legacy type column (kept for backward compat) ──────────────────
  type: OrganizationType;

  // ── G1 canonical group model ───────────────────────────────────────
  group_type: GroupType;
  membership_model: MembershipModel;
  user_relationship: UserRelationship;
  /** When the CURRENT user_relationship began/ended — distinct from the
   *  organization's own founded_date/dissolved_year. See
   *  organization_relationship_history for the full transition log. */
  user_relationship_started_at?: string | null;
  user_relationship_ended_at?: string | null;
  is_public_entity: boolean;
  founded_year?: number;
  dissolved_year?: number;
  /** Parent organization for department/team/lab hierarchy (e.g. a "Failure
   *  Analysis Team" nested under "Amazon"). */
  parent_group_id?: string;

  description?: string;
  location?: string;
  founded_date?: string;
  status: OrganizationStatus;
  metadata?: Record<string, any>;
  created_at: string;
  updated_at: string;

  // Related data
  members?: OrganizationMember[];
  stories?: OrganizationStory[];
  events?: OrganizationEvent[];
  locations?: OrganizationLocation[];

  // Computed stats
  member_count?: number;
  usage_count?: number;
  confidence?: number;
  last_seen?: string;

  // Analytics
  analytics?: GroupAnalytics;
}

export class OrganizationService {
  /**
   * List all organizations for a user
   */
  /**
   * Drop the cached organization list for a user. Called by every mutation that
   * changes an org or its members/stories/events/locations so reads stay fresh.
   */
  invalidateOrganizations(userId: string): void {
    if (userId) {
      orgListCache.delete(userId);
      orgListInflight.delete(userId);
    }
  }

  async listOrganizations(userId: string): Promise<Organization[]> {
    const cached = orgListCache.get(userId);
    if (cached && Date.now() - cached.at <= ORG_LIST_TTL_MS) {
      return cached.data as Organization[];
    }
    if (cached) orgListCache.delete(userId);

    const inflight = orgListInflight.get(userId);
    if (inflight) return inflight;

    const load = this.loadOrganizationsFromDb(userId).finally(() => {
      orgListInflight.delete(userId);
    });
    orgListInflight.set(userId, load);
    return load;
  }

  async getMentionTrace(
    userId: string,
    organizationId: string,
    options: { limit?: number } = {}
  ): Promise<OrganizationMentionTraceResult> {
    const org = await this.getOrganization(userId, organizationId);
    if (!org) {
      return {
        labels: [],
        total_mentions: 0,
        source_counts: { chat_messages: 0, conversation_messages: 0, entity_facts: 0 },
        mentions: [],
        facts: [],
      };
    }

    const labels = [...new Set([org.name, ...(org.aliases ?? [])].map(label => label?.trim()).filter(Boolean) as string[])];
    const limit = Math.max(1, Math.min(options.limit ?? 80, 200));
    const mentionsByKey = new Map<string, OrganizationMentionTrace>();

    const countOccurrences = (text: string, label: string): number => {
      if (!text || !label) return 0;
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`\\b${escaped}\\b`, 'gi');
      return text.match(re)?.length ?? 0;
    };

    const snippetFor = (text: string, label: string): string => {
      const idx = text.toLowerCase().indexOf(label.toLowerCase());
      if (idx < 0) return text.slice(0, 260);
      const start = Math.max(0, idx - 120);
      const end = Math.min(text.length, idx + label.length + 160);
      const prefix = start > 0 ? '...' : '';
      const suffix = end < text.length ? '...' : '';
      return `${prefix}${text.slice(start, end)}${suffix}`;
    };

    const addMention = (mention: OrganizationMentionTrace) => {
      const key = `${mention.source}:${mention.source_id}:${mention.matched_label}`;
      const existing = mentionsByKey.get(key);
      if (existing) {
        existing.occurrence_count += mention.occurrence_count;
        return;
      }
      mentionsByKey.set(key, mention);
    };

    for (const label of labels) {
      const pattern = `%${label}%`;
      const [chatRows, conversationRows] = await Promise.all([
        supabaseAdmin
          .from('chat_messages')
          .select('id, session_id, role, content, created_at, metadata')
          .eq('user_id', userId)
          .ilike('content', pattern)
          .order('created_at', { ascending: false })
          .limit(limit),
        supabaseAdmin
          .from('conversation_messages')
          .select('id, session_id, role, content, created_at, metadata')
          .eq('user_id', userId)
          .ilike('content', pattern)
          .order('created_at', { ascending: false })
          .limit(limit),
      ]);

      if (chatRows.error) logger.debug({ error: chatRows.error, userId, organizationId }, 'chat_messages mention trace unavailable');
      if (conversationRows.error) logger.debug({ error: conversationRows.error, userId, organizationId }, 'conversation_messages mention trace unavailable');

      for (const row of (chatRows.data ?? []) as Array<Record<string, any>>) {
        const content = String(row.content ?? '');
        const count = countOccurrences(content, label);
        if (count <= 0) continue;
        addMention({
          id: `chat-${row.id}-${label}`,
          source: 'chat_messages',
          source_id: String(row.id),
          session_id: row.session_id ? String(row.session_id) : null,
          role: row.role ? String(row.role) : null,
          matched_label: label,
          occurrence_count: count,
          snippet: snippetFor(content, label),
          created_at: row.created_at ? String(row.created_at) : null,
          metadata: (row.metadata as Record<string, any> | null) ?? null,
        });
      }

      for (const row of (conversationRows.data ?? []) as Array<Record<string, any>>) {
        const content = String(row.content ?? '');
        const count = countOccurrences(content, label);
        if (count <= 0) continue;
        addMention({
          id: `conversation-${row.id}-${label}`,
          source: 'conversation_messages',
          source_id: String(row.id),
          session_id: row.session_id ? String(row.session_id) : null,
          role: row.role ? String(row.role) : null,
          matched_label: label,
          occurrence_count: count,
          snippet: snippetFor(content, label),
          created_at: row.created_at ? String(row.created_at) : null,
          metadata: (row.metadata as Record<string, any> | null) ?? null,
        });
      }

    }

    const mentions = [...mentionsByKey.values()]
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      .slice(0, limit);

    const sessionIds = [...new Set(mentions.map(m => m.session_id).filter(Boolean) as string[])];
    if (sessionIds.length > 0) {
      const { data: sessions, error } = await supabaseAdmin
        .from('conversation_sessions')
        .select('id, title, summary')
        .eq('user_id', userId)
        .in('id', sessionIds);
      if (!error) {
        const titleById = new Map((sessions ?? []).map((row: any) => [String(row.id), String(row.title || row.summary || '')]));
        for (const mention of mentions) {
          if (mention.session_id) mention.thread_title = titleById.get(mention.session_id) || null;
        }
      }
    }

    const { data: factData, error: factError } = await supabaseAdmin
      .from('entity_facts')
      .select('id, fact, category, confidence, status, metadata, created_at, updated_at')
      .eq('user_id', userId)
      .eq('entity_type', 'organization')
      .eq('entity_id', organizationId)
      .is('superseded_at', null)
      .order('updated_at', { ascending: false })
      .limit(80);
    if (factError) logger.debug({ error: factError, userId, organizationId }, 'entity_facts mention trace unavailable');

    for (const row of ((factData ?? []) as Array<Record<string, any>>)) {
      const fact = String(row.fact ?? '');
      const matchedLabel = labels.find(label => countOccurrences(fact, label) > 0) ?? org.name;
      const count = Math.max(1, countOccurrences(fact, matchedLabel));
      addMention({
        id: `fact-${row.id}`,
        source: 'entity_facts',
        source_id: String(row.id),
        matched_label: matchedLabel,
        occurrence_count: count,
        snippet: fact,
        created_at: row.updated_at ? String(row.updated_at) : row.created_at ? String(row.created_at) : null,
        metadata: (row.metadata as Record<string, any> | null) ?? null,
      });
    }

    const finalMentions = [...mentionsByKey.values()]
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      .slice(0, limit);

    const source_counts: Record<OrganizationMentionSource, number> = {
      chat_messages: 0,
      conversation_messages: 0,
      entity_facts: 0,
    };
    for (const mention of finalMentions) source_counts[mention.source] += mention.occurrence_count;

    return {
      labels,
      total_mentions: finalMentions.reduce((sum, mention) => sum + mention.occurrence_count, 0),
      source_counts,
      mentions: finalMentions,
      facts: ((factData ?? []) as Array<Record<string, any>>).map(row => ({
        id: String(row.id),
        fact: String(row.fact ?? ''),
        category: row.category ? String(row.category) : null,
        confidence: typeof row.confidence === 'number' ? row.confidence : null,
        status: row.status ? String(row.status) : null,
        metadata: (row.metadata as Record<string, any> | null) ?? null,
        created_at: row.created_at ? String(row.created_at) : null,
        updated_at: row.updated_at ? String(row.updated_at) : null,
      })),
    };
  }

  /** One cache-miss fan-out: 1 org read + 4 batched child reads (O(orgs) rows). */
  private async loadOrganizationsFromDb(userId: string): Promise<Organization[]> {
    try {
      const { data: orgs, error } = await supabaseAdmin
        .from('organizations')
        .select(ORG_COLS)
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(BOOK_QUERY_SOURCE_ROW_CAP);

      if (error) throw error;

      // Sweep-approved archives stamp metadata.archived/lifecycle_status
      // (organizations.status has no 'archived' value). Filtering only
      // here — before the member fan-out and the list cache — is what
      // keeps archived groups out of Groups and member tags, including
      // approvals recorded before this filter existed.
      const organizationRows = (((orgs || []) as unknown) as Organization[]).filter(
        (org) => !isArchivedRecord(org.metadata, org.status),
      );
      if (organizationRows.length === 0) {
        setOrgListCache(userId, []);
        return [];
      }

      const organizationIds = organizationRows.map(org => org.id);
      const [membersResult, storiesResult, eventsResult, locationsResult] = await Promise.all([
        supabaseAdmin
          .from('organization_members')
          .select(ORG_MEMBER_COLS)
          .in('organization_id', organizationIds)
          .order('joined_date', { ascending: true }),
        supabaseAdmin
          .from('organization_stories')
          .select(ORG_STORY_COLS)
          .in('organization_id', organizationIds)
          .order('date', { ascending: false }),
        supabaseAdmin
          .from('organization_events')
          .select(ORG_EVENT_COLS)
          .in('organization_id', organizationIds)
          .order('date', { ascending: false }),
        supabaseAdmin
          .from('organization_locations')
          .select(ORG_LOCATION_COLS)
          .in('organization_id', organizationIds)
          .order('last_visited', { ascending: false }),
      ]);

      if (membersResult.error) logger.warn({ error: membersResult.error, userId }, 'Failed to batch load organization members');
      if (storiesResult.error) logger.warn({ error: storiesResult.error, userId }, 'Failed to batch load organization stories');
      if (eventsResult.error) logger.warn({ error: eventsResult.error, userId }, 'Failed to batch load organization events');
      if (locationsResult.error) logger.warn({ error: locationsResult.error, userId }, 'Failed to batch load organization locations');

      const groupByOrganizationId = <T extends { organization_id: string }>(rows: T[] | null | undefined) => {
        const grouped = new Map<string, T[]>();
        for (const row of rows || []) {
          const existing = grouped.get(row.organization_id) || [];
          existing.push(row);
          grouped.set(row.organization_id, existing);
        }
        return grouped;
      };

      const membersByOrg = groupByOrganizationId<OrganizationMember>(membersResult.error ? [] : membersResult.data);
      const storiesByOrg = groupByOrganizationId<OrganizationStory>(storiesResult.error ? [] : storiesResult.data);
      const eventsByOrg = groupByOrganizationId<OrganizationEvent>(eventsResult.error ? [] : eventsResult.data);
      const locationsByOrg = groupByOrganizationId<OrganizationLocation>(locationsResult.error ? [] : locationsResult.data);

      const result = organizationRows.map((org) => {
        const members = membersByOrg.get(org.id) || [];
        const stories = storiesByOrg.get(org.id) || [];
        const events = eventsByOrg.get(org.id) || [];
        const locations = locationsByOrg.get(org.id) || [];

        return {
          ...org,
          members,
          stories,
          events,
          locations,
          member_count: members.length,
          usage_count: events.length + stories.length,
          confidence: 1.0,
          last_seen: org.updated_at,
        };
      });

      setOrgListCache(userId, result);
      return result;
    } catch (error) {
      logger.error({ error, userId }, 'Failed to list organizations');
      throw error;
    }
  }

  /**
   * Get organization by ID with all related data
   */
  async getOrganization(userId: string, organizationId: string): Promise<Organization | null> {
    try {
      const { data: orgData, error } = await supabaseAdmin
        .from('organizations')
        .select(ORG_COLS)
        .eq('id', organizationId)
        .eq('user_id', userId)
        .single();

      if (error) throw error;
      const org = (orgData as unknown) as Organization | null;
      if (!org) return null;

      const [rawMembers, stories, events, locations] = await Promise.all([
        this.getMembers(org.id),
        this.getStories(org.id),
        this.getEvents(org.id),
        this.getLocations(org.id),
      ]);

      // Upgrade name-only roster rows to Character Book ids when uniquely matched
      // so Character modal Groups ↔ org People stay bidirectional for everyone.
      const members = await this.linkNameOnlyMembers(userId, org.id, rawMembers);

      // Calculate analytics
      let analytics: GroupAnalytics | undefined;
      try {
        analytics = await groupAnalyticsService.calculateAnalytics(userId, org.id, {
          ...org,
          members,
          stories,
          events,
          locations,
        });
      } catch (error) {
        logger.debug({ error, organizationId: org.id }, 'Failed to calculate analytics, continuing without');
      }

      return {
        ...org,
        members,
        stories,
        events,
        locations,
        member_count: members.length,
        usage_count: 0,
        confidence: 1.0,
        last_seen: org.updated_at,
        analytics,
      };
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to get organization');
      throw error;
    }
  }

  /**
   * Lightweight ownership check for write paths (add/remove member, knowledge solidify).
   * Avoids getOrganization's full member/story/analytics hydration — that work routinely
   * exceeds the web client's 30s fetch timeout on large Groups & Organizations cards.
   */
  private async getOwnedOrganizationRef(
    userId: string,
    organizationId: string,
  ): Promise<{ id: string; name: string } | null> {
    const { data, error } = await supabaseAdmin
      .from('organizations')
      .select('id, name')
      .eq('id', organizationId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.id) return null;
    return { id: String(data.id), name: String(data.name ?? '') };
  }

  /**
   * Find an existing organization by name or alias (normalized comparison).
   */
  async findByName(userId: string, name: string): Promise<Organization | null> {
    const target = normalizeNameKey(name);
    if (!target) return null;

    const { data, error } = await supabaseAdmin
      .from('organizations')
      .select('*')
      .eq('user_id', userId)
      .limit(500);

    if (error || !data?.length) return null;

    for (const row of data) {
      const labels = [row.name, ...((row.aliases as string[] | null) ?? [])];
      for (const label of labels) {
        const norm = normalizeNameKey(label);
        if (norm === target || namesOverlapByContainment(norm, target)) {
          return {
            ...row,
            members: [],
            stories: [],
            events: [],
            locations: [],
            member_count: 0,
            usage_count: 0,
            confidence: 1.0,
            last_seen: row.updated_at,
          };
        }
      }
    }
    return null;
  }

  /**
   * Flat list of every organization label (name + aliases) for the user. Used by
   * romantic-relationship guards to avoid romancing the members of a band/org
   * whose name doubles as a relationship word (e.g. the band "Ex Lover").
   */
  async listOrganizationLabels(userId: string): Promise<string[]> {
    const { data, error } = await supabaseAdmin
      .from('organizations')
      .select('name, aliases')
      .eq('user_id', userId)
      .limit(500);
    if (error || !data?.length) return [];
    const labels = new Set<string>();
    for (const row of data) {
      if (row.name) labels.add(String(row.name));
      for (const alias of ((row.aliases as string[] | null) ?? [])) {
        if (alias) labels.add(String(alias));
      }
    }
    return [...labels];
  }

  /**
   * Create a new organization
   */
  async createOrganization(userId: string, data: Partial<Organization>): Promise<Organization> {
    this.invalidateOrganizations(userId);
    try {
      if (data.name) {
        const existing = await this.findByName(userId, data.name);
        if (existing) {
          const incomingKey = normalizeNameKey(data.name);
          const canonicalKey = normalizeNameKey(existing.name);
          const aliases = (existing.aliases ?? []).filter(Boolean);
          const alreadyKnown = [existing.name, ...aliases].some(
            (label) => normalizeNameKey(String(label)) === incomingKey,
          );
          // Keep the strongest existing record as canonical, but remember the
          // exact user-owned spelling that resolved to it. This prevents a
          // later resume/chat extraction from creating a parallel organization.
          if (!alreadyKnown && incomingKey !== canonicalKey) {
            aliases.push(data.name.trim());
            const { error: aliasError } = await supabaseAdmin
              .from('organizations')
              .update({ aliases })
              .eq('id', existing.id)
              .eq('user_id', userId);
            if (aliasError) {
              logger.warn({ aliasError, userId, orgId: existing.id }, 'Failed to preserve organization alias');
            } else {
              existing.aliases = aliases;
            }
          }
          logger.info({ userId, orgId: existing.id, name: data.name }, 'Dedup: returning existing organization');
          return existing;
        }
      }

      const { data: org, error } = await supabaseAdmin
        .from('organizations')
        .insert({
          user_id: userId,
          name: data.name!,
          aliases: data.aliases || [],
          type: data.type || 'other',
          group_type: data.group_type || data.type || 'other',
          membership_model: data.membership_model || 'strict',
          user_relationship: data.user_relationship || 'member',
          is_public_entity: data.is_public_entity ?? false,
          founded_year: data.founded_year,
          dissolved_year: data.dissolved_year,
          description: data.description,
          location: data.location,
          founded_date: data.founded_date,
          status: data.status || 'active',
          metadata: data.metadata || {},
          parent_group_id: data.parent_group_id ?? null,
          user_relationship_started_at: data.user_relationship_started_at ?? null,
          user_relationship_ended_at: data.user_relationship_ended_at ?? null,
        })
        .select()
        .single();

      // Supabase/Postgrest errors are plain {message, details, hint, code}
      // objects, not real Error instances — throwing one raw means callers
      // that check `error instanceof Error` (e.g. the reclassify route) can
      // never see the real reason and fall back to a generic message.
      if (error) throw new Error(error.message || 'Could not create organization');

      void import('./lorebook/suggestions/suggestionEntityTimeline')
        .then(({ hydrateEntityTimelineAfterSuggestionAccept }) =>
          hydrateEntityTimelineAfterSuggestionAccept(userId, {
            kind: 'organization',
            id: org.id,
          }),
        )
        .catch((error) => {
          logger.warn({ error, userId, orgId: org.id }, 'organization create timeline hydrate failed');
        });

      return {
        ...org,
        members: [],
        stories: [],
        events: [],
        locations: [],
        member_count: 0,
        usage_count: 0,
        confidence: 1.0,
        last_seen: org.updated_at,
      };
    } catch (error) {
      logger.error({ error, userId, data }, 'Failed to create organization');
      throw error;
    }
  }

  /**
   * Update an organization
   */
  async updateOrganization(
    userId: string,
    organizationId: string,
    updates: Partial<Organization>
  ): Promise<Organization> {
    this.invalidateOrganizations(userId);
    try {
      // Renaming needs to know the previous name (to auto-preserve it as an
      // alias) and, when this call doesn't also include an aliases array,
      // the current aliases so we can append to them rather than clobber.
      let existingName: string | null = null;
      let existingAliases: string[] = [];
      if (updates.name !== undefined) {
        const { data: current } = await supabaseAdmin
          .from('organizations')
          .select('name, aliases')
          .eq('id', organizationId)
          .eq('user_id', userId)
          .maybeSingle();
        existingName = (current?.name as string | undefined) ?? null;
        existingAliases = (current?.aliases as string[] | null) ?? [];
      }

      // Only patch fields that were actually provided so partial updates
      // (e.g. aliases-only) cannot null out name or other columns.
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.name !== undefined) patch.name = updates.name.trim();
      if (updates.aliases !== undefined || updates.name !== undefined) {
        const base = updates.aliases !== undefined ? updates.aliases : existingAliases;
        const aliasSet = [
          ...new Set(
            (base ?? [])
              .map((a) => String(a).trim())
              .filter(Boolean),
          ),
        ];
        // Renaming: automatically keep the previous name as an alias so old
        // mentions and search still resolve to this organization. A rename
        // that only fixes punctuation/possessive/case (e.g. "Ring's" ->
        // "Ring") is a typo correction, not a real alternate name — never
        // preserve the old spelling as an alias for that case.
        const trimmedNewName = updates.name !== undefined ? updates.name.trim() : null;
        const trimmedOldName = existingName?.trim();
        if (
          trimmedNewName &&
          trimmedOldName &&
          trimmedNewName.toLowerCase() !== trimmedOldName.toLowerCase() &&
          normalizeDuplicateKey(trimmedNewName) !== normalizeDuplicateKey(trimmedOldName) &&
          !isTrailingPossessiveVariant(trimmedNewName, trimmedOldName) &&
          !aliasSet.some((a) => a.toLowerCase() === trimmedOldName.toLowerCase())
        ) {
          aliasSet.push(trimmedOldName);
        }
        // Defense in depth: scrub any alias that's just a punctuation/
        // possessive/case variant of the current name, even one saved by an
        // earlier rename before this guard existed — self-heals on the next
        // save regardless of whether this particular update renames anything.
        const canonicalNameForAliasCleanup = trimmedNewName ?? trimmedOldName;
        const cleanedAliasSet = canonicalNameForAliasCleanup
          ? aliasSet.filter(
              (a) =>
                normalizeDuplicateKey(a) !== normalizeDuplicateKey(canonicalNameForAliasCleanup) &&
                !isTrailingPossessiveVariant(a, canonicalNameForAliasCleanup),
            )
          : aliasSet;
        patch.aliases = cleanedAliasSet;
      }
      if (updates.type !== undefined) patch.type = updates.type;
      if (updates.group_type !== undefined) patch.group_type = updates.group_type;
      if (updates.membership_model !== undefined) patch.membership_model = updates.membership_model;
      if (updates.user_relationship !== undefined) patch.user_relationship = updates.user_relationship;
      if (updates.user_relationship_started_at !== undefined) {
        patch.user_relationship_started_at = updates.user_relationship_started_at;
      }
      if (updates.user_relationship_ended_at !== undefined) {
        patch.user_relationship_ended_at = updates.user_relationship_ended_at;
      }
      if (updates.is_public_entity !== undefined) patch.is_public_entity = updates.is_public_entity;
      if (updates.founded_year !== undefined) patch.founded_year = updates.founded_year;
      if (updates.dissolved_year !== undefined) patch.dissolved_year = updates.dissolved_year;
      if (updates.description !== undefined) patch.description = updates.description;
      if (updates.location !== undefined) patch.location = updates.location;
      if (updates.founded_date !== undefined) patch.founded_date = updates.founded_date;
      if (updates.status !== undefined) patch.status = updates.status;
      if (updates.metadata !== undefined) patch.metadata = updates.metadata;

      const { data: org, error } = await supabaseAdmin
        .from('organizations')
        .update(patch)
        .eq('id', organizationId)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) throw error;

      return await this.getOrganization(userId, organizationId) || org;
    } catch (error) {
      logger.error({ error, userId, organizationId, updates }, 'Failed to update organization');
      throw error;
    }
  }

  /**
   * Get members for an organization
   */
  async getMembers(organizationId: string): Promise<OrganizationMember[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_members')
        .select(ORG_MEMBER_COLS)
        .eq('organization_id', organizationId)
        .order('joined_date', { ascending: true });

      if (error) throw error;
      return data || [];
    } catch (error) {
      logger.error({ error, organizationId }, 'Failed to get members');
      return [];
    }
  }

  /** Batch member load for household / multi-org reads (avoids N+1). */
  async getMembersForOrganizations(organizationIds: string[]): Promise<Map<string, OrganizationMember[]>> {
    const grouped = new Map<string, OrganizationMember[]>();
    if (organizationIds.length === 0) return grouped;
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_members')
        .select(ORG_MEMBER_COLS)
        .in('organization_id', organizationIds)
        .order('joined_date', { ascending: true })
        .limit(BOOK_QUERY_SOURCE_ROW_CAP * 2);
      if (error) throw error;
      for (const row of (data || []) as OrganizationMember[]) {
        const list = grouped.get(row.organization_id) ?? [];
        list.push(row);
        grouped.set(row.organization_id, list);
      }
      return grouped;
    } catch (error) {
      logger.error({ error, organizationCount: organizationIds.length }, 'Failed to batch-load organization members');
      return grouped;
    }
  }

  /**
   * Add a member to an organization.
   * When `character_id` is provided, resolves the Character Book name and stores a
   * durable official person↔group link (unique on organization_id + character_id).
   */
  async addMember(userId: string, organizationId: string, member: Omit<OrganizationMember, 'id' | 'organization_id'>): Promise<OrganizationMember> {
    this.invalidateOrganizations(userId);
    try {
      // Ownership only — full getOrganization hydrates members/stories/analytics and
      // can exceed the client 30s timeout on large groups (Character modal Add).
      const org = await this.getOwnedOrganizationRef(userId, organizationId);
      if (!org) {
        const err = new Error('Group not found. Save the group first, then link people.');
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }

      let characterId = member.character_id?.trim() || undefined;
      let characterName = member.character_name?.trim() || '';

      // Official link: prefer Character Book identity when character_id is set.
      if (characterId) {
        const { data: character, error: charErr } = await supabaseAdmin
          .from('characters')
          .select('id, name')
          .eq('id', characterId)
          .eq('user_id', userId)
          .maybeSingle();
        if (charErr) throw charErr;
        if (!character) {
          const err = new Error('Character not found in your Character Book');
          (err as Error & { statusCode?: number }).statusCode = 404;
          throw err;
        }
        characterId = character.id;
        characterName = character.name || characterName;
      } else if (characterName) {
        // If they already exist uniquely in Character Book, auto-link the id.
        const resolved = await this.resolveUniqueCharacterByName(userId, characterName);
        if (resolved) {
          characterId = resolved.id;
          characterName = resolved.name;
        }
      }

      if (!characterName) {
        const err = new Error('character_name is required when character_id is not provided');
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }

      // If this character is already on the roster, treat as idempotent update (role/status).
      // Also upgrade legacy name-only rows (character_id null) when we now have a Character Book id.
      if (characterId) {
        const { data: existingById } = await supabaseAdmin
          .from('organization_members')
          .select(ORG_MEMBER_COLS)
          .eq('user_id', userId)
          .eq('organization_id', organizationId)
          .eq('character_id', characterId)
          .maybeSingle();

        let existing = existingById;
        if (!existing && characterName) {
          const { data: existingByName } = await supabaseAdmin
            .from('organization_members')
            .select(ORG_MEMBER_COLS)
            .eq('user_id', userId)
            .eq('organization_id', organizationId)
            .is('character_id', null)
            .ilike('character_name', characterName)
            .maybeSingle();
          existing = existingByName;
        }

        if (existing) {
          const { data: updated, error: updErr } = await supabaseAdmin
            .from('organization_members')
            .update({
              character_id: characterId,
              character_name: characterName,
              role: member.role ?? existing.role,
              joined_date: member.joined_date ?? existing.joined_date,
              left_at: member.left_at ?? existing.left_at,
              status: member.status || existing.status || 'active',
              notes: member.notes ?? existing.notes,
            })
            .eq('id', existing.id)
            .eq('user_id', userId)
            .select(ORG_MEMBER_COLS)
            .single();
          if (updErr) throw updErr;
          void this.solidifyMembershipKnowledge(userId, organizationId, {
            characterId,
            characterName,
            role: updated.role ?? member.role,
          });
          return updated as OrganizationMember;
        }
      }

      const { data, error } = await supabaseAdmin
        .from('organization_members')
        .insert({
          user_id: userId,
          organization_id: organizationId,
          character_name: characterName,
          character_id: characterId ?? null,
          role: member.role,
          joined_date: member.joined_date,
          left_at: member.left_at ?? null,
          status: member.status || 'active',
          notes: member.notes,
        })
        .select(ORG_MEMBER_COLS)
        .single();

      if (error) {
        // Race / unique (organization_id, character_id): reload and update.
        const code = (error as { code?: string }).code;
        if (code === '23505' && characterId) {
          const { data: raced } = await supabaseAdmin
            .from('organization_members')
            .select(ORG_MEMBER_COLS)
            .eq('user_id', userId)
            .eq('organization_id', organizationId)
            .eq('character_id', characterId)
            .maybeSingle();
          if (raced) {
            const { data: updated, error: updErr } = await supabaseAdmin
              .from('organization_members')
              .update({
                character_name: characterName,
                role: member.role ?? raced.role,
                status: member.status || raced.status || 'active',
                notes: member.notes ?? raced.notes,
              })
              .eq('id', raced.id)
              .eq('user_id', userId)
              .select(ORG_MEMBER_COLS)
              .single();
            if (!updErr && updated) {
              void this.solidifyMembershipKnowledge(userId, organizationId, {
                characterId,
                characterName,
                role: updated.role ?? member.role,
              });
              return updated as OrganizationMember;
            }
          }
        }
        throw error;
      }
      const saved = data as OrganizationMember;
      if (saved.character_id) {
        void this.solidifyMembershipKnowledge(userId, organizationId, {
          characterId: saved.character_id,
          characterName: saved.character_name,
          role: saved.role ?? member.role,
        });
      }
      return saved;
    } catch (error) {
      logger.error({ error, userId, organizationId, member }, 'Failed to add member');
      throw error;
    }
  }

  /** Exact / unique Character Book match by name (case-insensitive). */
  private async resolveUniqueCharacterByName(
    userId: string,
    name: string,
  ): Promise<{ id: string; name: string } | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const { data, error } = await supabaseAdmin
      .from('characters')
      .select('id, name, alias')
      .eq('user_id', userId)
      .ilike('name', trimmed)
      .limit(2);
    if (!error && data?.length === 1) {
      return { id: data[0].id, name: data[0].name || trimmed };
    }

    // Fallback: roster first-name / short label uniquely matches one Character Book card
    // via containment (e.g. roster "Wiriya" ↔ book "Wiriya S.").
    const needle = normalizeNameKey(trimmed);
    if (!needle || needle.length < 2) return null;
    const { data: pool, error: poolErr } = await supabaseAdmin
      .from('characters')
      .select('id, name, alias')
      .eq('user_id', userId)
      .limit(500);
    if (poolErr || !pool?.length) return null;

    const matches = pool.filter((row) => {
      const labels = [row.name, ...((row.alias as string[] | null) ?? [])].filter(Boolean) as string[];
      return labels.some((label) => {
        const norm = normalizeNameKey(label);
        if (!norm) return false;
        if (norm === needle) return true;
        return namesOverlapByContainment(needle, norm);
      });
    });
    if (matches.length !== 1) return null;
    return { id: matches[0].id, name: matches[0].name || trimmed };
  }

  /**
   * Persist Character Book ids onto name-only roster rows when the match is unique.
   * Makes org People → Character Groups a true two-way link for every roster member.
   */
  private async linkNameOnlyMembers(
    userId: string,
    organizationId: string,
    members: OrganizationMember[],
  ): Promise<OrganizationMember[]> {
    if (!members.length) return members;
    const out: OrganizationMember[] = [];
    let changed = false;

    for (const member of members) {
      if (member.character_id) {
        out.push(member);
        continue;
      }
      const resolved = await this.resolveUniqueCharacterByName(userId, member.character_name);
      if (!resolved) {
        out.push(member);
        continue;
      }

      // Prefer existing durable row for this character_id over a parallel name-only row.
      const { data: existingById } = await supabaseAdmin
        .from('organization_members')
        .select(ORG_MEMBER_COLS)
        .eq('user_id', userId)
        .eq('organization_id', organizationId)
        .eq('character_id', resolved.id)
        .maybeSingle();

      if (existingById && existingById.id !== member.id) {
        await supabaseAdmin
          .from('organization_members')
          .delete()
          .eq('id', member.id)
          .eq('user_id', userId);
        out.push(existingById as OrganizationMember);
        changed = true;
        continue;
      }

      const { data: updated, error } = await supabaseAdmin
        .from('organization_members')
        .update({
          character_id: resolved.id,
          character_name: resolved.name,
        })
        .eq('id', member.id)
        .eq('user_id', userId)
        .select(ORG_MEMBER_COLS)
        .maybeSingle();

      if (error || !updated) {
        out.push(member);
        continue;
      }
      changed = true;
      out.push(updated as OrganizationMember);
      void this.solidifyMembershipKnowledge(userId, organizationId, {
        characterId: resolved.id,
        characterName: resolved.name,
        role: updated.role ?? member.role,
      });
    }

    if (changed) this.invalidateOrganizations(userId);
    return out;
  }

  /** Name strings that may appear on legacy name-only roster rows for this person. */
  private collectMembershipNameCandidates(
    fullName: string,
    aliases: string[] = [],
  ): string[] {
    const out: string[] = [];
    const push = (value: string | undefined) => {
      const trimmed = value?.trim();
      if (!trimmed) return;
      if (!out.some((v) => v.toLowerCase() === trimmed.toLowerCase())) out.push(trimmed);
    };
    push(fullName);
    for (const alias of aliases) push(alias);
    const { firstName } = splitPersonName(fullName);
    if (firstName && firstName.length >= 2 && firstName.toLowerCase() !== fullName.trim().toLowerCase()) {
      push(firstName);
    }
    return out;
  }

  /**
   * Persist person↔group membership into entity_facts so Character Knowledge /
   * Working Memory treat it as user-asserted lore (not UI-only roster state).
   * Employment seats (employee / intern / contractor) also write Info → Work
   * attributes (workplace + occupation).
   */
  private async solidifyMembershipKnowledge(
    userId: string,
    organizationId: string,
    link: { characterId: string; characterName: string; role?: string | null },
  ): Promise<void> {
    try {
      const org = await this.getOwnedOrganizationRef(userId, organizationId);
      const orgName = org?.name?.trim() || 'this group';
      const role = link.role?.trim();
      const { entityFactsService } = await import('./entityFactsService');
      const { workAttributesFromEmploymentMembership } = await import(
        './kinship/membershipWorkAttributes'
      );
      const { entityAttributeDetector } = await import(
        './conversationCentered/entityAttributeDetector'
      );

      const characterFact = role
        ? `Member of ${orgName} (${role})`
        : `Member of ${orgName}`;
      const orgFact = role
        ? `${link.characterName} is a ${role} in this group`
        : `${link.characterName} is a member of this group`;

      await Promise.all([
        entityFactsService.assertFact(
          userId,
          link.characterId,
          'character',
          characterFact,
          'relationship',
          0.96,
        ),
        entityFactsService.assertFact(
          userId,
          organizationId,
          'organization',
          orgFact,
          'people',
          0.96,
        ),
      ]);

      const workAttrs = workAttributesFromEmploymentMembership({
        role,
        organizationName: org?.name?.trim() || '',
      });
      if (workAttrs.length > 0) {
        const evidence = `Labeled ${role} of ${orgName} in Groups & Organizations`;
        const evidenceSourceIds = [`org-membership:${organizationId}`];
        await Promise.all(
          workAttrs.map((attr) =>
            entityAttributeDetector.saveAttribute(userId, {
              entityId: link.characterId,
              entityType: 'character',
              attributeType: attr.attributeType,
              attributeValue: attr.attributeValue,
              confidence: 0.96,
              isCurrent: true,
              evidence,
              evidenceSourceIds,
            }),
          ),
        );
        await entityFactsService.assertFact(
          userId,
          link.characterId,
          'character',
          `Works at ${orgName}`,
          'career',
          0.96,
        );
      }
    } catch (err) {
      logger.warn(
        { err, userId, organizationId, characterId: link.characterId },
        'Membership knowledge solidify failed (roster row still saved)',
      );
    }
  }

  /**
   * Remove a member from an organization
   */
  async removeMember(userId: string, organizationId: string, memberId: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { data: member, error: fetchErr } = await supabaseAdmin
        .from('organization_members')
        .select('character_id, character_name')
        .eq('id', memberId)
        .eq('organization_id', organizationId)
        .eq('user_id', userId)
        .maybeSingle();
      if (fetchErr) throw fetchErr;

      const { error } = await supabaseAdmin
        .from('organization_members')
        .delete()
        .eq('id', memberId)
        .eq('organization_id', organizationId)
        .eq('user_id', userId);

      if (error) throw error;

      if (member?.character_id) {
        void this.retractMembershipKnowledge(userId, organizationId, {
          characterId: member.character_id,
          characterName: member.character_name,
        });
      }
    } catch (error) {
      logger.error({ error, userId, organizationId, memberId }, 'Failed to remove member');
      throw error;
    }
  }

  /**
   * Counterpart to solidifyMembershipKnowledge — retracts the "Member of X" /
   * "Y is a member" facts asserted when the roster row was added, so removing
   * someone from a group doesn't leave a stale membership fact behind.
   */
  private async retractMembershipKnowledge(
    userId: string,
    organizationId: string,
    link: { characterId: string; characterName: string },
  ): Promise<void> {
    try {
      const org = await this.getOwnedOrganizationRef(userId, organizationId);
      const orgName = org?.name?.trim();
      if (!orgName) return;
      const { entityFactsService } = await import('./entityFactsService');

      await Promise.all([
        entityFactsService.retractFactsMatching(userId, link.characterId, 'character', 'relationship', orgName),
        entityFactsService.retractFactsMatching(userId, organizationId, 'organization', 'people', link.characterName),
      ]);
    } catch (err) {
      logger.warn(
        { err, userId, organizationId, characterId: link.characterId },
        'Membership knowledge retraction failed (roster row still removed)',
      );
    }
  }

  /**
   * Get stories for an organization
   */
  async getStories(organizationId: string): Promise<OrganizationStory[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_stories')
        .select(ORG_STORY_COLS)
        .eq('organization_id', organizationId)
        .order('date', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      logger.error({ error, organizationId }, 'Failed to get stories');
      return [];
    }
  }

  /**
   * Get events for an organization
   */
  async getEvents(organizationId: string): Promise<OrganizationEvent[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_events')
        .select(ORG_EVENT_COLS)
        .eq('organization_id', organizationId)
        .order('date', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      logger.error({ error, organizationId }, 'Failed to get events');
      return [];
    }
  }

  /**
   * Get locations for an organization
   */
  async getLocations(organizationId: string): Promise<OrganizationLocation[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_locations')
        .select(ORG_LOCATION_COLS)
        .eq('organization_id', organizationId)
        .order('last_visited', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      logger.error({ error, organizationId }, 'Failed to get locations');
      return [];
    }
  }

  /**
   * Derive a group's events & locations from its MEMBERS' appearances across
   * the user's chat threads / journal entries. Unlike organization_events /
   * organization_locations (manual overlays), this reads the auto-extracted
   * character timelines + canonical locations so the modal always reflects
   * what was actually discussed. Read-only and recomputed per request.
   */
  async getDerivedContext(userId: string, organizationId: string): Promise<DerivedGroupContext> {
    try {
      const hierarchy = await this.getGroupHierarchy(userId, organizationId);
      const members = await this.getMembers(organizationId);
      const idToName = new Map<string, string>();
      const directCharIds = new Set<string>();
      for (const m of members) {
        if (m.character_id) {
          idToName.set(m.character_id, m.character_name);
          directCharIds.add(m.character_id);
        }
      }

      // Include subgroup rosters so parent groups inherit their events.
      const charToSubgroups = new Map<string, Array<{ id: string; name: string }>>();
      const subgroupMemberSets = new Map<string, Set<string>>();
      for (const sg of hierarchy.subgroups) {
        const sgMembers = await this.getMembers(sg.id);
        const sgSet = new Set<string>();
        for (const m of sgMembers) {
          if (!m.character_id) continue;
          sgSet.add(m.character_id);
          idToName.set(m.character_id, m.character_name);
          const list = charToSubgroups.get(m.character_id) ?? [];
          if (!list.some(x => x.id === sg.id)) list.push({ id: sg.id, name: sg.name });
          charToSubgroups.set(m.character_id, list);
        }
        subgroupMemberSets.set(sg.id, sgSet);
      }

      const characterIds = [...idToName.keys()];
      const [rawEvents, locations] = await Promise.all([
        this.deriveEvents(userId, organizationId, idToName),
        characterIds.length > 0
          ? this.deriveLocations(userId, characterIds, idToName)
          : Promise.resolve([]),
      ]);

      const events = rawEvents.map(ev => {
        const involvedIds = ev.involved
          .map(name => {
            for (const [id, n] of idToName) if (n === name) return id;
            return null;
          })
          .filter((id): id is string => Boolean(id));

        const subgroupNames = new Set<string>();
        let fromDirect = false;
        let fromSubgroup = false;
        for (const id of involvedIds) {
          if (directCharIds.has(id)) fromDirect = true;
          for (const sg of charToSubgroups.get(id) ?? []) subgroupNames.add(sg.name);
          for (const [sgId, sgSet] of subgroupMemberSets) {
            if (sgSet.has(id)) {
              fromSubgroup = true;
              const sgNode = hierarchy.subgroups.find(s => s.id === sgId);
              if (sgNode) subgroupNames.add(sgNode.name);
            }
          }
        }

        let scope: DerivedGroupEvent['scope'] = 'direct';
        if (fromDirect && fromSubgroup) scope = 'hierarchy';
        else if (fromSubgroup && !fromDirect) scope = 'subgroup';

        return {
          ...ev,
          audience: this.classifyGroupEventAudience(ev),
          scope,
          subgroup_names: subgroupNames.size > 0 ? [...subgroupNames] : undefined,
        };
      });

      return { events, locations, hierarchy };
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to derive group context');
      return {
        events: [],
        locations: [],
        hierarchy: { subgroups: [], related: [] },
      };
    }
  }

  /** Parent / subgroups / affiliated groups for an organization. */
  async getGroupHierarchy(userId: string, organizationId: string): Promise<DerivedGroupHierarchy> {
    const orgs = await this.listOrganizations(userId);
    const orgById = new Map(orgs.map(o => [o.id, o]));
    const rels = await this.getRelationships(userId, organizationId);
    const inferred = (notes?: string) => Boolean(notes?.startsWith('[auto-inferred]'));

    let parent: DerivedGroupHierarchyNode | undefined;
    const subgroups: DerivedGroupHierarchyNode[] = [];
    const related: DerivedGroupHierarchyNode[] = [];

    for (const rel of rels) {
      const otherId = rel.from_org_id === organizationId ? rel.to_org_id : rel.from_org_id;
      const other = orgById.get(otherId);
      if (!other) continue;
      const node: DerivedGroupHierarchyNode = {
        id: other.id,
        name: other.name,
        group_type: other.group_type ?? other.type,
        relationship_type: rel.relationship_type,
        inferred: inferred(rel.notes),
      };

      if (rel.relationship_type === 'part_of' || rel.relationship_type === 'spawned_from') {
        if (rel.from_org_id === organizationId) {
          // this org is part of other → parent
          parent = { ...node, relationship_type: rel.relationship_type };
        } else {
          // other is part of this org → subgroup
          const sgMembers = await this.getMembers(other.id);
          subgroups.push({ ...node, member_count: sgMembers.length });
        }
      } else {
        related.push(node);
      }
    }

    subgroups.sort((a, b) => a.name.localeCompare(b.name));
    related.sort((a, b) => a.name.localeCompare(b.name));
    return { parent, subgroups, related };
  }

  classifyGroupEventAudience(event: Pick<DerivedGroupEvent, 'user_was_present' | 'involved' | 'type' | 'title' | 'summary'>): GroupEventAudience {
    if (event.user_was_present) return 'with_user';

    const GROUP_WIDE_TYPES = /\b(meeting|gathering|show|game|party|concert|tournament|match|launch|festival|protest|strike|scandal|election|reunion|trip|tour|retreat|summit|assembly|rally)\b/i;
    const GROUP_WIDE_TEXT = /\b(the group|everyone|whole team|all of us|the band|the scene|the community|the crew|the family|group-wide|entire group)\b/i;

    if (event.involved.length >= 2) return 'group_wide';
    if (GROUP_WIDE_TYPES.test(event.type) || GROUP_WIDE_TYPES.test(event.title)) return 'group_wide';
    if (event.summary && GROUP_WIDE_TEXT.test(event.summary)) return 'group_wide';
    return 'without_user';
  }

  /**
   * Canonical organization events. Not member-overlap chronology.
   * A member attending an unrelated concert does not become an org event.
   */
  private async deriveEvents(
    userId: string,
    organizationId: string,
    idToName: Map<string, string>
  ): Promise<DerivedGroupEvent[]> {
    const stitched = await stitchedTimelineService.getStitchedTimelineForOrganization(userId, organizationId);
    const rows = [...(stitched.items ?? []), ...(stitched.unresolved_items ?? [])];
    if (rows.length === 0) return [];

    const eventIds = [...new Set(rows.map((item) => item.sourceId).filter(Boolean))];
    const { data: peopleRows } = eventIds.length
      ? await supabaseAdmin
          .from('resolved_events')
          .select('id, people')
          .eq('user_id', userId)
          .in('id', eventIds)
      : { data: [] };
    const peopleByEvent = new Map(
      (peopleRows ?? []).map((row) => [row.id as string, (row.people as string[] | null) ?? []]),
    );

    const events: DerivedGroupEvent[] = [];
    for (const item of rows) {
      const occurred =
        item.occurrenceStatus === 'unresolved' ? null : item.occurredAt ?? item.temporal?.occurred.start ?? null;
      const peopleIds = peopleByEvent.get(item.sourceId) ?? [];
      const involved = peopleIds
        .map((id) => idToName.get(id))
        .filter((name): name is string => Boolean(name));
      events.push({
        id: item.id,
        title: item.title,
        date: occurred,
        type: item.canonicalEventType ?? item.sourceType ?? 'other',
        summary: item.body || undefined,
        involved,
        user_was_present: item.userPresence === 'attended',
        source: 'conversation',
      });
    }

    return events
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      .slice(0, 50);
  }

  /** Locations tied to members, from locations.associated_character_ids. */
  private async deriveLocations(
    userId: string,
    characterIds: string[],
    idToName: Map<string, string>
  ): Promise<DerivedGroupLocation[]> {
    const { data, error } = await supabaseAdmin
      .from('locations')
      .select('id, name, type, importance_score, associated_character_ids')
      .eq('user_id', userId)
      .overlaps('associated_character_ids', characterIds)
      .order('importance_score', { ascending: false })
      .limit(50);
    if (error || !data) return [];

    return (data as Array<{
      id: string;
      name: string | null;
      type: string | null;
      importance_score: number | null;
      associated_character_ids: string[] | null;
    }>)
      .filter(row => (row.name ?? '').trim().length > 0)
      .map(row => ({
        id: row.id,
        name: (row.name ?? '').trim(),
        type: row.type ?? undefined,
        importance_score: row.importance_score ?? undefined,
        involved: (row.associated_character_ids ?? [])
          .map(id => idToName.get(id))
          .filter((n): n is string => Boolean(n)),
        source: 'conversation' as const,
      }));
  }

  /**
   * Delete an organization (cascades to members, stories, events, locations via FK)
   */
  async deleteOrganization(userId: string, organizationId: string, reason?: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { data: org } = await supabaseAdmin
        .from('organizations')
        .select('id, name, metadata')
        .eq('id', organizationId)
        .eq('user_id', userId)
        .maybeSingle();

      if (org) {
        const { entityDeletionRecoveryService } = await import('./entityDeletionRecoveryService');
        await entityDeletionRecoveryService.runBeforeDelete(userId, {
          entityType: 'organization',
          entityId: org.id as string,
          name: org.name as string,
          metadata: (org.metadata as Record<string, unknown> | null) ?? {},
          reason: reason ?? 'user_deleted_organization_from_ui',
          mode: 'permanent',
        });
      }

      const { error } = await supabaseAdmin
        .from('organizations')
        .delete()
        .eq('id', organizationId)
        .eq('user_id', userId);

      if (error) throw error;
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to delete organization');
      throw error;
    }
  }

  /**
   * Add an event to an organization
   */
  async addEvent(
    userId: string,
    organizationId: string,
    event: { title: string; date: string; type?: OrganizationEvent['type']; event_id?: string }
  ): Promise<OrganizationEvent> {
    this.invalidateOrganizations(userId);
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_events')
        .insert({
          user_id: userId,
          organization_id: organizationId,
          title: event.title,
          date: event.date,
          type: event.type || 'other',
          event_id: event.event_id,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to add event');
      throw error;
    }
  }

  /**
   * Remove an event from an organization
   */
  async removeEvent(userId: string, organizationId: string, eventId: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { error } = await supabaseAdmin
        .from('organization_events')
        .delete()
        .eq('id', eventId)
        .eq('organization_id', organizationId)
        .eq('user_id', userId);

      if (error) throw error;
    } catch (error) {
      logger.error({ error, userId, organizationId, eventId }, 'Failed to remove event');
      throw error;
    }
  }

  /**
   * Add a story to an organization
   */
  async addStory(
    userId: string,
    organizationId: string,
    story: { title: string; summary: string; date: string; memory_id?: string }
  ): Promise<OrganizationStory> {
    this.invalidateOrganizations(userId);
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_stories')
        .insert({
          user_id: userId,
          organization_id: organizationId,
          title: story.title,
          summary: story.summary,
          date: story.date,
          memory_id: story.memory_id,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to add story');
      throw error;
    }
  }

  /**
   * Remove a story from an organization
   */
  async removeStory(userId: string, organizationId: string, storyId: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { error } = await supabaseAdmin
        .from('organization_stories')
        .delete()
        .eq('id', storyId)
        .eq('organization_id', organizationId)
        .eq('user_id', userId);

      if (error) throw error;
    } catch (error) {
      logger.error({ error, userId, organizationId, storyId }, 'Failed to remove story');
      throw error;
    }
  }

  /**
   * Add a location to an organization
   */
  async addLocation(
    userId: string,
    organizationId: string,
    location: { location_name: string; location_id?: string; visit_count?: number; last_visited?: string }
  ): Promise<OrganizationLocation> {
    this.invalidateOrganizations(userId);
    try {
      const { data: ownedOrganization, error: organizationError } = await supabaseAdmin
        .from('organizations')
        .select('id')
        .eq('id', organizationId)
        .eq('user_id', userId)
        .maybeSingle();
      if (organizationError) throw organizationError;
      if (!ownedOrganization) throw new Error('Organization not found');

      let locationName = location.location_name;
      if (location.location_id) {
        const { data: ownedLocation, error: locationError } = await supabaseAdmin
          .from('locations')
          .select('id, name')
          .eq('id', location.location_id)
          .eq('user_id', userId)
          .maybeSingle();
        if (locationError) throw locationError;
        if (!ownedLocation) throw new Error('Location not found');
        locationName = ownedLocation.name;

        const { data: existingRows, error: existingError } = await supabaseAdmin
          .from('organization_locations')
          .select(ORG_LOCATION_COLS)
          .eq('user_id', userId)
          .eq('organization_id', organizationId)
          .eq('location_id', location.location_id)
          .limit(1);
        if (existingError) throw existingError;
        if (existingRows?.[0]) return existingRows[0] as OrganizationLocation;
      }

      const { data, error } = await supabaseAdmin
        .from('organization_locations')
        .insert({
          user_id: userId,
          organization_id: organizationId,
          location_name: locationName,
          location_id: location.location_id,
          visit_count: location.visit_count || 1,
          last_visited: location.last_visited,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to add location');
      throw error;
    }
  }

  /**
   * Link a Places Book (or name-only) site onto an organization.
   * Resolves an existing location card by name when location_id is omitted.
   */
  async attachOrganizationSite(
    userId: string,
    organizationId: string,
    site: { location_name: string; location_id?: string },
  ): Promise<OrganizationLocation> {
    let locationId = site.location_id;
    let locationName = site.location_name.trim();
    if (!locationId && locationName) {
      const { data, error } = await supabaseAdmin
        .from('locations')
        .select('id, name')
        .eq('user_id', userId);
      if (error) throw error;
      const key = locationName.toLowerCase();
      const match = (data ?? []).find((row) => String(row.name ?? '').trim().toLowerCase() === key);
      if (match) {
        locationId = match.id as string;
        locationName = String(match.name);
      }
    }
    return this.addLocation(userId, organizationId, {
      location_name: locationName,
      location_id: locationId,
    });
  }

  /**
   * Nest a subgroup at a parent company's site: both orgs get the same
   * organization_locations row so the network can group children by place.
   */
  async attachChildToParentSite(
    userId: string,
    childOrgId: string,
    parentOrgId: string,
    site: { location_name: string; location_id?: string },
  ): Promise<OrganizationLocation> {
    await this.attachOrganizationSite(userId, parentOrgId, site);
    return this.attachOrganizationSite(userId, childOrgId, site);
  }

  /**
   * Remove a location from an organization
   */
  async removeLocation(userId: string, organizationId: string, locationId: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { error } = await supabaseAdmin
        .from('organization_locations')
        .delete()
        .eq('id', locationId)
        .eq('organization_id', organizationId)
        .eq('user_id', userId);

      if (error) throw error;
    } catch (error) {
      logger.error({ error, userId, organizationId, locationId }, 'Failed to remove location');
      throw error;
    }
  }

  // ── Organization Relationships ──────────────────────────────────────

  async addRelationship(
    userId: string,
    fromOrgId: string,
    toOrgId: string,
    relationshipType: OrgRelationshipType,
    notes?: string
  ): Promise<OrganizationRelationship> {
    this.invalidateOrganizations(userId);
    try {
      const [fromOrg, toOrg] = await Promise.all([
        this.getOwnedOrganizationRef(userId, fromOrgId),
        this.getOwnedOrganizationRef(userId, toOrgId),
      ]);
      if (!fromOrg || !toOrg) throw new Error('Organization not found');
      if (fromOrgId === toOrgId) throw new Error('An organization cannot relate to itself');

      const { data, error } = await supabaseAdmin
        .from('organization_relationships')
        .insert({
          user_id: userId,
          from_org_id: fromOrgId,
          to_org_id: toOrgId,
          relationship_type: relationshipType,
          notes,
        })
        .select()
        .single();

      if (error) throw error;
      if (relationshipType === 'part_of') {
        const { error: parentError } = await supabaseAdmin
          .from('organizations')
          .update({ parent_group_id: toOrgId, updated_at: new Date().toISOString() })
          .eq('id', fromOrgId)
          .eq('user_id', userId);
        if (parentError) throw parentError;
      }
      return data;
    } catch (error) {
      logger.error({ error, userId, fromOrgId, toOrgId }, 'Failed to add organization relationship');
      throw error;
    }
  }

  /** Idempotent insert — returns true if created, false if already existed. */
  async ensureRelationship(
    userId: string,
    fromOrgId: string,
    toOrgId: string,
    relationshipType: OrgRelationshipType,
    notes?: string
  ): Promise<boolean> {
    if (fromOrgId === toOrgId) return false;
    try {
      const { data: existing } = await supabaseAdmin
        .from('organization_relationships')
        .select('id')
        .eq('user_id', userId)
        .eq('from_org_id', fromOrgId)
        .eq('to_org_id', toOrgId)
        .eq('relationship_type', relationshipType)
        .maybeSingle();
      if (existing) {
        if (relationshipType === 'part_of') {
          await supabaseAdmin
            .from('organizations')
            .update({ parent_group_id: toOrgId, updated_at: new Date().toISOString() })
            .eq('id', fromOrgId)
            .eq('user_id', userId);
          this.invalidateOrganizations(userId);
        }
        return false;
      }
      await this.addRelationship(userId, fromOrgId, toOrgId, relationshipType, notes);
      return true;
    } catch (error) {
      logger.debug({ error, userId, fromOrgId, toOrgId }, 'ensureRelationship skipped');
      return false;
    }
  }

  async removeRelationship(userId: string, relationshipId: string): Promise<void> {
    this.invalidateOrganizations(userId);
    try {
      const { data: relationship, error: readError } = await supabaseAdmin
        .from('organization_relationships')
        .select('*')
        .eq('id', relationshipId)
        .eq('user_id', userId)
        .maybeSingle();
      if (readError) throw readError;
      if (!relationship) throw new Error('Relationship not found');

      const { error } = await supabaseAdmin
        .from('organization_relationships')
        .delete()
        .eq('id', relationshipId)
        .eq('user_id', userId);

      if (error) throw error;
      if (relationship.relationship_type === 'part_of') {
        const { error: parentError } = await supabaseAdmin
          .from('organizations')
          .update({ parent_group_id: null, updated_at: new Date().toISOString() })
          .eq('id', relationship.from_org_id)
          .eq('user_id', userId)
          .eq('parent_group_id', relationship.to_org_id);
        if (parentError) throw parentError;
      }
    } catch (error) {
      logger.error({ error, userId, relationshipId }, 'Failed to remove organization relationship');
      throw error;
    }
  }

  async removeRelationshipsBetween(userId: string, orgIdA: string, orgIdB: string): Promise<number> {
    const relationships = await this.getRelationships(userId, orgIdA);
    const matches = relationships.filter(rel =>
      (rel.from_org_id === orgIdA && rel.to_org_id === orgIdB) ||
      (rel.from_org_id === orgIdB && rel.to_org_id === orgIdA),
    );
    for (const rel of matches) {
      await this.removeRelationship(userId, rel.id);
    }
    return matches.length;
  }

  async updateRelationship(
    userId: string,
    relationshipId: string,
    relationshipType: OrgRelationshipType,
    notes?: string,
  ): Promise<OrganizationRelationship> {
    this.invalidateOrganizations(userId);
    const { data: existing, error: readError } = await supabaseAdmin
      .from('organization_relationships')
      .select('*')
      .eq('id', relationshipId)
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) throw readError;
    if (!existing) throw new Error('Relationship not found');

    const { data, error } = await supabaseAdmin
      .from('organization_relationships')
      .update({ relationship_type: relationshipType, notes: notes || null })
      .eq('id', relationshipId)
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;

    if (existing.relationship_type === 'part_of' && relationshipType !== 'part_of') {
      const { error: clearError } = await supabaseAdmin
        .from('organizations')
        .update({ parent_group_id: null, updated_at: new Date().toISOString() })
        .eq('id', existing.from_org_id)
        .eq('user_id', userId)
        .eq('parent_group_id', existing.to_org_id);
      if (clearError) throw clearError;
    } else if (relationshipType === 'part_of') {
      const { error: parentError } = await supabaseAdmin
        .from('organizations')
        .update({ parent_group_id: existing.to_org_id, updated_at: new Date().toISOString() })
        .eq('id', existing.from_org_id)
        .eq('user_id', userId);
      if (parentError) throw parentError;
    }

    return data as OrganizationRelationship;
  }

  async getRelationships(userId: string, orgId: string): Promise<OrganizationRelationship[]> {
    try {
      const { data, error } = await supabaseAdmin
        .from('organization_relationships')
        .select('*')
        .eq('user_id', userId)
        .or(`from_org_id.eq.${orgId},to_org_id.eq.${orgId}`)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data || [];
    } catch (error) {
      logger.error({ error, userId, orgId }, 'Failed to get organization relationships');
      return [];
    }
  }

  /**
   * Get all organizations that contain a given character as a member.
   * Matches durable `character_id` links and legacy name-only roster rows so
   * Character modal ↔ Groups modal stay bidirectional.
   *
   * Uses separate queries (not PostgREST `or`) so names with spaces/punctuation
   * cannot break the whole lookup and return an empty Groups section.
   */
  async getOrganizationsByCharacter(
    userId: string,
    characterId?: string,
    characterName?: string
  ): Promise<Organization[]> {
    try {
      let resolvedName = characterName?.trim() || '';
      let aliases: string[] = [];
      if (characterId) {
        const { data: character } = await supabaseAdmin
          .from('characters')
          .select('name, alias')
          .eq('id', characterId)
          .eq('user_id', userId)
          .maybeSingle();
        if (character?.name?.trim()) resolvedName = character.name.trim();
        else if (!resolvedName) resolvedName = '';
        aliases = Array.isArray(character?.alias) ? (character.alias as string[]) : [];
      }

      const orgIds = new Set<string>();

      if (characterId) {
        const { data: byId, error: byIdErr } = await supabaseAdmin
          .from('organization_members')
          .select('organization_id')
          .eq('user_id', userId)
          .eq('character_id', characterId);
        if (byIdErr) throw byIdErr;
        for (const row of byId ?? []) {
          if (row.organization_id) orgIds.add(row.organization_id);
        }
      }

      // Legacy name-only roster rows: match full name, aliases, and first name.
      const nameCandidates = this.collectMembershipNameCandidates(resolvedName, aliases);
      for (const candidate of nameCandidates) {
        const { data: byName, error: byNameErr } = await supabaseAdmin
          .from('organization_members')
          .select('organization_id')
          .eq('user_id', userId)
          .ilike('character_name', candidate);
        if (byNameErr) throw byNameErr;
        for (const row of byName ?? []) {
          if (row.organization_id) orgIds.add(row.organization_id);
        }
      }

      if (orgIds.size === 0) return [];

      // getOrganizationsChunked → getOrganization also auto-links name-only rows.
      const orgs = await this.getOrganizationsChunked(userId, [...orgIds]);
      return orgs.filter(
        (o): o is Organization => o !== null && !isArchivedRecord(o.metadata, o.status),
      );
    } catch (error) {
      logger.error({ error, userId, characterId, characterName }, 'Failed to get organizations by character');
      return [];
    }
  }

  /**
   * Load many organizations in bounded batches. `getOrganization` fans out to
   * members + stories + events + locations per org, so loading ALL orgs at once
   * materialized whole subgraphs simultaneously (OOM contributor — see
   * docs/oom-root-cause-report.md). Process in small chunks instead.
   */
  private async getOrganizationsChunked(
    userId: string,
    orgIds: string[],
    chunkSize = 5
  ): Promise<Array<Organization | null>> {
    const out: Array<Organization | null> = [];
    for (let i = 0; i < orgIds.length; i += chunkSize) {
      const batch = orgIds.slice(i, i + chunkSize);
      // Isolate failures so one bad org does not wipe the whole Groups section.
      const batchResult = await Promise.all(
        batch.map(async (id) => {
          try {
            return await this.getOrganization(userId, id);
          } catch (error) {
            logger.warn({ error, userId, organizationId: id }, 'Skipping org in by-character batch');
            return null;
          }
        }),
      );
      out.push(...batchResult);
    }
    return out;
  }

  /** Other group memberships for each roster member (excludes the current org). */
  async getMemberAffiliationsBatch(
    userId: string,
    organizationId: string
  ): Promise<Record<string, Array<{ id: string; name: string; group_type?: string }>>> {
    try {
      const org = await this.getOrganization(userId, organizationId);
      if (!org?.members?.length) return {};

      const characterIds = [...new Set(
        org.members.map(m => m.character_id).filter((id): id is string => Boolean(id))
      )];
      if (characterIds.length === 0) return {};

      const { data: rows, error } = await supabaseAdmin
        .from('organization_members')
        .select('character_id, organization_id')
        .eq('user_id', userId)
        .in('character_id', characterIds)
        .neq('organization_id', organizationId);

      if (error) throw error;
      if (!rows?.length) return {};

      const orgIds = [...new Set(rows.map(r => r.organization_id as string))];
      const orgs = await this.getOrganizationsChunked(userId, orgIds);
      const orgById = new Map(
        orgs
          .filter(
            (o): o is Organization =>
              o !== null && !isArchivedRecord(o.metadata, o.status),
          )
          .map(o => [o.id, o])
      );

      const result: Record<string, Array<{ id: string; name: string; group_type?: string }>> = {};
      for (const row of rows as Array<{ character_id: string; organization_id: string }>) {
        const other = orgById.get(row.organization_id);
        if (!other) continue;
        const list = result[row.character_id] ?? (result[row.character_id] = []);
        if (list.some(o => o.id === other.id)) continue;
        list.push({
          id: other.id,
          name: other.name,
          group_type: other.group_type ?? other.type,
        });
      }
      return result;
    } catch (error) {
      logger.error({ error, userId, organizationId }, 'Failed to get member affiliations batch');
      return {};
    }
  }

  /**
   * One primary affiliation per character for Character Book cards.
   * Lightweight: memberships + org name/type only (no full org subgraph).
   */
  async getPrimaryAffiliationsByCharacterIds(
    userId: string,
    characterIds: string[],
    opts?: { preferredOrgIdByCharacter?: Record<string, string | undefined> },
  ): Promise<
    Record<
      string,
      { id: string; name: string; group_type?: string; role?: string | null; status?: string }
    >
  > {
    const uniq = [...new Set(characterIds.filter(Boolean))];
    if (uniq.length === 0) return {};

    try {
      const { data: memberships, error } = await supabaseAdmin
        .from('organization_members')
        .select('character_id, organization_id, role, status')
        .eq('user_id', userId)
        .in('character_id', uniq);
      if (error) throw error;
      if (!memberships?.length) return {};

      const orgIds = [...new Set(memberships.map((m) => m.organization_id as string).filter(Boolean))];
      const { data: orgs, error: orgErr } = await supabaseAdmin
        .from('organizations')
        .select('id, name, type, group_type, usage_count, status, metadata')
        .eq('user_id', userId)
        .in('id', orgIds);
      if (orgErr) throw orgErr;

      const orgById = new Map(
        (orgs ?? [])
          // Archived groups must not tag people cards (member tags).
          .filter((o) => !isArchivedRecord(o.metadata, o.status as string | null))
          .map((o) => [
            o.id as string,
            {
              id: o.id as string,
              name: String(o.name ?? ''),
              type: String(o.type ?? ''),
              group_type: String(o.group_type ?? o.type ?? ''),
              usage_count: Number(o.usage_count ?? 0),
              status: String(o.status ?? 'active'),
            },
          ]),
      );

      const score = (
        membership: { role?: string | null; status?: string | null },
        org: { group_type: string; usage_count: number; status: string },
        preferred: boolean,
      ): number => {
        let s = 0;
        if (preferred) s += 1000;
        const mStatus = String(membership.status ?? 'active').toLowerCase();
        if (mStatus === 'active') s += 100;
        else if (mStatus === 'honorary') s += 40;
        else if (mStatus === 'former') s += 15;
        const role = String(membership.role ?? '').toLowerCase();
        if (/head|founder|leader|owner|captain/.test(role)) s += 55;
        else if (/member|resident/.test(role)) s += 25;
        const gType = org.group_type.toLowerCase();
        if (/company|employer|work|brand|vendor/.test(gType)) s += 45;
        else if (/friend_group|crew|band|club|team|sports|household|family|martial/.test(gType)) s += 35;
        if (org.status === 'active') s += 10;
        s += Math.min(25, org.usage_count);
        return s;
      };

      type Cand = {
        characterId: string;
        id: string;
        name: string;
        group_type?: string;
        role?: string | null;
        status?: string;
        score: number;
      };
      const best = new Map<string, Cand>();

      for (const row of memberships) {
        const characterId = row.character_id as string;
        const org = orgById.get(row.organization_id as string);
        if (!org?.name) continue;
        const preferredId = opts?.preferredOrgIdByCharacter?.[characterId];
        const cand: Cand = {
          characterId,
          id: org.id,
          name: org.name,
          group_type: org.group_type || org.type,
          role: row.role as string | null,
          status: (row.status as string) ?? 'active',
          score: score(row, org, Boolean(preferredId && preferredId === org.id)),
        };
        const prev = best.get(characterId);
        if (!prev || cand.score > prev.score) best.set(characterId, cand);
      }

      const out: Record<
        string,
        { id: string; name: string; group_type?: string; role?: string | null; status?: string }
      > = {};
      for (const [characterId, cand] of best) {
        out[characterId] = {
          id: cand.id,
          name: cand.name,
          group_type: cand.group_type,
          role: cand.role,
          status: cand.status,
        };
      }
      return out;
    } catch (error) {
      logger.error({ error, userId, count: uniq.length }, 'Failed to get primary affiliations batch');
      return {};
    }
  }
}

export const organizationService = new OrganizationService();
