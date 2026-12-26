import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';

import { fetchMcpAuditLog, type McpAuditEntry } from '../../api/connectedApps';
import {
  PRIVACY_CHECKLIST,
  PRIVACY_CHECKLIST_STORAGE_KEY,
  humanizeToolName,
} from './privacyChecklist';

function loadDone(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(PRIVACY_CHECKLIST_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Simple privacy, next to Connected AI apps. Three things only:
 * 1) plain honest copy — your lore, your AIs, your call;
 * 2) a 30-second training opt-out checklist per AI (checkmarks are
 *    stored in this browser only — LoreBook cannot see or change
 *    another AI's settings);
 * 3) the audit log — which AI read/wrote lore, and when.
 * Export/delete live in Account → Memory & data, with honest scope copy.
 */
export function PrivacySimplePanel() {
  const [done, setDone] = useState<Record<string, boolean>>(() => loadDone());
  const [entries, setEntries] = useState<McpAuditEntry[] | null>(null);
  const [error, setError] = useState('');

  const loadAudit = useCallback(async () => {
    setError('');
    try {
      setEntries(await fetchMcpAuditLog(30));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the audit log');
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const toggle = (id: string) => {
    setDone((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(PRIVACY_CHECKLIST_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Checkmarks are a convenience; failing to save must not break the panel.
      }
      return next;
    });
  };

  const doneCount = PRIVACY_CHECKLIST.filter((item) => done[item.id]).length;

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 ring-1 ring-white/10">
          <ShieldCheck className="h-5 w-5 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-white">Your lore. Your AIs. Your call.</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-white/55">
            Only AIs you connect can read or write your lore, and only what they ask for.
            Disconnect anytime above and access stops right away. What you share with an AI
            is then covered by that AI&apos;s privacy settings — so do this 30-second check
            for each AI you connect. Want your AI to know everything and optimize your life?
            Connect it and skip the checklist. That is your call too.
          </p>

          <div className="mt-4">
            <p className="text-sm font-medium text-white/85">
              Turn off training in each AI{' '}
              <span className="text-white/40">
                ({doneCount}/{PRIVACY_CHECKLIST.length} done)
              </span>
            </p>
            <ul className="mt-2 space-y-2">
              {PRIVACY_CHECKLIST.map((item) => (
                <li
                  key={item.id}
                  className="rounded-lg border border-white/10 bg-white/[0.015] p-3"
                >
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={Boolean(done[item.id])}
                      onChange={() => toggle(item.id)}
                      aria-label={`Done: turn off training in ${item.ai}`}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-400"
                    />
                    <span className="min-w-0">
                      <span className="text-sm font-medium text-white/90">{item.ai}</span>
                      <span className="block text-sm leading-relaxed text-white/60">
                        {item.step}
                      </span>
                      {item.note ? (
                        <span className="mt-0.5 block text-xs leading-relaxed text-white/40">
                          {item.note}
                        </span>
                      ) : null}
                    </span>
                  </label>
                  {item.link ? (
                    <a
                      href={item.link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 ml-6 inline-flex items-center gap-1 text-xs font-medium text-white/70 underline decoration-white/30 underline-offset-2 transition hover:text-white"
                    >
                      {item.link.text}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-relaxed text-white/40">
              Checkmarks are saved in this browser only. LoreBook cannot see or change
              another AI&apos;s settings, and turning training off does not delete chats
              already shared there — delete those in that AI if you want them gone.
            </p>
          </div>

          <div className="mt-5">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-white/85">Who touched your lore</p>
              <button
                type="button"
                onClick={() => void loadAudit()}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-white/45 transition hover:text-white/80"
                aria-label="Refresh audit log"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-white/40">
              Every read and write by a connected AI, newest first. If you see an AI you
              do not recognize, revoke it above.
            </p>
            {error && (
              <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-1.5 text-sm text-red-300">
                {error}
              </div>
            )}
            {entries === null ? (
              <div className="mt-3 flex items-center gap-2 text-sm text-white/45">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading audit log…
              </div>
            ) : entries.length === 0 ? (
              <p className="mt-3 text-sm text-white/45">
                No AI has read or written your lore yet. Activity will show up here.
              </p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {entries.map((entry, i) => (
                  <li
                    key={`${entry.createdAt}-${entry.toolName}-${i}`}
                    className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-white/10 bg-white/[0.015] px-3 py-2 text-sm"
                  >
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="font-medium text-white/85">{entry.clientName}</span>
                    <span className="text-white/60">{humanizeToolName(entry.toolName)}</span>
                    {entry.status !== 'ok' ? (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-300">
                        {entry.status}
                      </span>
                    ) : null}
                    <span className="ml-auto text-xs text-white/40">
                      {formatWhen(entry.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="mt-4 text-xs leading-relaxed text-white/40">
            Export or delete your lore anytime in Account → Memory &amp; data. Deleting
            here removes it from LoreBook; it cannot delete copies already shared with a
            connected AI.
          </p>
        </div>
      </div>
    </div>
  );
}
