import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Briefcase } from 'lucide-react';
import { fetchCareerSummary, type CareerSummary } from '../../api/career';

/**
 * Current-state role line for home. Derivation is server-side across all
 * documents by date evidence; when no document proves "current", the label
 * says "most recent in your documents" instead of presenting stale as now.
 */
export function CurrentRoleLine() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<CareerSummary | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchCareerSummary()
      .then((career) => {
        if (cancelled) return;
        setSummary(career);
        setState(career ? 'ready' : 'error');
      })
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; };
  }, []);

  if (state === 'loading') {
    return <p className="text-xs text-white/35" role="status">Loading current role…</p>;
  }
  if (state === 'error' || !summary) {
    return <p className="text-xs text-white/35" role="alert">Current role unavailable right now.</p>;
  }
  if (!summary.hasResumeData || !summary.currentRole) {
    return (
      <button
        type="button"
        onClick={() => navigate('/documents')}
        className="text-left text-sm text-white/60 hover:text-white transition-colors"
      >
        Add a resume so your story knows your work history →
      </button>
    );
  }

  const role = summary.currentRole;
  const asOf = role.sourceUploadedAt
    ? new Date(role.sourceUploadedAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
    : null;

  return (
    <button
      type="button"
      onClick={() => navigate('/documents')}
      className="group w-full text-left"
    >
      <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/40">
        <Briefcase className="h-3.5 w-3.5 text-amber-400" />
        {role.basis === 'marked-current' ? 'Current role' : 'Most recent role in your documents'}
      </span>
      <span className="mt-1 block text-base font-semibold text-white group-hover:text-amber-100 transition-colors">
        {role.title} <span className="font-normal text-white/50">at</span> {role.company}
      </span>
      {role.basis === 'most-recent' && (
        <span className="mt-0.5 block text-xs text-white/40">
          No document marks a current role{asOf ? ` · from a document uploaded ${asOf}` : ''}. Tell
          your AI where you work now and it becomes canon.
        </span>
      )}
    </button>
  );
}
