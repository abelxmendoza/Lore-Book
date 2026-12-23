/**
 * Living Biography Service — Sprint I
 *
 * Turns the Sprint F biography snapshot (a backend artifact in
 * narrative_accounts) into a product-facing identity surface.
 *
 * This is primarily a PROJECTION layer:
 *   - no new tables
 *   - card fields reshape the existing snapshot
 *   - current focus is overlaid from live structured sources (quests /
 *     future timeline events) so the home card stays current without
 *     waiting for a full biography regenerate
 *
 * It reads biographyFoundationService.getBiography() — facts, themes,
 * periods, relationships, key events — and reshapes them into:
 *   1. A "Living Biography Card" (who am I / what's happening / who matters / what I'm focused on)
 *   2. A readable, evidence-backed "current chapter" label
 *   3. A factual "what's changed in your biography" diff (no new storage — derived on read)
 *   4. A staleness check that decides when the existing snapshot should refresh
 *
 * Rules carried over from the foundation service:
 *   - Facts only. Every label traces to an existing theme, period, event, or relationship.
 *   - No interpretation, psychology, or invented chapter names.
 */

import { supabaseAdmin } from './supabaseClient';
import { logger } from '../logger';
import { stitchedTimelineService, type StitchedTimelineItem } from './chronologyV2/stitchedTimelineService';

/** Occurrence from CanonicalTemporalModel only — never sortTime / recordedAt. */
function stitchedOccurredStart(item: StitchedTimelineItem): string | null {
  if (item.occurrenceStatus === 'unresolved' || item.temporal?.occurred.status === 'unanchored') {
    return null;
  }
  return item.temporal?.occurred.start ?? null;
}
import {
  biographyFoundationService,
  type BiographyOutput,
  type BiographyTheme,
  type LifePeriod,
} from './biographyFoundationService';
import { evaluateWrongDomain } from './characters/audit/wrongDomainCharacterGuard';
import {
  deriveKeyPeople,
  isExcludedFromKeyPeople,
  type KeyPersonCandidate,
} from './keyPeopleDerivation';
import { isSelfCharacterMetadata } from './relationships/relatedPersonType';

// ── Card types ────────────────────────────────────────────────────────────────

export type CurrentChapter = {
  label: string;
  evidence: string[];
};

export type LivingBiographyPerson = {
  name: string;
  relationship: string;
  status: string;
};

export type LivingBiographyCard = {
  name: string | null;
  currentChapter: CurrentChapter | null;
  topThemes: string[];
  keyPeople: LivingBiographyPerson[];
  currentFocus: string[];
  recentDevelopments: string[];
  lastUpdated: string | null;
  hasEnoughData: boolean;
  /** Live journal rows behind a no-snapshot fallback card (exact count when available). */
  sourceEntryCount?: number;
  /**
   * Live evidence behind a no-snapshot fallback card, so home can show
   * honest progress ("2 memories · 1 person so far") instead of a bare
   * "not enough lore yet" when facts exist outside journal_entries.
   */
  evidence?: {
    journalEntries: number;
    timelineMemories: number;
    people: number;
  };
  /**
   * True when a live evidence source failed and the card is empty, so it may
   * be empty for that reason
   * that reason — distinct from a genuinely empty account, and home must
   * not present it as "no lore yet".
   */
  evidenceUnavailable?: boolean;
};

export type NarrativeIdentityRecall = {
  content: string;
  card: LivingBiographyCard;
  provenance: {
    sourceEntryCount: number;
    timelineEventCount: number;
    relationshipCount: number;
    generatedAt: string | null;
  };
};

export type BiographyChange = {
  kind: 'new_chapter' | 'new_person' | 'new_milestone' | 'emerging_theme';
  label: string;
};

const MAX_THEMES = 3;
const MAX_PEOPLE = 4;
const MAX_FOCUS = 4;
const MAX_DEVELOPMENTS = 3;

/** Legacy snapshot strings that should never surface as "current focus". */
const STALE_FOCUS_RE = /\bepirus\b/i;

// ── Card projection ───────────────────────────────────────────────────────────

/**
 * Build the user-facing Living Biography Card from the existing snapshot.
 * Returns `hasEnoughData: false` (with nulls) when there isn't yet enough
 * foundation data to show an identity surface — never fabricates one.
 */
export async function getLivingBiographyCard(userId: string): Promise<LivingBiographyCard> {
  const bio = await biographyFoundationService.getBiography(userId);

  return buildLivingBiographyCard(userId, bio);
}

