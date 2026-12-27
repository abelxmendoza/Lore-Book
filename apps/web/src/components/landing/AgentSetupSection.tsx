// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { lorebookAgentSetupPrompt } from '../../features/integrations/ConnectAiGuide';

/**
 * Firecrawl-style setup: one copy-paste prompt an AI can use to connect
 * itself to LoreBook (fetch llms.txt / agent-onboarding skill, add the
 * MCP server, walk the user through approval, verify by reading lore).
 */
export function AgentSetupSection() {
  const prompt = lorebookAgentSetupPrompt();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8 bg-black/20">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-8 sm:mb-10">
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3 sm:mb-4 px-2 sm:px-0">
            Connect your AI in <span className="text-primary">one prompt</span>
          </h2>
          <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto px-4 sm:px-0">
            Paste this into an AI that can set itself up. It reads LoreBook's
            agent docs, adds the connector, walks you through approving
            access — no API key to paste — then helps collect your lore
            from ChatGPT, Gmail, Instagram, Facebook, LinkedIn, Spotify playlists, and Google Maps places,
            previewing everything with you first.
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-black/40 p-4 sm:p-6">
          <div className="flex items-start gap-3">
            <code className="min-w-0 flex-1 text-sm leading-relaxed text-white/85">
              {prompt}
            </code>
            <button
              type="button"
              onClick={copy}
              aria-label={copied ? 'Copied setup prompt' : 'Copy setup prompt'}
              className="flex-shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black transition hover:bg-white/90"
            >
              {copied ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="h-4 w-4" aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-white/45">
            Agent-readable docs:{' '}
            <a
              href="/llms.txt"
              target="_blank"
              rel="noreferrer"
              className="text-white/70 underline decoration-white/30 underline-offset-2 transition hover:text-white"
            >
              llms.txt
            </a>
            {' · '}
            <a
              href="/llms-full.txt"
              target="_blank"
              rel="noreferrer"
              className="text-white/70 underline decoration-white/30 underline-offset-2 transition hover:text-white"
            >
              llms-full.txt
            </a>
            {' · '}
            <a
              href="/agent-onboarding/SKILL.md"
              target="_blank"
              rel="noreferrer"
              className="text-white/70 underline decoration-white/30 underline-offset-2 transition hover:text-white"
            >
              agent-onboarding/SKILL.md
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}
