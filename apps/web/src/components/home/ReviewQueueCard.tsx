import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, ChevronRight } from 'lucide-react';
import { fetchCareerSummary } from '../../api/career';
import { characterSuggestionsApi } from '../../api/entitySuggestions';
import { useDiscoverySummary } from '../../hooks/useDiscoverySummary';

/**
 * Review doors on home, split by source so each count lands on a surface
 * that can actually show it: MRQ memory proposals (/api/mrq/pending) review
 * in the Memory Review Queue; unverified document claims
 * (/api/career/summary) review in the Documents claims inbox; character
 * card-review suggestions (/api/characters/suggestions) review in the
 * Character Book. A single combined button used to send document claims
 * to memory-review, which cannot display them.
 */
export function ReviewQueueCard() {
  const navigate = useNavigate();
  const { summary, loading } = useDiscoverySummary();
  const [unverifiedClaims, setUnverifiedClaims] = useState<number | null>(null);
  const [claimsError, setClaimsError] = useState(false);
  const [cardReviews, setCardReviews] = useState<number | null>(null);
  const [cardReviewsError, setCardReviewsError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCareerSummary()
      .then((career) => {
        if (cancelled) return;
        if (career) setUnverifiedClaims(career.stats.unverifiedClaims);
        else setClaimsError(true);
      })
      .catch(() => { if (!cancelled) setClaimsError(true); });
    characterSuggestionsApi.list()
      .then((result) => {
        if (cancelled) return;
        setCardReviews(result.cardReviewSuggestions?.length ?? 0);
      })
      .catch(() => { if (!cancelled) setCardReviewsError(true); });
    return () => { cancelled = true; };
  }, []);

  const proposals = summary?.pendingProposals ?? null;
  const total = (proposals ?? 0) + (unverifiedClaims ?? 0) + (cardReviews ?? 0);
  const stillLoading =
    loading ||
    (unverifiedClaims === null && !claimsError) ||
    (cardReviews === null && !cardReviewsError);
  const anyError = claimsError || cardReviewsError;

  return (
    <div className="w-full rounded-2xl border border-amber-500/20 bg-gradient-to-br from-amber-500/8 via-black/25 to-orange-500/5 p-4">
      <div className="flex items-center gap-2">
        <ClipboardCheck className="h-4 w-4 text-amber-400" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-white/40">
          Review queue
        </span>
      </div>

      {stillLoading ? (
        <p className="mt-2 text-sm text-white/40" role="status">Loading review counts…</p>
      ) : total === 0 && !anyError ? (
        <p className="mt-2 text-sm text-white/70">
          Nothing waiting. New proposals from your AIs land here for your approval.
        </p>
      ) : (
        <>
          {total > 0 && (
            <p className="mt-2 text-lg font-semibold text-white">
              {total} {total === 1 ? 'item' : 'items'} waiting on you
            </p>
          )}
          <div className="mt-2 flex flex-col gap-1.5">
            {proposals !== null && proposals > 0 && (
              <button
                type="button"
                data-testid="review-queue-proposals"
                onClick={() => navigate('/discovery/memory-review')}
                className="group flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-left transition-colors hover:border-amber-500/40"
              >
                <span className="text-xs text-white/70">
                  {proposals} memory {proposals === 1 ? 'proposal' : 'proposals'}
                  <span className="text-white/40"> · review in Memory Review</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/25 group-hover:text-amber-300 transition-colors" />
              </button>
            )}
            {unverifiedClaims !== null && unverifiedClaims > 0 && (
              <button
                type="button"
                data-testid="review-queue-document-claims"
                onClick={() => navigate('/documents')}
                className="group flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-left transition-colors hover:border-amber-500/40"
              >
                <span className="text-xs text-white/70">
                  {unverifiedClaims} unverified document {unverifiedClaims === 1 ? 'claim' : 'claims'}
                  <span className="text-white/40"> · review in Documents</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/25 group-hover:text-amber-300 transition-colors" />
              </button>
            )}
            {cardReviews !== null && cardReviews > 0 && (
              <button
                type="button"
                data-testid="review-queue-character-cards"
                onClick={() => navigate('/characters')}
                className="group flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-left transition-colors hover:border-amber-500/40"
              >
                <span className="text-xs text-white/70">
                  {cardReviews} character {cardReviews === 1 ? 'card' : 'cards'} to review
                  <span className="text-white/40"> · review in Character Book</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/25 group-hover:text-amber-300 transition-colors" />
              </button>
            )}
            {claimsError && (
              <p className="text-xs text-white/45">Document claims unavailable right now.</p>
            )}
            {cardReviewsError && (
              <p className="text-xs text-white/45">Character card reviews unavailable right now.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
