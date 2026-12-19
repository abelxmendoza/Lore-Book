import { getEngineResults } from '../../engineRuntime/storage';
import { logger } from '../../logger';
import type { MemoryEntry } from '../../types';
import { embeddingService } from '../embeddingService';
import { entityConfidenceService } from '../entityConfidenceService';
import { supabaseAdmin } from '../supabaseClient';
import { bm25Search } from '../rag/bm25Search';
import { contextCompressor } from '../rag/contextCompressor';
import { entityRelationshipBoosting } from '../rag/entityRelationshipBoosting';
import { intentRouter } from '../rag/intentRouter';
import { multiVectorRetrieval } from '../rag/multiVectorRetrieval';
import { queryRewriter } from '../rag/queryRewriter';
import { reranker } from '../rag/reranker';
import { temporalWeighting } from '../rag/temporalWeighting';
import { applyEpistemicWeights } from '../rag/epistemicWeighting';
import { computeIdentityWeight } from './identityWeighting';
import { resolveAllTemporalAnchorsInTimezone } from '../../utils/temporalAnchorResolver';
import { getUserTimezone } from '../temporal/userTimezoneService';
import { isOnsetQuery, scoreEntryForTopic, resolveOnset } from '../../utils/onsetDetector';
import { computePPR, buildMentionGraph, topEntryIds } from '../graph/personalizedPageRank';
import { trainingSignalLogger } from '../neural/trainingSignalLogger';

import type { IdentityCoreProfile } from '../identityCore/identityTypes';
import type { MemoryContext } from './chatTypes';
import { JOURNAL_COLS } from '../../db/journalEntryColumns';
import { BIOGRAPHY_RE } from './recallIntentPatterns';

/**
 * Memory Retriever
 * Fetches relevant entries + engine outputs
 */
