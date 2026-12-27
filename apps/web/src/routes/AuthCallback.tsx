import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Logo } from '../components/Logo';
import { consumeAuthReturnPath } from '../lib/authReturnPath';
import { authCallbackError, signedInIdentity, type AuthCallbackState } from '../lib/authCallback';

export default function AuthCallback() {
  const navigate = useNavigate();
  const [state, setState] = useState<AuthCallbackState | null>(null);
  const returnPath = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const err = authCallbackError(window.location.search, window.location.hash);
      if (err) { if (!cancelled) setState(err); return; }
      // PKCE ?code= / implicit hash: supabase-js exchanges on init; poll briefly.
      for (let i = 0; i < 10 && !cancelled; i++) {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) { setState(authCallbackError(`?error=${encodeURIComponent(error.message)}`, '') ?? { kind: 'error', message: error.message }); return; }
        if (session) {
          window.history.replaceState(null, '', window.location.pathname);
          returnPath.current = consumeAuthReturnPath();
          const id = signedInIdentity(session.user);
          setState({ kind: 'signed-in', ...id });
          return;
        }
        await new Promise(r => setTimeout(r, 300));
      }
      if (!cancelled) setState({ kind: 'expired' });
    })();
    return () => { cancelled = true; };
  }, []);

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-gradient-to-br from-black via-purple-950 to-black flex items-center justify-center px-4">
      <div className="text-center max-w-md w-full">
        <Logo size="xl" showText={true} className="mb-8" />
        {children}
      </div>
    </div>
  );

  if (!state) return shell(<>
    <p className="text-white/70 text-lg" role="status">👻 Completing sign-in…</p>
    <div className="mt-4 flex justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" /></div>
  </>);

  if (state.kind === 'signed-in') return shell(
    <div className="bg-white/5 border border-white/15 rounded-2xl p-6" role="status" aria-live="polite">
      <p className="text-3xl mb-2" aria-hidden="true">👻</p>
      <h1 className="text-white text-xl font-semibold mb-2">You're signed in</h1>
      <p className="text-white/70">
        {state.name ? <>Signed in as <strong className="text-white">{state.name}</strong>{state.email ? <> ({state.email})</> : null}.</>
          : state.email ? <>Signed in as <strong className="text-white">{state.email}</strong>.</>
          : 'Your LoreBook session is ready.'}
      </p>
      <button onClick={() => navigate(returnPath.current || '/home', { replace: true })}
        className="mt-6 w-full rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold py-3">
        Continue to LoreBook
      </button>
      <button onClick={async () => { await supabase.auth.signOut(); navigate('/login', { replace: true }); }}
        className="mt-3 text-white/60 hover:text-white text-sm underline">
        Not you? Sign out
      </button>
    </div>
  );

  return shell(
    <div className="bg-red-500/10 border border-red-500/50 rounded-2xl p-6" role="alert">
      <h1 className="text-red-400 font-semibold mb-2">
        {state.kind === 'expired' ? 'This sign-in link expired' : 'Sign-in failed'}
      </h1>
      <p className="text-white/70">
        {state.kind === 'expired'
          ? 'Magic links can only be used once and expire soon. Request a fresh link and use the newest email.'
          : state.message}
      </p>
      <button onClick={() => navigate('/login', { replace: true })}
        className="mt-6 w-full rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-semibold py-3">
        Request a new sign-in link
      </button>
    </div>
  );
}
