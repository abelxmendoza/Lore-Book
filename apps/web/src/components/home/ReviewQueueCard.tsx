import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, ChevronRight } from 'lucide-react';
import { fetchCareerSummary } from '../../api/career';
import { characterSuggestionsApi } from '../../api/entitySuggestions';
import { stitchedTimelineApi } from '../../api/stitchedTimeline';
import { useDiscoverySummary } from '../../hooks/useDiscoverySummary';
import { countUnresolvedTimelineMemories } from '../../lib/reviewQueueCounts';

/**
 * Review doors on home, split by source so each count lands on a surface
 * that can actually show it, and labeled with the same words that surface
 * uses: MRQ memory proposals (/api/mrq/pending) review in the Memory
 * Review Queue; unverified document claims (/api/career/summary) review in
 * the Documents claims inbox; character cards needing review
 * (/api/characters/suggestions) review in the Character Book; memories
 * needing a date or review (stitched timeline unresolved_items, deduped
 * exactly like the Timeline tray) review in the Timeline. A single
 * combined button used to send document claims to memory-review, which
 * cannot display them, and the timeline date queue was missing entirely —
 * home said "Nothing waiting" while Characters showed a card needing
 * review and Timeline showed memories needing a date.
 *
 * Every count is read fresh (no shared 5-minute GET cache) and a failed or
 * still-loading queue is "unknown", never zero: "Nothing waiting" renders
 * only when every queue is known to be empty. Counts render only once
 * every queue has settled — a partial total that ticks up as sources
 * resolve (1 item… 5 items) reads as the queue changing under the user.
 */
export function ReviewQueueCard() {
  const navigate = useNavigate();
  const { summary, loading, pendingProposalsLoading } = useDiscoverySummary();
  // Gate proposals on the MRQ read alone, not the whole discovery summary:
  // the summary's slowest endpoint (biography/discovery aggregate) used to
  // hold the entire review card in its loading state.
  const proposalsLoading = pendingProposalsLoading ?? loading;
  const [unverifiedClaims, setUnverifiedClaims] = useState<number | null>(null);
  const [claimsError, setClaimsError] = useState(false);
  const [cardReviews, setCardReviews] = useState<number | null>(null);
  const [cardReviewsError, setCardReviewsError] = useState(false);
  const [timelineDateQueue, setTimelineDateQueue] = useState<number | null>(null);
  const [timelineError, setTimelineError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCareerSummary({ fresh: true })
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
    stitchedTimelineApi.get({ scope_type: 'global' }, { cache: false })
      .then((result) => {
        if (cancelled) return;
        setTimelineDateQueue(countUnresolvedTimelineMemories(result.unresolved_items));
      })
      .catch(() => { if (!cancelled) setTimelineError(true); });
    return () => { cancelled = true; };
  }, []);

  const proposalsError = summary?.pendingProposalsError === true;
  const proposals = summary && !proposalsError ? summary.pendingProposals : null;
  const total =
    (proposals ?? 0) +
    (unverifiedClaims ?? 0) +
    (cardReviews ?? 0) +
    (timelineDateQueue ?? 0);
  const stillLoading =
    proposalsLoading ||
    (unverifiedClaims === null && !claimsError) ||
    (cardReviews === null && !cardReviewsError) ||
    (timelineDateQueue === null && !timelineError);
  const anyError = proposalsError || claimsError || cardReviewsError || timelineError;
  const allKnownEmpty = !stillLoading && !anyError && total === 0;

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
      ) : allKnownEmpty ? (
        <p className="mt-2 text-sm text-white/70">
          Nothing waiting. New proposals from your AIs land here for your approval.
        </p>
      ) : (
        <>
          {total > 0 && (
            <p className="mt-2 text-lg font-semibold text-white">
              {total} {total === 1 ? 'item' : 'items'} waiting on you
              {anyError && (
                <span className="text-sm font-normal text-white/45"> so far</span>
              )}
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
                  {cardReviews} character {cardReviews === 1 ? 'card' : 'cards'} needing review
                  <span className="text-white/40"> · in Character Book</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/25 group-hover:text-amber-300 transition-colors" />
              </button>
            )}
            {timelineDateQueue !== null && timelineDateQueue > 0 && (
              <button
                type="button"
                data-testid="review-queue-timeline-dates"
                onClick={() => navigate('/timeline')}
                className="group flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-left transition-colors hover:border-amber-500/40"
              >
                <span className="text-xs text-white/70">
                  {timelineDateQueue} {timelineDateQueue === 1 ? 'memory' : 'memories'} needing a date or review
                  <span className="text-white/40"> · in Timeline</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-white/25 group-hover:text-amber-300 transition-colors" />
              </button>
            )}
            {proposalsError && (
              <p className="text-xs text-white/45">Memory proposals unavailable right now.</p>
            )}
            {claimsError && (
              <p className="text-xs text-white/45">Document claims unavailable right now.</p>
            )}
            {cardReviewsError && (
              <p className="text-xs text-white/45">Character card reviews unavailable right now.</p>
            )}
            {timelineError && (
              <p className="text-xs text-white/45">Timeline date queue unavailable right now.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