export class MemoryRetriever {
  /**
   * Retrieve memory context for a user (ENHANCED with RAG optimizations)
   * @param userId - User ID
   * @param max - Maximum number of entries to retrieve
   * @param query - Optional query for semantic search
   * @param conversationHistory - Optional conversation history for context
   */
  async retrieve(
    userId: string,
    max = 20,
    query?: string,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [],
    identityProfile?: IdentityCoreProfile | null
  ): Promise<MemoryContext> {
    try {
      logger.debug({ userId, max, hasQuery: !!query }, 'Retrieving memory context (enhanced RAG)');

      let entries: MemoryEntry[] = [];

      // STEP 1: Enhanced retrieval with RAG optimizations
      if (query && query.trim().length > 0) {
        entries = await this.enhancedRetrieve(userId, query, max, conversationHistory, identityProfile);
      } else {
        // Fallback to recent entries
        const { data: entriesData, error: entriesError } = await supabaseAdmin
          .from('journal_entries')
          .select(JOURNAL_COLS)
          .eq('user_id', userId)
          .order('date', { ascending: false })
          .limit(max);

        if (entriesError) {
          logger.error({ error: entriesError }, 'Error fetching journal entries');
        }

        entries = (entriesData || []) as MemoryEntry[];
      }

      // STEP 2: Get engine results from engine runtime
      const engineResults = await getEngineResults(userId);

      // STEP 3: Extract specific engine outputs
      let identity = engineResults?.identityCore?.data || null;
      if (query && BIOGRAPHY_RE.test(query)) {
        try {
          const { getIdentitySnapshot } = await import('../identitySnapshot');
          const snapshot = await getIdentitySnapshot(userId);
          identity = {
            snapshotId: snapshot.id,
            algorithmVersion: snapshot.algorithmVersion,
            currentChapter: snapshot.currentChapter,
            threads: snapshot.threads.slice(0, 6).map((thread) => ({
              name: thread.name,
              summary: thread.summary,
              salience: thread.salience,
              momentum: thread.momentum,
              confidence: thread.confidence,
            })),
            coverage: snapshot.coverage,
          };
        } catch (error) {
          logger.debug({ error, userId }, 'Identity snapshot unavailable to legacy memory context');
        }
      }
      const archetypes = engineResults?.archetype?.data || null;
      const paracosm = engineResults?.paracosm?.data || null;
      const values = engineResults?.values?.data || null;
      const chronology = engineResults?.chronology?.data || null;
      const relationships = engineResults?.social?.data || null;
      const habits = engineResults?.habits?.data || null;
      const goals = engineResults?.goals?.data || null;
      const emotionalArcs = engineResults?.eq?.data || null;
      const vibes = engineResults?.identityCore?.data || null; // Use identity core for vibes
      const insights = engineResults || {}; // All engine results as insights

      // STEP 4: Get additional summaries if available
      let relationshipDynamics = null;
      try {
        const { data: relData } = await supabaseAdmin
          .from('social_insights')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .single();
        relationshipDynamics = relData;
      } catch (err) {
        logger.debug({ error: err }, 'Relationship dynamics not available');
      }

      let habitSummary = null;
      try {
        const { data: habitData } = await supabaseAdmin
          .from('habits')
          .select('*')
          .eq('user_id', userId);
        habitSummary = habitData;
      } catch (err) {
        logger.debug({ error: err }, 'Habit summary not available');
      }

      let goalsSummary = null;
      try {
        const { data: goalsData } = await supabaseAdmin
          .from('goals')
          .select('*')
          .eq('user_id', userId);
        goalsSummary = goalsData;
      } catch (err) {
        logger.debug({ error: err }, 'Goals summary not available');
      }

      const context: MemoryContext = {
        entries: (entries || []) as MemoryEntry[],
        insights,
        identity: identity || {},
        chronology: chronology || {},
        relationships: relationships || relationshipDynamics || {},
        habits: habits || habitSummary || [],
        goals: goals || goalsSummary || [],
        emotionalArcs: emotionalArcs || {},
        archetypes: archetypes || {},
        paracosm: paracosm || {},
        values: values || {},
        vibes: vibes || {},
      };

      logger.debug(
        {
          userId,
          entries: context.entries.length,
          hasIdentity: !!context.identity,
          hasArchetypes: !!context.archetypes,
        },
        'Memory context retrieved'
      );

      return context;
    } catch (error) {
      logger.error({ error, userId }, 'Error retrieving memory context');
      // Return minimal context on error
      return {
        entries: [],
        insights: {},
        identity: {},
        chronology: {},
        relationships: {},
        habits: [],
        goals: [],
        emotionalArcs: {},
        archetypes: {},
        paracosm: {},
        values: {},
        vibes: {},
      };
    }
  }