async function buildLivingBiographyCard(
  userId: string,
  bio: BiographyOutput | null,
): Promise<LivingBiographyCard> {

  if (!bio) {
    // No snapshot yet (fresh account) is not the same as no story: if live
    // journal / character evidence already exists, project an honest
    // evidence-only card from it instead of claiming "not enough lore".
    return buildLiveEvidenceCard(userId);
  }

  // Each live overlay is isolated: a stitched-timeline failure inside
  // deriveCurrentFocus must not blank a card the snapshot can already tell.
  const [focusResult, peopleResult] = await Promise.allSettled([
    deriveCurrentFocus(userId, bio),
    deriveLiveKeyPeople(userId, bio),
  ]);
  const currentFocus = focusResult.status === 'fulfilled' ? focusResult.value : [];
  const keyPeople = peopleResult.status === 'fulfilled' ? peopleResult.value : [];
  const recentDevelopments = deriveRecentDevelopments(bio);

  // A hollow snapshot (no chapter, themes, people, focus, or developments)
  // must not mask live facts filed after it was generated.
  if (
    !deriveCurrentChapter(bio, currentFocus)
    && bio.themes.length === 0
    && keyPeople.length === 0
    && currentFocus.length === 0
    && recentDevelopments.length === 0
  ) {
    return buildLiveEvidenceCard(userId);
  }

  // Background refresh — never blocks the response. Serves the current
  // snapshot immediately; regenerates quietly if enough new evidence exists
  // or the stored snapshot still carries known-stale focus copy.
  maybeRefreshInBackground(userId, bio);

  return {
    name: bio.facts.identity.name,
    currentChapter: deriveCurrentChapter(bio, currentFocus),
    topThemes: bio.themes.slice(0, MAX_THEMES).map(t => t.theme),
    keyPeople,
    currentFocus,
    recentDevelopments,
    lastUpdated: bio.generatedAt,
    hasEnoughData: true,
  };
}

type LiveJournalRow = {
  id?: string;
  content?: string | null;
  summary?: string | null;
  date?: string | null;
  created_at?: string | null;
};

/** One honest line per journal row: its stored summary, else its own opening words. */
function journalDevelopmentLine(row: LiveJournalRow): string | null {
  const raw = (row.summary?.trim() || row.content?.trim() || '').replace(/\s+/g, ' ');
  if (!raw) return null;
  return raw.length > 140 ? `${raw.slice(0, 137).trimEnd()}…` : raw;
}

const bootstrapLastAttemptAt = new Map<string, number>();
const BOOTSTRAP_COOLDOWN_MS = 6 * 3_600_000;

/**
 * Guarded bootstrap: once live evidence exists but no snapshot does, kick a
 * background biography generation (its own guards still apply — canonical
 * self + key events/relationships) so the full snapshot catches up. At most
 * one attempt per user per cooldown, never blocks the card response.
 */
function maybeBootstrapInBackground(userId: string): void {
  if (refreshInFlight.has(userId)) return;
  const last = bootstrapLastAttemptAt.get(userId) ?? 0;
  if (Date.now() - last < BOOTSTRAP_COOLDOWN_MS) return;
  bootstrapLastAttemptAt.set(userId, Date.now());
  refreshInFlight.add(userId);
  biographyFoundationService.generateBiography(userId)
    .then(() => logger.info({ userId }, 'LivingBiography: bootstrap generation complete'))
    .catch(err => logger.error({ err, userId }, 'LivingBiography: bootstrap generation failed'))
    .finally(() => refreshInFlight.delete(userId));
}

/**
 * Evidence-only card for accounts with live journal/character/timeline rows
 * but no biography snapshot yet. Nothing is synthesized: recent
 * developments are the user's own journal summaries/opening words and
 * timeline memory titles, key people are live characters, and there is no
 * invented chapter or theme.
 *
 * Why this reads three sources, each isolated: round 2 read only
 * journal_entries plus key-people-filtered characters, so a fresh account
 * whose facts landed as timeline memories (resolved/timeline events, not
 * journal rows — journal backfill only runs on the life-arc persist path)
 * and whose one character was casual-depth with low importance (filtered
 * by deriveKeyPeople's evidence floor) still rendered "Not enough lore
 * yet" despite visible memories and a person. A stitched-timeline throw
 * inside deriveCurrentFocus also rejected the whole Promise.all and
 * blanked the card. One fact from any source is enough to start a story.
 */
