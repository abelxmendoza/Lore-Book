import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Check, Loader2 } from 'lucide-react';

import { approveConnection } from '../api/connectedApps';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui/button';
import { saveAuthReturnPath } from '../lib/authReturnPath';
import {
  denyRedirectUrl,
  describeAppDestination,
  isSafeAppRedirect,
  readPendingConnection,
} from '../lib/mcpConnect';
import { useAuth } from '../lib/supabase';

const SCOPE_LABELS: Record<string, string> = {
  'memory:read': 'Read your lore: people, journal entries, relationships, and timeline',
  'memory:write': 'Add new stories and memories',
  'entity:write': 'Correct names, types, and dates',
  'memory:admin': 'Administer your whole memory graph',
  'hivemind:read': 'Read your Hivemind workspace',
  'hivemind:write': 'Write to your Hivemind workspace',
};

/** Approval screen for an AI asking to connect to the signed-in person's lore. */
export default function ConnectApp({
  leaveTo = (url: string) => window.location.assign(url),
}: {
  leaveTo?: (url: string) => void;
}) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = new URLSearchParams(search).get('pending') ?? '';
  const request = readPendingConnection(token);
  const usable =
    request !== null &&
    isSafeAppRedirect(request.redirectUri) &&
    (request.expiresAt === undefined || request.expiresAt > Date.now());

  if (usable && !loading && !user) {
    saveAuthReturnPath(pathname, search);
    return <Navigate to="/login" replace />;
  }

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const { redirectUrl } = await approveConnection(token);
      if (!isSafeAppRedirect(redirectUrl)) throw new Error('unsafe redirect');
      leaveTo(redirectUrl);
    } catch {
      setError('That didn’t go through. Try again, or restart the connection from your AI.');
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-black via-purple-950 to-black px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black/50 p-6 sm:p-8">
        <Logo size="md" showText />
        {!usable ? (
          <>
            <h1 className="mt-6 text-xl font-bold text-white">This link has expired</h1>
            <p className="mt-2 text-sm leading-relaxed text-white/65">
              Go back to your AI and choose Connect again to get a new one.
            </p>
            <Button className="mt-6 w-full" onClick={() => navigate('/home')}>
              Go to LoreBook
            </Button>
          </>
        ) : loading || !user ? (
          <p role="status" className="mt-6 flex items-center gap-2 text-sm text-white/65">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Checking your sign-in…
          </p>
        ) : (
          <>
            <h1 className="mt-6 text-xl font-bold text-white">Connect an AI to your lore?</h1>
            <dl className="mt-4 space-y-2 text-sm">
              <div>
                <dt className="text-white/50">Connecting to</dt>
                <dd className="break-words font-semibold text-white">
                  {describeAppDestination(request.redirectUri)}
                </dd>
              </div>
              <div>
                <dt className="text-white/50">Your account</dt>
                <dd className="break-words text-white">{user.email}</dd>
              </div>
            </dl>

            <p className="mt-5 text-sm text-white/65">It will be able to:</p>
            <ul className="mt-2 space-y-2">
              {request.scopes.map((scope) => (
                <li key={scope} className="flex gap-2 text-sm leading-relaxed text-white/85">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {SCOPE_LABELS[scope] ?? scope}
                </li>
              ))}
            </ul>

            <p className="mt-5 text-xs leading-relaxed text-white/50">
              Only approve if you just started this from your own AI. You can disconnect it anytime in
              Account → Integrations.
            </p>
            {error ? (
              <p role="alert" className="mt-4 text-sm text-red-400">
                {error}
              </p>
            ) : null}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
              <Button className="flex-1" disabled={busy} onClick={() => void approve()}>
                {busy ? 'Connecting…' : 'Approve'}
              </Button>
              <Button
                className="flex-1"
                variant="outline"
                disabled={busy}
                onClick={() => leaveTo(denyRedirectUrl(request))}
              >
                Cancel
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