  /**
   * Enhanced retrieval with all RAG optimizations
   * Tier 1 (keyword-first): when keyword/temporal dominant, skip embedding + vector search if sufficient.
   * MMR: Maximal Marginal Relevance for diverse final set (hybrid path only).
   */
  private async enhancedRetrieve(
    userId: string,
    query: string,
    limit: number,
    conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>,
    identityProfile?: IdentityCoreProfile | null
  ): Promise<MemoryEntry[]> {
    try {
      // Step 1: Rewrite and expand query
      const rewritten = await queryRewriter.rewriteQuery(query, conversationHistory);

      // Spreading activation: 2-hop entity association via structured entity_mentions graph.
      // Hop-1 (+0.15): entries directly mentioning any query entity
      // Hop-2 (+0.07): entries that share entities with hop-1 entries (second-order association)
      // Example: "Abuela" → hop-1 finds all Abuela scenes → hop-2 finds scenes sharing
      //          entities (family members, locations) with those Abuela scenes.
      const entityAssociatedIds = new Set<string>();   // hop-1
      const hop2AssociatedIds = new Set<string>();     // hop-2 (attenuated)
      if (rewritten.entities.length > 0) {
        try {
          const nameFilters = rewritten.entities.map(n => `primary_name.ilike.${n}`).join(',');
          const { data: matchedEntities } = await supabaseAdmin
            .from('omega_entities')
            .select('id')
            .eq('user_id', userId)
            .neq('mention_status', 'mentioned_only')
            .or(nameFilters);
          if (matchedEntities?.length) {
            const entityIds = matchedEntities.map((e: { id: string }) => e.id);
            // Hop-1
            const { data: mentions } = await supabaseAdmin
              .from('entity_mentions')
              .select('memory_id')
              .in('entity_id', entityIds);
            (mentions ?? []).forEach((m: { memory_id: string }) => entityAssociatedIds.add(m.memory_id));

            // Hop-2: from hop-1 entries, find co-occurring entities, then their entries
            const hop1Ids = [...entityAssociatedIds].slice(0, 25);
            if (hop1Ids.length > 0) {
              const { data: hop2Ents } = await supabaseAdmin
                .from('entity_mentions')
                .select('entity_id')
                .in('memory_id', hop1Ids);
              if (hop2Ents?.length) {
                const hop2EntityIds = [...new Set(hop2Ents.map((m: { entity_id: string }) => m.entity_id))].slice(0, 40);
                const { data: hop2Mentions } = await supabaseAdmin
                  .from('entity_mentions')
                  .select('memory_id')
                  .in('entity_id', hop2EntityIds);
                (hop2Mentions ?? []).forEach((m: { memory_id: string }) => {
                  if (!entityAssociatedIds.has(m.memory_id)) hop2AssociatedIds.add(m.memory_id);
                });
              }
            }
          }
        } catch (err) {
          logger.debug({ err }, 'entity association spreading failed (non-fatal)');
        }
      }

      // Personalized PageRank: query-conditioned importance over the entity-mention bipartite graph.
      // Seeds the random walk on matched omega entity IDs so we get structurally proximate entries,
      // not just direct co-mentions. PPR top-k entries receive an additional +0.10 scoring boost.
      const pprBoostedIds = new Set<string>();
      let pprEntityIds = new Set<string>();
      if (rewritten.entities.length > 0) {
        try {
          const nameFilters = rewritten.entities.map((n: string) => `primary_name.ilike.${n}`).join(',');
          const { data: seedEntities } = await supabaseAdmin
            .from('omega_entities')
            .select('id')
            .eq('user_id', userId)
            .or(nameFilters);
          if (seedEntities?.length) {
            const seedIds = seedEntities.map((e: { id: string }) => e.id);
            pprEntityIds = new Set(seedIds);
            // Fetch entity_mentions for the graph (bounded to avoid unbounded queries)
            const { data: allMentions } = await supabaseAdmin
              .from('entity_mentions')
              .select('memory_id, entity_id, canonical_entity_id')
              .eq('user_id', userId)
              .limit(2000);
            if (allMentions?.length) {
              const graph = buildMentionGraph(allMentions as Array<{ memory_id: string; entity_id: string; canonical_entity_id?: string | null }>);
              const pprResult = computePPR(graph, seedIds, 0.85, 30);
              const topIds = topEntryIds(pprResult, pprEntityIds, 20);
              topIds.forEach(id => pprBoostedIds.add(id));
            }
          }
        } catch (err) {
          logger.debug({ err }, 'PPR boosting failed (non-fatal)');
        }
      }

      // Identity self-load: when no profile is injected by the caller, load from engine results.
      // getEngineResults is cached — if ragBuilderService already called it this turn, this is free.
      let resolvedIdentityProfile = identityProfile;
      if (!resolvedIdentityProfile) {
        try {
          const eng = await getEngineResults(userId);
          resolvedIdentityProfile = (eng?.identityCore?.data as IdentityCoreProfile | null) ?? null;
        } catch {
          // non-fatal — identity weighting simply won't apply
        }
      }

      // Temporal anchor resolution: detect natural-language time expressions and resolve
      // to a concrete calendar window. Entries within the window get a scoring boost.
      const userTimezone = await getUserTimezone(userId);
      const temporalWindow = resolveAllTemporalAnchorsInTimezone(query, new Date(), userTimezone);
      const onsetQuery = isOnsetQuery(query);

      // Step 2: Route to optimal strategy
      const strategy = await intentRouter.routeQuery(query, conversationHistory);
      const temporalType = temporalWeighting.detectTemporalType(query);
      const yearShardMin = temporalType === 'recent' ? new Date().getFullYear() - 1 : undefined;
      const skipSemantic = (strategy.weights!.keyword >= 0.35) || (strategy.method === 'temporal');

      // Tier 1 (keyword-first): try BM25 + temporal; if sufficient, skip semantic/embedding
      if (skipSemantic) {
        const bm25Results = await bm25Search.search(
          userId,
          rewritten.original,
          limit * 2,
          yearShardMin
        );
        const topIds = bm25Results.slice(0, limit * 2).map(r => r.id);
        if (topIds.length > 0) {
          const { data: topEntries } = await supabaseAdmin
            .from('journal_entries')
            .select(JOURNAL_COLS)
            .eq('user_id', userId)
            .in('id', topIds);
          const bm25ScoreMap = new Map(bm25Results.map(r => [r.id, r.score]));
          const orderMap = new Map(topIds.map((id, i) => [id, i]));
          let tier1Entries = ((topEntries || []) as MemoryEntry[])
            .sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999))
            .map(entry => {
              const tw = temporalWeighting.calculateWeight(entry, {
                queryType: temporalType,
                decayFunction: 'exponential',
                halfLife: temporalType === 'recent' ? 30 : 90,
              });
              const sc = bm25ScoreMap.get(entry.id) ?? 0;
              return { ...entry, _temporalWeight: tw, _finalScore: sc * tw };
            })
            .sort((a, b) => (b as any)._finalScore - (a as any)._finalScore)
            .slice(0, limit);
          const maxScore = tier1Entries.length > 0 ? Math.max(...tier1Entries.map(e => (e as any)._finalScore ?? 0)) : 0;
          if (tier1Entries.length >= limit && maxScore > 0.5) {
            logger.debug({ userId, query, count: tier1Entries.length }, 'Tier 1 (keyword-first) sufficient');
            return tier1Entries;
          }
        }
      }

