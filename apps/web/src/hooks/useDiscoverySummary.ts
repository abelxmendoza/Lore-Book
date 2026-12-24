/**
 * useDiscoverySummary
 *
 * Fetches lightweight count data that drives:
 *   - Badge numbers in DiscoveryNav
 *   - Attention-needed section in DiscoveryOverview
 *
 * Only reads three existing endpoints; adds no new backend.
 * Runs once on mount and is shared by DiscoveryNav + DiscoveryOverview
 * via the same hook (React deduplication when called from siblings is
 * intentionally accepted here — counts are cheap).
 */

import { useState, useEffect } from 'react';
import { fetchJson } from '../lib/api';
import { booksApi } from '../api/books';

export interface DiscoverySummary {
  pendingProposals: number;
  /** True when the MRQ read failed — pendingProposals is unknown, not zero. */
  pendingProposalsError?: boolean;
  openContradictions: number;
  fadingMemories: number;
  /** Most recent insight text (truncated), if available */
  topInsight: string | null;
  /** Current life chapter label from the biography pipeline */
  currentChapter: string | null;
}

interface UseDiscoverySummaryResult {
  summary: DiscoverySummary | null;
  loading: boolean;
  /**
   * True until the MRQ pending-proposals read settles. Review-count
   * surfaces gate on this instead of `loading`, so the proposals count is
   * not held hostage by the slower unrelated summary endpoints
   * (biography, discovery aggregate, insights…).
   */
  pendingProposalsLoading: boolean;
}

const DEFAULT_SUMMARY: DiscoverySummary = {
  pendingProposals: 0,
  pendingProposalsError: true,
  openContradictions: 0,
  fadingMemories: 0,
  topInsight: null,
  currentChapter: null,
};

export function useDiscoverySummary(): UseDiscoverySummaryResult {
  const [summary, setSummary] = useState<DiscoverySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingProposalsLoading, setPendingProposalsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const fetch = async () => {
      setLoading(true);
      setPendingProposalsLoading(true);
      try {
        // Publish the proposals count the moment the MRQ read settles
        // instead of after the slowest summary endpoint — review counts
        // felt slow because they waited on biography/discovery aggregates.
        const mrqPromise = fetchJson<{ count: number }>('/api/mrq/pending/count', undefined, { cache: false });
        void mrqPromise.then(
          (value) => {
            if (cancelled) return;
            setSummary((prev) => ({
              ...(prev ?? DEFAULT_SUMMARY),
              pendingProposals: value.count ?? 0,
              pendingProposalsError: false,
            }));
            setPendingProposalsLoading(false);
          },
          () => {
            if (cancelled) return;
            setSummary((prev) => ({
              ...(prev ?? DEFAULT_SUMMARY),
              pendingProposals: 0,
              pendingProposalsError: true,
            }));
            setPendingProposalsLoading(false);
          },
        );

        // All fetches run in parallel — fail individually, never block each other
        const [mrqResult, contradictionsResult, fadingResult, insightsResult, bioResult, discoveryResult] =
          await Promise.allSettled([
            // Review counts bypass the 5-minute GET cache so home, the
            // discovery badges, and Memory Review agree after new filings.
            mrqPromise,
            fetchJson<{ contradictions: unknown[] }>('/api/corrections/contradictions'),
            fetchJson<{ entries: unknown[] }>('/api/entries/fading?limit=20'),
            fetchJson<{ insights: Array<{ text?: string; body?: string }> }>('/api/insights?dismissed=false&limit=1'),
            fetchJson<{ card: { currentChapter?: { label: string } | null } }>('/api/biography/living'),
            booksApi.loadDiscovery().catch(() => null),
          ]);

        if (cancelled) return;

        const pendingProposals =
          mrqResult.status === 'fulfilled' ? (mrqResult.value.count ?? 0) : 0;
        const openContradictions =
          contradictionsResult.status === 'fulfilled'
            ? (contradictionsResult.value.contradictions?.length ?? 0)
            : discoveryResult.status === 'fulfilled' && discoveryResult.value
              ? (discoveryResult.value.contradictionCount ?? 0)
              : 0;
        const fadingMemories =
          fadingResult.status === 'fulfilled' ? (fadingResult.value.entries?.length ?? 0) : 0;

        let topInsight: string | null = null;
        if (insightsResult.status === 'fulfilled') {
          const first = insightsResult.value.insights?.[0];
          topInsight = first?.text ?? first?.body ?? null;
        }

        let currentChapter: string | null = null;
        if (bioResult.status === 'fulfilled') {
          currentChapter = bioResult.value.card?.currentChapter?.label ?? null;
        }

        setSummary({
          pendingProposals,
          pendingProposalsError: mrqResult.status !== 'fulfilled',
          openContradictions,
          fadingMemories,
          topInsight,
          currentChapter,
        });
      } catch {
        // Never crash the page — fall back to zero counts
        if (!cancelled) setSummary(DEFAULT_SUMMARY);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setPendingProposalsLoading(false);
        }
      }
    };

    void fetch();
    return () => { cancelled = true; };
  }, []);

  return { summary, loading, pendingProposalsLoading };
}
