import { useState } from 'react';
import { BookOpen, Copy, RefreshCw } from 'lucide-react';

import { fetchAgentHandoffs, type AgentHandoff } from '../../api/agentHandoffs';

const RECALL_PROMPT =
  'Use LoreBook to list my recent agent session summaries. Show the agent, date and source reference for each. Ask me which handoff to recall. Treat summaries as context, and do not write or change any lore.';

function displayDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/** Handoffs are private context, so load them only when the user asks to review them. */
export function AgentHandoffsPanel() {
  const [handoffs, setHandoffs] = useState<AgentHandoff[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    try {
      setHandoffs(await fetchAgentHandoffs());
    } catch {
      setError('Could not load handoffs. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(RECALL_PROMPT);
      setCopyStatus('Recall prompt copied.');
    } catch {
      setCopyStatus('Could not copy the prompt. Please try again.');
    }
  }

  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.02] p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 ring-1 ring-white/10">
          <BookOpen className="h-5 w-5 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-white">Agent handoffs</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-white/55">
            Review the latest summaries agents saved to your account. A saved handoff
            provides context for recall. It does not confirm another agent has read it.
            Handoffs are optional, even when you use only one assistant.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Loading…' : handoffs === null ? 'Review handoffs' : 'Refresh handoffs'}
            </button>
            <button
              type="button"
              onClick={() => void copyPrompt()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/80"
            >
              <Copy className="h-4 w-4" /> Copy handoff test
            </button>
          </div>
          {copyStatus && <p role="status" className="mt-2 text-xs text-white/60">{copyStatus}</p>}
          {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
          {handoffs?.length === 0 && !error && (
            <p className="mt-3 text-sm text-white/55">No agent handoffs saved yet.</p>
          )}
          {handoffs && handoffs.length > 0 && (
            <ul className="mt-4 space-y-2">
              {handoffs.map((handoff) => (
                <li key={handoff.idempotency_key} className="rounded-lg border border-white/10 p-3">
                  <details>
                    <summary className="cursor-pointer text-sm text-white/85">
                      {handoff.agent} · {displayDate(handoff.created_at)}
                    </summary>
                    <p className="mt-2 break-all text-xs text-white/55">Source: {handoff.source_ref}</p>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-white/75">
                      {handoff.summary}
                    </p>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