      // Step 3: Perform hybrid search
      const [semanticResults, keywordResults, entityResults] = await Promise.all([
        this.searchRelevantEntries(
          userId,
          rewritten.original,
          Math.floor(limit * strategy.weights!.semantic * 2),
          yearShardMin
        ),
        bm25Search.search(
          userId,
          rewritten.original,
          Math.floor(limit * strategy.weights!.keyword * 2),
          yearShardMin
        ),
        rewritten.entities.length > 0
          ? entityRelationshipBoosting.boostByEntities(
              await this.searchRelevantEntries(userId, rewritten.entities.join(' '), limit, yearShardMin),
              rewritten.entities,
              userId
            )
          : Promise.resolve([])
      ]);

      // Step 4: Combine results using Reciprocal Rank Fusion
      const combined = reranker.reciprocalRankFusion([
        semanticResults.map((e, i) => ({ id: e.id || '', score: 1 - (i / semanticResults.length) })),
        keywordResults.map((e, i) => ({ id: e.id, score: 1 - (i / keywordResults.length) })),
        entityResults.map((e, i) => ({ id: e.id || '', score: (e as any).entityBoost || 1 - (i / entityResults.length) }))
      ]);

      // Step 5: Get full entries for top results
      const topIds = combined.slice(0, limit * 2).map(r => r.id);
      const { data: topEntries } = await supabaseAdmin
        .from('journal_entries')
        .select(JOURNAL_COLS)
        .eq('user_id', userId)
        .in('id', topIds);

      let entries = (topEntries || []) as MemoryEntry[];

      // Step 6: Apply temporal weighting
      entries = entries.map(entry => {
        const weight = temporalWeighting.calculateWeight(entry, {
          queryType: temporalType,
          decayFunction: 'exponential',
          halfLife: temporalType === 'recent' ? 30 : 90
        });
        return { ...entry, _temporalWeight: weight };
      });

      // Step 7: Apply entity boosting
      const entityBoosted = await entityRelationshipBoosting.boostByEntities(
        entries,
        rewritten.entities,
        userId
      );