async function buildLiveEvidenceCard(userId: string): Promise<LivingBiographyCard> {
  const emptyEvidence = { journalEntries: 0, timelineMemories: 0, people: 0 };
  let sourceFailures = 0;

  const [journalResult, charsResult, peopleResult, stitchedResult] = await Promise.allSettled([
    supabaseAdmin
      .from('journal_entries')
      .select('id, content, summary, date, created_at', { count: 'exact' })
      .eq('user_id', userId)
      .order('date', { ascending: false })
      .limit(10),
    supabaseAdmin
      .from('characters')
      .select('id, name, archetype, role, status, metadata')
      .eq('user_id', userId),
    deriveLiveKeyPeople(userId, null),
    stitchedTimelineService.getStitchedTimeline(userId, { limit: 40 }),
  ]);

  const journalRes = journalResult.status === 'fulfilled' ? journalResult.value : null;
  if (!journalRes || journalRes.error) {
    sourceFailures += 1;
    logger.warn(
      { err: journalResult.status === 'rejected' ? journalResult.reason : journalRes?.error, userId },
      'LivingBiography: live-evidence journal read failed',
    );
  }
  const charsRes = charsResult.status === 'fulfilled' ? charsResult.value : null;
  if (!charsRes || charsRes.error) {
    sourceFailures += 1;
    logger.warn(
      { err: charsResult.status === 'rejected' ? charsResult.reason : charsRes?.error, userId },
      'LivingBiography: live-evidence character read failed',
    );
  }
  const derivedKeyPeople = peopleResult.status === 'fulfilled' ? peopleResult.value : [];
  if (peopleResult.status === 'rejected') sourceFailures += 1;
  const stitched = stitchedResult.status === 'fulfilled' ? stitchedResult.value : null;
  if (!stitched) {
    sourceFailures += 1;
    logger.warn(
      { err: stitchedResult.status === 'rejected' ? stitchedResult.reason : undefined, userId },
      'LivingBiography: live-evidence timeline read failed',
    );
  }

  // Current focus reuses the timeline read above instead of fetching it a
  // second time; its own failure degrades to no focus, never to no story.
  const currentFocus = await deriveCurrentFocus(userId, null, stitched).catch((err) => {
    logger.warn({ err, userId }, 'LivingBiography: live-evidence focus derivation failed');
    return [] as string[];
  });

  const journalRows = ((journalRes?.data ?? []) as LiveJournalRow[])
    .slice()
    .sort((a, b) =>
      new Date(b.date ?? b.created_at ?? 0).getTime() - new Date(a.date ?? a.created_at ?? 0).getTime());

  const normalizeLine = (line: string) =>
    line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = new Set<string>();
  const recentDevelopments: string[] = [];
  const pushDevelopment = (line: string | null) => {
    if (!line || recentDevelopments.length >= MAX_DEVELOPMENTS) return;
    const key = normalizeLine(line);
    if (!key) return;
    // Same memory can arrive as a journal row and a timeline title (one a
    // prefix of the other) — count and show it once.
    for (const existing of seen) {
      if (existing === key || existing.startsWith(key) || key.startsWith(existing)) return;
    }
    seen.add(key);
    recentDevelopments.push(line);
  };
  for (const row of journalRows) pushDevelopment(journalDevelopmentLine(row));

  const timelineItems = [...(stitched?.items ?? []), ...(stitched?.unresolved_items ?? [])];
  const timelineKeys = new Set<string>();
  for (const item of timelineItems) {
    const title = item.title?.trim();
    if (title) timelineKeys.add(normalizeLine(title));
    pushDevelopment(title ? journalDevelopmentLine({ summary: title }) : null);
  }

  // Live people for a fresh story: hard exclusions (ended/blocked/wrong
  // domain/place/public figure/self) still apply, but deriveKeyPeople's
  // casual-depth evidence floor — tuned so stale casual contacts do not
  // rank as "people who matter" on established accounts — must not erase
  // the only person a fresh account has mentioned.
  const characters = charsRes?.data ?? [];
  const livePeople: LivingBiographyPerson[] = characters
    .filter((c) => {
      if (isSelfCharacterMetadata((c.metadata ?? {}) as Record<string, unknown>, c.name)) return false;
      if (c.archetype === 'place' || c.archetype === 'public_figure') return false;
      if (evaluateWrongDomain(c.name).wrongDomain) return false;
      const charMeta = (c.metadata ?? {}) as Record<string, unknown>;
      const metaType = typeof charMeta.relationship_type === 'string' ? charMeta.relationship_type : null;
      return !isExcludedFromKeyPeople({
        name: c.name,
        relationship: metaType ?? c.role ?? c.archetype ?? 'mentioned in your story',
        status: c.status ?? 'active',
        archetype: c.archetype,
        characterStatus: c.status,
        metadata: charMeta,
        // relationshipDepth deliberately omitted: see casual-floor note above.
      }, Date.now());
    })
    .map((c) => {
      const charMeta = (c.metadata ?? {}) as Record<string, unknown>;
      const metaType = typeof charMeta.relationship_type === 'string' ? charMeta.relationship_type : null;
      return {
        name: c.name,
        relationship: metaType ?? c.role ?? c.archetype ?? 'mentioned in your story',
        status: c.status ?? 'active',
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const keyPeople = [...derivedKeyPeople];
  for (const person of livePeople) {
    if (keyPeople.length >= MAX_PEOPLE) break;
    if (!keyPeople.some((p) => p.name.trim().toLowerCase() === person.name.trim().toLowerCase())) {
      keyPeople.push(person);
    }
  }

  const evidence = {
    journalEntries: journalRes?.count ?? journalRows.length,
    timelineMemories: timelineKeys.size,
    people: livePeople.length,
  };

  if (recentDevelopments.length === 0 && keyPeople.length === 0 && currentFocus.length === 0) {
    return {
      name: null,
      currentChapter: null,
      topThemes: [],
      keyPeople: [],
      currentFocus: [],
      recentDevelopments: [],
      lastUpdated: null,
      hasEnoughData: false,
      sourceEntryCount: evidence.journalEntries,
      evidence: sourceFailures > 0 && evidence.journalEntries === 0
        && evidence.timelineMemories === 0 && evidence.people === 0
        ? emptyEvidence
        : evidence,
      evidenceUnavailable: sourceFailures > 0,
    };
  }

  const self = characters.find(c =>
    isSelfCharacterMetadata((c.metadata ?? {}) as Record<string, unknown>, c.name));

  maybeBootstrapInBackground(userId);

  const timelineUpdatedAt = timelineItems
    .map((item) => item.temporal?.recordedAt ?? item.sortTime ?? null)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null;

  return {
    name: self?.name ?? null,
    currentChapter: null,
    topThemes: [],
    keyPeople,
    currentFocus,
    recentDevelopments,
    lastUpdated: journalRows[0]?.date ?? journalRows[0]?.created_at ?? timelineUpdatedAt,
    hasEnoughData: true,
    sourceEntryCount: evidence.journalEntries,
    evidence,
  };
}

/**
 * Authoritative identity-recall projection shared by chat and the About Me UI.
 * It deliberately summarizes the Living Biography card instead of exposing the
 * stored snapshot, full chapter archive, or persistence lifecycle metadata.
 */
export async function getNarrativeIdentityRecall(userId: string): Promise<NarrativeIdentityRecall> {
  const bio = await biographyFoundationService.getBiography(userId);
  const card = await buildLivingBiographyCard(userId, bio);

  if (!card.hasEnoughData) {
    return {
      content: 'I do not have enough grounded biography evidence to summarize you yet.',
      card,
      provenance: {
        sourceEntryCount: 0,
        timelineEventCount: 0,
        relationshipCount: 0,
        generatedAt: null,
      },
    };
  }

  if (!bio) {
    // Live-evidence fallback card: summarize only what the card carries.
    return {
      content: formatLiveEvidenceRecall(card),
      card,
      provenance: {
        sourceEntryCount: card.evidence
          ? card.evidence.journalEntries + card.evidence.timelineMemories
          : card.sourceEntryCount ?? card.recentDevelopments.length,
        timelineEventCount: card.evidence?.timelineMemories ?? 0,
        relationshipCount: card.keyPeople.length,
        generatedAt: card.lastUpdated,
      },
    };
  }

  return {
    content: formatNarrativeIdentityRecall(card, bio),
    card,
    provenance: {
      sourceEntryCount: bio.facts.sourceEntryCount,
      timelineEventCount: bio.facts.keyEvents.length,
      relationshipCount: bio.facts.relationships.length,
      generatedAt: bio.generatedAt,
    },
  };
}

export function formatNarrativeIdentityRecall(
  card: LivingBiographyCard,
  bio: BiographyOutput,
): string {
  const sections: string[] = [];
  const identity = bio.facts.identity;
  const identityDetails = [
    identity.education,
    identity.employment,
    identity.location ? `based in ${identity.location}` : null,
  ].filter((value): value is string => Boolean(value?.trim()));

  if (card.name || identityDetails.length > 0) {
    const lead = card.name
      ? identityDetails.length > 0
        ? `${card.name} — ${joinNaturally(identityDetails)}.`
        : `${card.name}.`
      : `${joinNaturally(identityDetails)}.`;
    sections.push(`## Core identity\n${lead}`);
  }

  if (card.currentChapter) {
    const focusSentence = card.currentFocus.length > 0
      ? `Right now, your attention is on ${joinNaturally(card.currentFocus)}.`
      : '';
    sections.push(
      `## Current chapter\n${card.currentChapter.label}.${focusSentence ? ` ${focusSentence}` : ''}`,
    );
  }

  const peopleByCategory = groupPeopleForRecall(card.keyPeople);
  if (peopleByCategory.length > 0) {
    sections.push(
      `## Important relationships\n${peopleByCategory
        .map(([category, names]) => `${category}: ${joinNaturally(names)}.`)
        .join(' ')}`,
    );
  }

  if (card.recentDevelopments.length > 0) {
    sections.push(`## Recent changes\n${card.recentDevelopments.slice(0, 3).map(item => `- ${item}`).join('\n')}`);
  }

  if (card.topThemes.length > 0) {
    sections.push(`## Long-term themes\n${joinNaturally(card.topThemes)}.`);
  }

  return sections.join('\n\n');
}

/** Card-only recall for the no-snapshot fallback — same sections, no invented identity detail. */
export function formatLiveEvidenceRecall(card: LivingBiographyCard): string {
  const sections: string[] = [];
  if (card.name) sections.push(`## Core identity\n${card.name}.`);
  if (card.currentFocus.length > 0) {
    sections.push(`## Current focus\nRight now, your attention is on ${joinNaturally(card.currentFocus)}.`);
  }
  const peopleByCategory = groupPeopleForRecall(card.keyPeople);
  if (peopleByCategory.length > 0) {
    sections.push(
      `## Important relationships\n${peopleByCategory
        .map(([category, names]) => `${category}: ${joinNaturally(names)}.`)
        .join(' ')}`,
    );
  }
  if (card.recentDevelopments.length > 0) {
    sections.push(`## Recent changes\n${card.recentDevelopments.slice(0, 3).map(item => `- ${item}`).join('\n')}`);
  }
  return sections.join('\n\n') || 'I do not have enough grounded biography evidence to summarize you yet.';
}

function joinNaturally(values: string[]): string {
  if (values.length <= 1) return values[0] ?? '';
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(', ')}, and ${values[values.length - 1]}`;
}

function relationshipCategory(type: string): string {
  const normalized = type.toLowerCase();
  if (/family|parent|sibling|cousin|aunt|uncle|grand/.test(normalized)) return 'Family';
  if (/partner|romantic|dating|spouse|crush|love/.test(normalized)) return 'Romantic';
  if (/friend|close|confidant/.test(normalized)) return 'Friends';
  if (/coworker|colleague|manager|mentor|professional|work/.test(normalized)) return 'Professional';
  if (/community|group|organization|member/.test(normalized)) return 'Community';
  if (/creator|public|inspiration|influencer/.test(normalized)) return 'Public figures';
  return 'Other people';
}

function groupPeopleForRecall(people: LivingBiographyPerson[]): Array<[string, string[]]> {
  const grouped = new Map<string, string[]>();
  for (const person of people) {
    const category = relationshipCategory(person.relationship);
    const names = grouped.get(category) ?? [];
    if (!names.includes(person.name)) names.push(person.name);
    grouped.set(category, names);
  }
  return [...grouped.entries()];
}

/**
 * Key people derive from LIVE characters/relationships on every read —
 * current canon (status, sentiment, archetype, recency) wins over the
 * stored biography snapshot, whose relationship rows can be months stale
 * (blocked or one-night contacts kept surfacing as "people who matter"
 * purely on old evidence volume). The snapshot is only a filtered
 * fallback when live rows are unavailable. See keyPeopleDerivation.ts
 * for the generic exclusion/ranking rules.
 */
async function deriveLiveKeyPeople(
  userId: string,
  bio: BiographyOutput | null,
): Promise<LivingBiographyPerson[]> {
  try {
    const [{ data: chars }, { data: rels }] = await Promise.all([
      supabaseAdmin
        .from('characters')
        .select('id, name, archetype, role, status, metadata, relationship_depth, proximity_level, last_perception_at, updated_at, importance_score')
        .eq('user_id', userId),
      supabaseAdmin
        .from('character_relationships')
        .select('id, source_character_id, target_character_id, relationship_type, status, sentiment, closeness_score, strength, metadata, updated_at')
        .eq('user_id', userId),
    ]);

    const characters = chars ?? [];
    const self = characters.find(c =>
      isSelfCharacterMetadata((c.metadata ?? {}) as Record<string, unknown>, c.name));
    if (self && (rels ?? []).length > 0) {
      const byId = new Map(characters.map(c => [c.id, c]));
      const candidates: KeyPersonCandidate[] = [];
      for (const rel of rels ?? []) {
        const otherId = rel.source_character_id === self.id
          ? rel.target_character_id
          : rel.target_character_id === self.id
            ? rel.source_character_id
            : null;
        if (!otherId || otherId === self.id) continue;
        const other = byId.get(otherId);
        if (!other || evaluateWrongDomain(other.name).wrongDomain) continue;
        const relMeta = (rel.metadata ?? {}) as Record<string, unknown>;
        const charMeta = (other.metadata ?? {}) as Record<string, unknown>;
        candidates.push({
          name: other.name,
          relationship: rel.relationship_type,
          status: rel.status ?? 'active',
          archetype: other.archetype,
          sentiment: rel.sentiment,
          closenessScore: rel.closeness_score,
          strength: rel.strength,
          evidenceCount: Array.isArray(relMeta.source_memory_ids)
            ? relMeta.source_memory_ids.length
            : Math.max(0, Math.round((other.importance_score ?? 0) / 10)),
          lastInteractionAt: other.last_perception_at ?? rel.updated_at ?? other.updated_at,
          relationshipDepth: other.relationship_depth,
          proximityLevel: other.proximity_level,
          characterStatus: other.status,
          metadata: { ...charMeta, ...relMeta },
        });
      }
      if (candidates.length > 0) return deriveKeyPeople(candidates, { limit: MAX_PEOPLE });
    }

    // No self-anchored relationship rows yet (fresh account): live
    // non-self characters are still real evidence of who is in the story.
    const characterCandidates: KeyPersonCandidate[] = characters
      .filter(c =>
        !isSelfCharacterMetadata((c.metadata ?? {}) as Record<string, unknown>, c.name)
        && c.archetype !== 'place'
        && c.archetype !== 'public_figure'
        && !evaluateWrongDomain(c.name).wrongDomain)
      .map(c => {
        const charMeta = (c.metadata ?? {}) as Record<string, unknown>;
        const metaType = typeof charMeta.relationship_type === 'string' ? charMeta.relationship_type : null;
        return {
          name: c.name,
          relationship: metaType ?? c.role ?? c.archetype ?? 'mentioned in your story',
          status: c.status ?? 'active',
          archetype: c.archetype,
          evidenceCount: Math.max(1, Math.round((c.importance_score ?? 0) / 10)),
          lastInteractionAt: c.last_perception_at ?? c.updated_at,
          relationshipDepth: c.relationship_depth,
          proximityLevel: c.proximity_level,
          characterStatus: c.status,
          metadata: charMeta,
        };
      });
    if (characterCandidates.length > 0) {
      return deriveKeyPeople(characterCandidates, { limit: MAX_PEOPLE });
    }
  } catch (err) {
    logger.warn({ err, userId }, 'LivingBiography: live key-people derivation failed, using filtered snapshot');
  }

  if (!bio) return [];
  return deriveKeyPeople(
    bio.facts.relationships
      .filter(r => !evaluateWrongDomain(r.name).wrongDomain)
      .map(r => ({
        name: r.name,
        relationship: r.type,
        status: r.status,
        isSelf: Boolean(bio.facts.identity.name)
          && r.name.trim().toLowerCase() === bio.facts.identity.name!.trim().toLowerCase(),
        evidenceCount: r.sourceMemoryIds.length,
      })),
    { limit: MAX_PEOPLE },
  );
}

/**
 * Current focus prefers live structured sources so the home card updates as
 * soon as quests / future timeline events change — without waiting for a
 * biography snapshot regenerate.
 */
export async function deriveCurrentFocus(
  userId: string,
  bio: BiographyOutput | null,
  // Prefetched timeline (live-evidence card already read it); null means the
  // caller's read failed and focus should degrade to projects/quests only.
  prefetchedStitched?: { items: StitchedTimelineItem[] } | null,
): Promise<string[]> {
  const focus: string[] = [];
  const seen = new Set<string>();

  const push = (label: string | null | undefined) => {
    const trimmed = label?.trim();
    if (!trimmed || STALE_FOCUS_RE.test(trimmed)) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    focus.push(trimmed);
  };

  const [{ data: focusedProjects }, { data: quests }, stitched] = await Promise.all([
    supabaseAdmin
      .from('projects')
      .select('name, status, metadata')
      .eq('user_id', userId)
      .contains('metadata', { current_focus: true })
      .order('importance_score', { ascending: false })
      .limit(MAX_FOCUS),
    supabaseAdmin
      .from('quests')
      .select('title')
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(MAX_FOCUS),
    prefetchedStitched !== undefined
      ? Promise.resolve(prefetchedStitched ?? { items: [] as StitchedTimelineItem[] })
      : stitchedTimelineService.getStitchedTimeline(userId, { limit: 40 }),
  ]);

  for (const project of focusedProjects ?? []) {
    if (!['dormant', 'paused', 'completed', 'abandoned'].includes(String(project.status ?? '').toLowerCase())) {
      push(project.name);
    }
  }
  for (const quest of quests ?? []) push(quest.title);
  for (const item of stitched.items ?? []) {
    const occurred = stitchedOccurredStart(item);
    if (!occurred) continue;
    if (Date.parse(occurred) <= Date.now()) continue;
    push(item.title);
  }

  // Snapshot upcoming events only when live sources produced nothing —
  // never pad live focus with potentially stale snapshot strings.
  if (focus.length === 0 && bio) {
    for (const event of bio.facts.upcomingEvents) {
      push(event);
      if (focus.length >= MAX_FOCUS) break;
    }
  }

  return focus.slice(0, MAX_FOCUS);
}

/**
 * Recent developments = the most recent timeline-derived key events,
 * newest first. These are things that already happened — distinct from
 * "current focus" (forward-looking, from live quests / upcoming events).
 *
 * `date` on each key event is occurrence date when resolved, and falls back
 * to recording (capture) time when the temporal resolver couldn't anchor a
 * real occurrence date (`dateIsOccurrence: false` — see biographyFoundation-
 * Service's key-event assembly). Sorting on `date` as-is is intentional:
 * without this fallback, undated events would vanish from this list
 * entirely rather than surface as honestly-uncertain-but-recent.
 */
function deriveRecentDevelopments(bio: BiographyOutput): string[] {
  return [...bio.facts.keyEvents]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, MAX_DEVELOPMENTS)
    .map(e => e.connection ? `${e.title} (with ${e.connection})` : e.title);
}

// ── Life chapter detection ────────────────────────────────────────────────────

/**
 * Derive a readable "current chapter" label — evidence-backed, never invented.
 * Built strictly from data the foundation pipeline already produced:
 *   1. The most recent life period's dominant theme (date-anchored, strongest signal)
 *   2. Falls back to the strongest recurring theme across the whole record
 * Every label is a direct transformation of an existing string; nothing is composed
 * from guesses about the user's life.
 */
export function deriveCurrentChapter(
  bio: BiographyOutput,
  currentFocus: string[] = [],
): CurrentChapter | null {
  const focusChapter = deriveChapterFromCurrentFocus(currentFocus);
  if (focusChapter) return focusChapter;

  const latestPeriod = mostRecentPeriod(bio.periods);
  if (latestPeriod?.dominantTheme) {
    return {
      label: toChapterLabel(latestPeriod.dominantTheme),
      evidence: [`${latestPeriod.eventCount} timeline event${latestPeriod.eventCount === 1 ? '' : 's'} in ${latestPeriod.label}`],
    };
  }

  const topTheme = bio.themes[0];
  if (topTheme) {
    return {
      label: toChapterLabel(topTheme.theme),
      evidence: topTheme.evidence.slice(0, 2),
    };
  }

  return null;
}

const FOCUS_CHAPTER_SIGNALS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Career Rebuilding', pattern: /\b(job|career|interview|employment|resume|robotic|engineering|technical prep)\b/i },
  { label: 'Building', pattern: /\b(build|building|ship|develop|coding|code|app|product|project|software|launch|beta)\b/i },
  { label: 'Creative Work', pattern: /\b(music|song|album|record|recording|art|creative|writing|release)\b/i },
  { label: 'Health', pattern: /\b(health|fitness|therapy|recovery|training|sleep|wellness)\b/i },
  { label: 'Relationships', pattern: /\b(relationship|dating|romance|partner|friendship|reconnect)\b/i },
  { label: 'Family', pattern: /\b(family|parent|sibling|grandparent|cousin|home)\b/i },
  { label: 'Learning', pattern: /\b(school|class|course|degree|study|learning|certification)\b/i },
];

function deriveChapterFromCurrentFocus(currentFocus: string[]): CurrentChapter | null {
  // One task is too weak to redefine a life chapter. Two or more live focus
  // signals can safely outrank a stale historical period.
  if (currentFocus.length < 2) return null;

  const labels: string[] = [];
  for (const signal of FOCUS_CHAPTER_SIGNALS) {
    if (currentFocus.some(item => signal.pattern.test(item))) labels.push(signal.label);
    if (labels.length >= 3) break;
  }
  if (labels.length === 0) return null;

  return {
    label: `${joinNaturally(labels)} Chapter`,
    evidence: currentFocus.slice(0, 3),
  };
}

function mostRecentPeriod(periods: LifePeriod[]): LifePeriod | null {
  if (!periods.length) return null;
  return [...periods].sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime())[0];
}

const CHAPTER_SUFFIX_RE = /\b(era|period|chapter|phase)\b/i;

/** "career rebuilding" → "Career Rebuilding Era"; "Active family period" → "Active Family Period" (no double suffix). */
function toChapterLabel(base: string): string {
  const trimmed = base.trim();
  const titled = trimmed
    .split(/\s+/)
    .map(w => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
  return CHAPTER_SUFFIX_RE.test(trimmed) ? titled : `${titled} Era`;
}

// ── Auto-refresh ──────────────────────────────────────────────────────────────
//
// Recommended approach (see Sprint I audit): threshold-triggered, lazy refresh
// on read — not a scheduled cron. Biography should update when there's enough
// new evidence to justify it, not on a clock that burns LLM calls on inactive
// users. A minimum cooldown prevents thrashing on bursty days.

const REFRESH_MIN_HOURS_BETWEEN = 6;
const REFRESH_MIN_NEW_ENTRIES   = 2;
const REFRESH_MIN_NEW_EVENTS    = 1;

const refreshInFlight = new Set<string>();

/**
 * Fire-and-forget: regenerate the snapshot in the background if enough new
 * evidence has accumulated since it was last generated, or if the stored
 * snapshot still contains known-stale focus copy. Never blocks the card
 * response — the user always sees the current projection immediately.
 */
function maybeRefreshInBackground(userId: string, bio: BiographyOutput): void {
  if (refreshInFlight.has(userId)) return;

  const hasStaleFocus = bio.facts.upcomingEvents.some(e => STALE_FOCUS_RE.test(e));

  const decide = hasStaleFocus
    ? Promise.resolve(true)
    : shouldRefreshBiography(userId, bio.generatedAt);

  decide
    .then(should => {
      if (!should) return;
      refreshInFlight.add(userId);
      return biographyFoundationService.generateBiography(userId)
        .then(() => logger.info({ userId, hasStaleFocus }, 'LivingBiography: background refresh complete'))
        .catch(err => logger.error({ err, userId }, 'LivingBiography: background refresh failed'))
        .finally(() => refreshInFlight.delete(userId));
    })
    .catch(() => {});
}

/**
 * Threshold check: enough new memories OR new timeline events since the
 * snapshot was generated, and at least REFRESH_MIN_HOURS_BETWEEN has passed.
 */
export async function shouldRefreshBiography(userId: string, generatedAtIso: string): Promise<boolean> {
  const hoursSince = (Date.now() - new Date(generatedAtIso).getTime()) / 3_600_000;
  if (hoursSince < REFRESH_MIN_HOURS_BETWEEN) return false;

  const [entriesRes, eventsRes] = await Promise.all([
    supabaseAdmin
      .from('journal_entries')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gt('date', generatedAtIso),
    supabaseAdmin
      .from('resolved_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gt('created_at', generatedAtIso),
  ]);

  return (entriesRes.count ?? 0) >= REFRESH_MIN_NEW_ENTRIES
      || (eventsRes.count ?? 0) >= REFRESH_MIN_NEW_EVENTS;
}

// ── Biography change tracking ─────────────────────────────────────────────────
//
// "What's changed in your biography recently?" — derived entirely from
// existing rows' timestamps. No new storage: a person/period/event is "new"
// if it was created/dated after `sinceIso`; a theme is "emerging" if every
// piece of its evidence is newer than `sinceIso`.

const MAX_CHANGES = 6;

export async function getBiographyChanges(userId: string, sinceIso: string): Promise<BiographyChange[]> {
  const bio = await biographyFoundationService.getBiography(userId);
  if (!bio) return [];

  const since = new Date(sinceIso);
  const changes: BiographyChange[] = [];

  // New life chapter — most recent period started after `since`
  const latestPeriod = mostRecentPeriod(bio.periods);
  if (latestPeriod && new Date(latestPeriod.startDate) > since) {
    changes.push({ kind: 'new_chapter', label: `New life chapter: ${toChapterLabel(latestPeriod.dominantTheme ?? latestPeriod.label)}` });
  }

  // New milestones — key events dated after `since`
  for (const event of bio.facts.keyEvents) {
    if (new Date(event.date) > since) {
      changes.push({ kind: 'new_milestone', label: `New milestone: ${event.title}` });
    }
  }

  // New important people — characters that entered the story after `since`
  const { data: chars } = await supabaseAdmin
    .from('characters')
    .select('name, created_at')
    .eq('user_id', userId)
    .gt('created_at', sinceIso);

  for (const char of chars ?? []) {
    changes.push({ kind: 'new_person', label: `New important person: ${char.name}` });
  }

  // Emerging themes — every piece of evidence for the theme postdates `since`
  for (const theme of bio.themes) {
    if (theme.evidence.length > 0 && (await isThemeEmerging(theme, sinceIso))) {
      changes.push({ kind: 'emerging_theme', label: `New theme detected: ${theme.theme}` });
    }
  }

  return changes.slice(0, MAX_CHANGES);
}

/**
 * A theme is "emerging" if all of its evidencing journal entries were
 * recorded after `sinceIso` — i.e. it has no history before the cutoff.
 */
async function isThemeEmerging(theme: BiographyTheme, sinceIso: string): Promise<boolean> {
  const { data: entries } = await supabaseAdmin
    .from('journal_entries')
    .select('id, date')
    .in('id', theme.evidence.slice(0, 20));

  if (!entries?.length) return false;
  const since = new Date(sinceIso);
  return entries.every(e => e.date && new Date(e.date) > since);
}
