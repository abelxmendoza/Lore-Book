import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck, ChevronRight } from 'lucide-react';
import { fetchCareerSummary } from '../../api/career';
import { useDiscoverySummary } from '../../hooks/useDiscoverySummary';

/**
 * One review door on home. Counts trace to real queries and are labeled by
 * source: MRQ proposals (/api/mrq/pending) and unverified resume claims
 * (/api/career/summary). Both review in the Memory Review Queue / documents.
 */
export function ReviewQueueCard() {
  const navigate = useNavigate();
  const { summary, loading } = useDiscoverySummary();
  const [unverifiedClaims, setUnverifiedClaims] = useState<number | null>(null);
  const [claimsError, setClaimsError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCareerSummary()
      .then((career) => {
        if (cancelled) return;
        if (career) setUnverifiedClaims(career.stats.unverifiedClaims);
        else setClaimsError(true);
      })
      .catch(() => { if (!cancelled) setClaimsError(true); });
    return () => { cancelled = true; };
  }, []);

  const proposals = summary?.pendingProposals ?? null;
  const total = (proposals ?? 0) + (unverifiedClaims ?? 0);
  const stillLoading = loading || (unverifiedClaims === null && !claimsError);

  return (
    <button
      type="button"
      onClick={() => navigate('/discovery/memory-review')}
      className="group w-full rounded-2xl border border-amber-500/20 bg-gradient-to-br from-amber-500/8 via-black/25 to-orange-500/5 p-4 text-left transition-all hover:border-amber-500/40"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-amber-400" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/40">
            Review queue
          </span>
        </div>
        <ChevronRight className="h-4 w-4 text-white/25 group-hover:text-amber-300 transition-colors" />
      </div>

      {stillLoading ? (
        <p className="mt-2 text-sm text-white/40" role="status">Loading review counts…</p>
      ) : total === 0 && !claimsError ? (
        <p className="mt-2 text-sm text-white/70">
          Nothing waiting. New proposals from your AIs land here for your approval.
        </p>
      ) : (
        <>
          <p className="mt-2 text-lg font-semibold text-white">
            {total} {total === 1 ? 'item' : 'items'} waiting on you
          </p>
          <p className="mt-1 text-xs text-white/45">
            {proposals !== null && <>{proposals} memory proposals</>}
            {proposals !== null && unverifiedClaims !== null && ' · '}
            {unverifiedClaims !== null && <>{unverifiedClaims} unverified document claims</>}
            {claimsError && <> · document claims unavailable</>}
          </p>
        </>
      )}
    </button>
  );
}