      // Step 8: Rerank if enabled
      let finalEntries = entityBoosted;
      if (strategy.useReranking) {
        const reranked = await reranker.rerank(query, entityBoosted, limit);
        finalEntries = reranked;
      }

      // Step 9: Apply epistemic weighting then final scoring and sort
      const epistemicEntries = applyEpistemicWeights(finalEntries as any[]);
      const sorted = epistemicEntries
        .map(entry => {
          const semanticScore = (entry as any).similarity || 0.5;
          const temporalWeight = (entry as any)._temporalWeight || 1.0;
          const entityBoost = (entry as any).entityBoost || 1.0;
          const rerankScore = (entry as any).rerankScore || 0.5;
          // Epistemic multiplier: governed truth-state and knowledge-type quality gate.
          // Disputed/revised entries are scored lower; canonical/fact entries rank higher.
          const epistemicWeight = (entry as any)._epistemicWeight ?? 0.85;
          // Accessibility multiplier: memories retrieved more often stay accessible;
          // entries that haven't been surfaced in a while decay toward 0.1 floor.
          const accessibilityScore = (entry as any).accessibility_score ?? 1.0;
          // Identity-congruence weight: entries matching stable identity dimensions score higher.
          const identityWeight = computeIdentityWeight(entry as MemoryEntry, resolvedIdentityProfile);
          // Spreading activation: hop-1 = direct entity co-mention (+0.15), hop-2 = second-order (+0.07)
          const entryId = (entry as any).id as string;
          const entityAssociation = entityAssociatedIds.has(entryId)
            ? 0.15
            : hop2AssociatedIds.has(entryId)
              ? 0.07
              : 0;
          // Temporal anchor boost: entries within the resolved calendar window score higher.
          // Confidence-scaled so a fuzzy "the other day" (0.75) adds less than "yesterday" (1.0).
          const entryDate = (entry as any).date ? new Date((entry as any).date) : null;
          const temporalWindowBoost = (temporalWindow && entryDate &&
            entryDate >= temporalWindow.start && entryDate <= temporalWindow.end)
            ? 0.15 * temporalWindow.confidence
            : 0;
          // PPR boost: entries in the top-k of query-seeded Personalized PageRank (+0.10)
          const pprBoost = pprBoostedIds.has(entryId) ? 0.10 : 0;
          const finalScore =
            (semanticScore * strategy.weights!.semantic +
             temporalWeight * strategy.weights!.temporal +
             entityBoost * strategy.weights!.entity +
             rerankScore * 0.3 +
             entityAssociation +
             temporalWindowBoost +
             pprBoost) * epistemicWeight * accessibilityScore * identityWeight;
          return { ...entry, _finalScore: finalScore };
        })
        .sort((a, b) => (b as any)._finalScore - (a as any)._finalScore);

      // MMR: Maximal Marginal Relevance for diverse context (before slice)
      const lambda = 0.7;
      const simQ = (d: MemoryEntry) => (d as any)._finalScore ?? (d as any).similarity ?? 0.5;
      // Diversity penalty scores on CONTENT, not embeddings: the retrieval path no
      // longer pulls the 1536-dim vector over the wire (egress). Token overlap is a
      // sufficient proxy for "these two entries say the same thing" for de-duping.
      const simD = (a: MemoryEntry, b: MemoryEntry): number =>
        this.simpleContentSimilarity((a as any).content || '', (b as any).content || '');
      const S: MemoryEntry[] = [];
      let D = [...sorted];
      while (S.length < limit && D.length > 0) {
        if (S.length === 0) {
          const best = D.reduce((acc, d) => (simQ(d) > simQ(acc) ? d : acc));
          S.push(best);
          D = D.filter(d => d.id !== best.id);
        } else {
          let best = D[0];
          let bestScore = lambda * simQ(best) - (1 - lambda) * Math.max(...S.map(s => simD(best, s)));
          for (let i = 1; i < D.length; i++) {
            const d = D[i];
            const maxSim = Math.max(...S.map(s => simD(d, s)));
            const sc = lambda * simQ(d) - (1 - lambda) * maxSim;
            if (sc > bestScore) {
              bestScore = sc;
              best = d;
            }
          }
          S.push(best);
          D = D.filter(d => d.id !== best.id);
        }
      }
      // Fill any remaining slots from the leftover pool (defensive — the MMR loop
      // already stops at `limit`, but keep ordering stable if it exited early).
      for (const d of D) {
        if (S.length >= limit) break;
        S.push(d);
      }

