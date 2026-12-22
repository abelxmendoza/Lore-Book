import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ChevronRight, PlugZap } from 'lucide-react';
import { fetchConnectedApps, type ConnectedApp } from '../../api/connectedApps';

function lastUsedLabel(app: ConnectedApp): string {
  if (!app.lastUsedAt) return 'connected, not used yet';
  const diff = Date.now() - new Date(app.lastUsedAt).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'used just now';
  if (mins < 60) return `used ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `used ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'used yesterday' : `used ${days}d ago`;
}

/** Home lead: which AIs share this lore, and when they last touched it. */
export function ConnectedAIsStrip() {
  const navigate = useNavigate();
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchConnectedApps()
      .then((list) => { if (!cancelled) setApps(list); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, []);

  return (
    <section
      aria-label="Connected AIs"
      className="rounded-2xl border border-white/8 bg-gradient-to-b from-white/[0.03] to-black/30 p-4"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-1.5">
          <Bot className="h-3.5 w-3.5 text-cyan-400" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/40">
            Connected AIs
          </span>
        </div>
        <button
          type="button"
          onClick={() => navigate('/account?tab=integrations')}
          className="text-[11px] text-white/30 hover:text-white/60 transition-colors flex items-center gap-0.5"
        >
          Manage <ChevronRight className="h-3 w-3" />
        </button>
      </div>

      {error ? (
        <p className="text-xs text-white/35" role="alert">
          Connected AIs unavailable right now.
        </p>
      ) : apps === null ? (
        <p className="text-xs text-white/35" role="status">Loading connected AIs…</p>
      ) : apps.length === 0 ? (
        <button
          type="button"
          onClick={() => navigate('/account?tab=integrations')}
          className="w-full rounded-xl border border-dashed border-cyan-500/25 bg-cyan-500/5 hover:border-cyan-500/50 px-3 py-3 text-left transition-all"
        >
          <span className="flex items-center gap-2 text-sm text-cyan-200">
            <PlugZap className="h-4 w-4" /> Connect your first AI
          </span>
          <span className="mt-0.5 block text-xs text-white/40">
            Every AI you connect reads and writes the same lore.
          </span>
        </button>
      ) : (
        <ul className="space-y-2">
          {apps.map((app) => (
            <li
              key={app.clientId}
              className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-black/20 px-3 py-2.5"
            >
              <span className="text-sm font-medium text-white truncate">{app.clientName}</span>
              <span className="text-xs text-white/35 shrink-0">{lastUsedLabel(app)}</span>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => navigate('/account?tab=integrations')}
        className="mt-3 text-[11px] text-white/30 hover:text-white/60 transition-colors"
      >
        X, GitHub, and other integrations live in Account → Integrations
      </button>
    </section>
  );
}
