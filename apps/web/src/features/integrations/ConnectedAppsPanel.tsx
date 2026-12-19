import { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2, RefreshCw, ShieldOff } from 'lucide-react';

import {
  fetchConnectedApps,
  revokeConnectedApp,
  type ConnectedApp,
} from '../../api/connectedApps';

const SCOPE_LABELS: Record<string, string> = {
  'memory:read': 'Read lore',
  'memory:write': 'Write lore',
  'entity:write': 'Correct lore',
  'hivemind:read': 'Read Hivemind',
  'hivemind:write': 'Write Hivemind',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Connected Apps: which AI agents hold a live MCP grant to this account,
 * with what scopes, since when — and a revoke button. This is the surface
 * that confirms a connection actually landed; before it, connecting an
 * agent changed nothing visible in the app.
 */
export function ConnectedAppsPanel() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setApps(await fetchConnectedApps());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load connected apps');
      setApps([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (app: ConnectedApp) => {
    setRevokingId(app.clientId);
    setError('');
    try {
      await revokeConnectedApp(app.clientId);
      setApps((prev) => (prev ?? []).filter((a) => a.clientId !== app.clientId));
      setConfirmId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not revoke ${app.clientName}`);
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 ring-1 ring-white/10">
          <Bot className="h-5 w-5 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-white">Connected AI apps</h3>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-white/45 transition hover:text-white/80"
              aria-label="Refresh connected apps"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-white/55">
            AI agents connected to your lore over MCP. If an app is listed here, its
            connection is live — revoke it and its access stops immediately.
          </p>

          {error && (
            <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-1.5 text-sm text-red-300">
              {error}
            </div>
          )}

          {apps === null ? (
            <div className="mt-4 flex items-center gap-2 text-sm text-white/45">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading connected apps…
            </div>
          ) : apps.length === 0 ? (
            <p className="mt-4 text-sm text-white/45">
              No AI apps connected yet. When you approve a connection (for example from
              Claude, ChatGPT, or Muse), it will appear here with its permissions.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {apps.map((app) => (
                <li
                  key={app.clientId}
                  className="rounded-lg border border-white/10 bg-white/[0.015] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-white/90">{app.clientName}</div>
                      <div className="mt-0.5 text-xs text-white/40">
                        Connected {formatDate(app.grantedAt)}
                        {app.lastUsedAt
                          ? ` · Last used ${formatDate(app.lastUsedAt)}`
                          : ' · Not used yet'}
                        {app.activeSessions > 1
                          ? ` · ${app.activeSessions} active sessions`
                          : ''}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {app.scopes.map((scope) => (
                          <span
                            key={scope}
                            className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-white/70"
                            title={scope}
                          >
                            {SCOPE_LABELS[scope] ?? scope}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {confirmId === app.clientId ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void revoke(app)}
                            disabled={revokingId === app.clientId}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-sm font-medium text-red-300 transition hover:bg-red-500/15 disabled:opacity-60"
                          >
                            {revokingId === app.clientId ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ShieldOff className="h-3.5 w-3.5" />
                            )}
                            Confirm revoke
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="rounded-lg border border-white/10 px-3 py-1.5 text-sm text-white/60 transition hover:text-white/90"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmId(app.clientId)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm font-medium text-white/75 transition hover:border-red-500/40 hover:text-red-300"
                        >
                          <ShieldOff className="h-3.5 w-3.5" />
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