      finalEntries = S.slice(0, limit);

      // Onset query override: "when did I first / start X?"
      // CUSUM detects the phase-transition date; we re-sort chronologically so the
      // LLM sees the earliest relevant entries rather than the most semantically similar.
      if (onsetQuery && finalEntries.length > 0) {
        const keywords = [
          ...rewritten.entities,
          ...rewritten.original.toLowerCase().split(/\s+/).filter((w: string) => w.length > 3),
        ];
        const observations = finalEntries.map(e => ({
          date: new Date((e as any).date || (e as any).created_at || Date.now()),
          score: scoreEntryForTopic((e as any).content || '', keywords),
          entryId: e.id,
        }));
        const onset = resolveOnset(observations);
        if (onset) {
          // Sort chronologically (oldest-first) so the LLM reads the origin story in order
          finalEntries = [...finalEntries].sort((a, b) =>
            new Date((a as any).date || 0).getTime() - new Date((b as any).date || 0).getTime()
          );
          // Tag the onset entry so the context builder can surface it
          const onsetIdx = finalEntries.findIndex(e => e.id === onset.onsetEntryId);
          if (onsetIdx > 0) {
            // Move onset entry to front
            const [onsetEntry] = finalEntries.splice(onsetIdx, 1);
            finalEntries.unshift(onsetEntry);
          }
          logger.debug({ userId, onset: onset.onsetDate, confidence: onset.confidence }, 'Onset detected');
        }
      }

      // Fire-and-forget: reinforce accessibility for retrieved entries
      const retrievedIds = finalEntries.map(e => e.id).filter(Boolean);
      if (retrievedIds.length > 0) {
        Promise.resolve(supabaseAdmin.rpc('bump_retrieval_count', { entry_ids: retrievedIds }))
          .catch((err: unknown) => logger.debug({ err }, 'retrieval reinforcement failed (non-fatal)'));

        // Fire-and-forget: bump stability of life arcs whose entries were just retrieved
        import('../arcStabilityService').then(({ arcStabilityService }) => {
          arcStabilityService.bumpArcsForEntries(userId, retrievedIds).catch(() => {});
        }).catch(() => {});

        // Log retrieval feedback for future KGE/GNN training (only if enabled via env flag)
        // positiveIds = entries that get bump_retrieval_count on the *next* turn (lagged signal).
        // For now we log all retrieved as candidates; bump_retrieval_count provides the positive label.
        trainingSignalLogger.logRetrieval({
          userId,
          query,
          retrievedIds,
          positiveIds: [...pprBoostedIds].filter(id => retrievedIds.includes(id)),
          strategy: strategy.method ?? 'hybrid',
          temporalWindow: temporalWindow
            ? { start: temporalWindow.start.toISOString(), end: temporalWindow.end.toISOString() }
            : null,
          pprSeeds: [...pprEntityIds].slice(0, 10),
        });
      }

      logger.debug(
        { userId, query, strategy: strategy.method, retrieved: finalEntries.length, intent: rewritten.intent },
        'Enhanced retrieval completed'
      );

