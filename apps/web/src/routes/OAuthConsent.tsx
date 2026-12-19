import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../lib/supabase';
import { fetchJson } from '../lib/api';
import { saveAuthReturnPath } from '../lib/authReturnPath';
import { CONSENT_SCOPE_DESCRIPTIONS, decodePendingConsent } from '../lib/oauthConsent';
import { isSafeAppRedirect } from '../lib/mcpConnect';
import { Logo } from '../components/Logo';

/**
 * MCP OAuth consent screen. Lives on the web origin because the Supabase
 * session is stored here — the API-origin consent page could never read it
 * (cross-origin localStorage), so approval always failed "Not signed in".
 */
export default function OAuthConsent() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [status, setStatus] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);

  const pending = useMemo(
    () => new URLSearchParams(location.search).get('pending') ?? '',
    [location.search]
  );
  const display = useMemo(() => (pending ? decodePendingConsent(pending) : null), [pending]);
  const expired = display?.expiresAt != null && display.expiresAt < Date.now();

  useEffect(() => {
    if (!loading && !user && pending) {
      // Remember the consent URL so login returns here instead of /home.
      saveAuthReturnPath(location.pathname, location.search);
      navigate('/login', { replace: true });
    }
  }, [loading, user, pending, location.pathname, location.search, navigate]);

  const approve = async () => {
    setApproving(true);
    setStatus(null);
    try {
      const body = await fetchJson<{ redirectUrl: string }>('/api/mcp/oauth/approve', {
        method: 'POST',
        body: JSON.stringify({ pending }),
      });
      // Desktop and command-line AIs return to http://localhost, so https-only is too strict.
      if (!body.redirectUrl || !isSafeAppRedirect(body.redirectUrl)) {
        throw new Error('Approval returned an invalid redirect.');
      }
      setStatus('Approved — returning to the app…');
      window.location.assign(body.redirectUrl);
    } catch (err: any) {
      setStatus(err?.message || 'Approval failed. Please try again.');
      setApproving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080510] text-white flex flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Logo size="lg" showText />
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 space-y-4">
          <h1 className="text-xl font-bold">Connect LoreBook to this app</h1>

          {!pending || !display ? (
            <p role="alert" className="text-sm text-red-400 leading-relaxed">
              This connection link is missing or invalid. Start the connection again from the
              app you are linking.
            </p>
          ) : expired ? (
            <p role="alert" className="text-sm text-red-400 leading-relaxed">
              This connection link has expired. Start the connection again from the app you are
              linking — approving within a few minutes keeps it valid.
            </p>
          ) : (
            <>
              <p className="text-sm text-white/50 leading-relaxed">
                This app is requesting the following access to your personal memory graph:
              </p>
              <ul className="space-y-2">
                {display.scopes.map((scope) => (
                  <li key={scope} className="text-sm text-white/70 leading-relaxed">
                    <strong className="text-white">{scope}</strong>
                    {' — '}
                    {CONSENT_SCOPE_DESCRIPTIONS[scope] ?? 'Access to your personal memory graph'}
                  </li>
                ))}
              </ul>
              {user?.email && (
                <p className="text-xs text-white/35">
                  Signed in as <span className="text-white/60">{user.email}</span>
                </p>
              )}
              {status && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-xs text-red-400 leading-relaxed"
                >
                  {status}
                </div>
              )}
              {!loading && !user && (
                <p role="status" className="text-xs text-white/50 leading-relaxed">
                  You are not signed in — redirecting to sign in, then back here to approve.
                </p>
              )}
              <button
                type="button"
                onClick={approve}
                disabled={approving || loading || !user}
                className="w-full flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold text-sm py-2.5 rounded-xl transition-all"
              >
                {approving || loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />{' '}
                    {loading ? 'Checking sign-in…' : 'Approving…'}
                  </>
                ) : (
                  'Approve connection'
                )}
              </button>
              <button
                type="button"
                onClick={() => navigate('/home')}
                className="w-full text-xs text-white/35 hover:text-white/60 transition"
              >
                Cancel
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