      return finalEntries;
    } catch (error) {
      logger.error({ error, query }, 'Enhanced retrieval failed, falling back to basic search');
      return this.searchRelevantEntries(userId, query, limit);
    }
  }

  /**
   * Semantic search for relevant entries with confidence weighting
   * @param yearShardMin - Optional: only entries with year_shard >= this (e.g. currentYear - 1 for recent)
   */
  async searchRelevantEntries(
    userId: string,
    query: string,
    limit: number = 10,
    yearShardMin?: number
  ): Promise<MemoryEntry[]> {
    try {
      // Get query embedding
      const queryEmbedding = await embeddingService.embedText(query);

      // Search using vector similarity (get more results for re-ranking)
      const { data, error } = await supabaseAdmin.rpc('match_journal_entries', {
        user_uuid: userId,
        query_embedding: queryEmbedding,
        // 0.4 matches the RPC default and memoryService.semanticSearchEntries.
        // 0.7 silently excluded short keyword-style queries against
        // sentence-sized entries (similarity typically lands 0.4–0.65);
        // match_count + RRF/rerank still bound what surfaces.
        match_threshold: 0.4,
        match_count: limit * 2, // Get more for confidence re-ranking
        ...(yearShardMin != null && { p_year_shard_min: yearShardMin }),
      });

      if (error) {
        logger.error({ error }, 'Error in semantic search');
        // Fallback to text search
        const { data: textData } = await supabaseAdmin
          .from('journal_entries')
          .select(JOURNAL_COLS)
          .eq('user_id', userId)
          .ilike('content', `%${query}%`)
          .limit(limit);
        return (textData || []) as MemoryEntry[];
      }

      const entries = (data || []) as MemoryEntry[];

      // NEW: Attach entity confidence and re-rank
      const entriesWithConfidence = await this.attachConfidenceAndRank(
        userId,
        entries,
        limit
      );

      return entriesWithConfidence;
    } catch (error) {
      logger.error({ error }, 'Error searching relevant entries');
      return [];
    }
  }

  /**
   * Attach entity confidence to entries and re-rank by confidence-weighted score
   */
  private async attachConfidenceAndRank(
    userId: string,
    entries: MemoryEntry[],
    limit: number
  ): Promise<MemoryEntry[]> {
    try {
      // Get entity mentions for all entries
      const entryIds = entries.map(e => e.id).filter(Boolean);
      if (entryIds.length === 0) return entries;

      const { data: mentions } = await supabaseAdmin
        .from('entity_mentions')
        .select('memory_id, entity_id')
        .in('memory_id', entryIds)
        .eq('user_id', userId);

      // Group entity IDs by entry
      const entryEntityMap = new Map<string, string[]>();
      (mentions || []).forEach(m => {
        const existing = entryEntityMap.get(m.memory_id) || [];
        if (!existing.includes(m.entity_id)) {
          existing.push(m.entity_id);
        }
        entryEntityMap.set(m.memory_id, existing);
      });

      // Load confidence for each entry's entities
      const entriesWithConfidence = await Promise.all(
        entries.map(async (entry) => {
          const entityIds = entryEntityMap.get(entry.id) || [];
          
          if (entityIds.length === 0) {
            // No entities, default confidence
            return {
              ...entry,
              _confidence: 0.5,
              _confidence_mode: 'NORMAL' as const,
            };
          }

          // Get confidence for each entity (try CHARACTER first, fallback to generic)
          const confidences = await Promise.all(
            entityIds.map(async (entityId) => {
              try {
                // Try to get from entities table
                const { data: entity } = await supabaseAdmin
                  .from('entities')
                  .select('confidence, type')
                  .eq('id', entityId)
                  .eq('user_id', userId)
                  .single();

                if (entity) {
                  return entity.confidence || 0.5;
                }

                // Fallback: try entity confidence service
                const entityType = entity?.type === 'person' ? 'CHARACTER' : 'LOCATION';
                const confidence = await entityConfidenceService['getCurrentEntityConfidence'](
                  userId,
                  entityId,
                  entityType
                );
                return confidence || 0.5;
              } catch (error) {
                logger.debug({ error, entityId }, 'Failed to get entity confidence');
                return 0.5; // Default
              }
            })
          );

          // Calculate average confidence
          const avgConfidence = confidences.reduce((a, b) => a + b, 0) / confidences.length;
          const confidenceMode = avgConfidence < 0.5 ? 'UNCERTAIN' : 'NORMAL';

          return {
            ...entry,
            _confidence: avgConfidence,
            _confidence_mode: confidenceMode,
          };
        })
      );

      // Calculate recency weight (entries from last 30 days get boost)
      const now = Date.now();
      const thirtyDaysAgo = now - (30 * 24 * 60 * 60 * 1000);

      const recencyWeight = (dateStr: string): number => {
        const entryDate = new Date(dateStr).getTime();
        const daysAgo = (now - entryDate) / (24 * 60 * 60 * 1000);
        if (daysAgo <= 30) return 1.2; // Recent boost
        if (daysAgo <= 90) return 1.0; // Normal
        return 0.8; // Older entries slightly downweighted
      };

      // Re-rank by: similarity * recency * confidence
      const ranked = entriesWithConfidence
        .map(entry => {
          const similarity = (entry as any).similarity || 0.5;
          const recency = recencyWeight(entry.date || entry.created_at || new Date().toISOString());
          const confidence = entry._confidence || 0.5;
          const rankScore = similarity * recency * confidence;

          return {
            ...entry,
            _rank_score: rankScore,
          };
        })
        .sort((a, b) => b._rank_score - a._rank_score)
        .slice(0, limit);

      return ranked;
    } catch (error) {
      logger.error({ error }, 'Failed to attach confidence, returning original entries');
      return entries;
    }
  }

  /**
   * Check for narrative divergence when retrieving entries
   * Surfaces multiple versions if narratives conflict
   */
  async checkNarrativeDivergence(
    userId: string,
    entries: MemoryEntry[]
  ): Promise<Array<MemoryEntry & { narrative_divergence?: { conflicting_entry_ids: string[]; note: string } }>> {
    try {
      // Group entries by entity mentions to detect conflicts
      const entryEntityMap = new Map<string, string[]>();
      
      for (const entry of entries) {
        const { data: mentions } = await supabaseAdmin
          .from('entity_mentions')
          .select('entity_id')
          .eq('memory_id', entry.id)
          .eq('user_id', userId);
        
        const entityIds = (mentions || []).map(m => m.entity_id);
        entryEntityMap.set(entry.id, entityIds);
      }

      // Check for entries mentioning same entities with conflicting descriptions
      const entriesWithDivergence = entries.map(entry => {
        const entryEntities = entryEntityMap.get(entry.id) || [];
        const conflictingEntries: string[] = [];
        
        // Find other entries mentioning same entities
        for (const otherEntry of entries) {
          if (otherEntry.id === entry.id) continue;
          
          const otherEntities = entryEntityMap.get(otherEntry.id) || [];
          const sharedEntities = entryEntities.filter(e => otherEntities.includes(e));
          
          if (sharedEntities.length > 0) {
            // Check if descriptions conflict (simple semantic check)
            // In production, this would use embeddings for better accuracy
            const contentSimilarity = this.simpleContentSimilarity(entry.content, otherEntry.content);
            
            // Low similarity + same entities = potential divergence
            if (contentSimilarity < 0.3 && sharedEntities.length > 0) {
              conflictingEntries.push(otherEntry.id);
            }
          }
        }
        
        if (conflictingEntries.length > 0) {
          return {
            ...entry,
            narrative_divergence: {
              conflicting_entry_ids: conflictingEntries,
              note: 'Earlier entries describe this differently',
            },
          };
        }
        
        return entry;
      });

      return entriesWithDivergence;
    } catch (error) {
      logger.error({ error }, 'Failed to check narrative divergence');
      return entries;
    }
  }

  /**
   * Simple content similarity check (word overlap)
   * In production, use embeddings for better accuracy
   */
  private simpleContentSimilarity(text1: string, text2: string): number {
    const words1 = new Set(text1.toLowerCase().split(/\s+/));
    const words2 = new Set(text2.toLowerCase().split(/\s+/));
    
    const intersection = new Set([...words1].filter(w => words2.has(w)));
    const union = new Set([...words1, ...words2]);
    
    return intersection.size / union.size;
  }
}
