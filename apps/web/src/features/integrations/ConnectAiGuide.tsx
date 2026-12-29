import { Check, Copy, ExternalLink, Plug } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { API_URL } from '../../config/env';

const DEFAULT_MCP_ORIGIN = 'https://lore-book-production.up.railway.app';

function lorebookOrigin(apiUrl: string): string {
  return /^https?:\/\//.test(apiUrl) && !/localhost|127\.0\.0\.1/.test(apiUrl)
    ? apiUrl.replace(/\/+$/, '').replace(/\/api$/, '')
    : DEFAULT_MCP_ORIGIN;
}

/** The public MCP endpoint every AI connects to. */
export function lorebookMcpUrl(apiUrl: string = API_URL): string {
  return `${lorebookOrigin(apiUrl)}/mcp`;
}

/**
 * OAuth endpoints for apps/agents that ask for them explicitly instead of
 * discovering them from the MCP address. Same paths the server publishes
 * in its authorization-server metadata.
 */
export function lorebookOAuthEndpoints(apiUrl: string = API_URL) {
  const origin = lorebookOrigin(apiUrl);
  return [
    { label: 'Authorize', url: `${origin}/oauth/authorize` },
    { label: 'Token', url: `${origin}/oauth/token` },
    { label: 'Register (dynamic client registration)', url: `${origin}/oauth/register` },
    { label: 'Revoke', url: `${origin}/oauth/revoke` },
  ];
}

/**
 * Copy-paste prompt for an AI that can set itself up: it fetches the
 * agent-onboarding skill, adds the MCP server, walks the user through
 * approval, and verifies by reading lore back. No API key exists to
 * paste — approval on LoreBook's consent screen is the credential step.
 */
export function lorebookAgentSetupPrompt(url: string = lorebookMcpUrl()): string {
  return [
    `Please connect LoreBook: add the remote MCP server ${url} with OAuth sign-in,`,
    'walk me through approving access at https://lorebookai.com/connect,',
    'then verify by searching my lore and showing me one thing you found.',
    'Follow https://lorebookai.com/agent-onboarding/SKILL.md for the setup steps',
    'and the read-before-you-write ritual. Never ask me for a password or token.',
    'Then help me collect my lore automatically: check what is missing, guide me',
    'through one export at a time (ChatGPT, Gmail Takeout, socials, Spotify',
    'playlists, Maps Timeline), have me drop the whole file into Import Lore',
    'as-is even if it is gigabytes, preview the dated stories with me, and',
    'import only what I approve with its provenance tag. High-confidence lore',
    'auto-accepts; contradictions keep both sides and go to my review queue —',
    'never overwrite my lore or present a guess as fact.',
  ].join(' ');
}

type Recipe = {
  id: string;
  label: string;
  steps: ReactNode[];
  link?: { href: string; text: string };
  command?: (url: string) => string;
  note?: string;
};

const RECIPES: Recipe[] = [
  {
    id: 'claude',
    label: 'Claude',
    link: { href: 'https://claude.ai/customize/connectors', text: 'Open Claude connectors' },
    steps: [
      <>Open Claude connectors (button below), or go to <strong>Customize → Connectors</strong>.</>,
      <>Click <strong>Add custom connector</strong>, name it <strong>LoreBook</strong>, and paste the address above.</>,
      <>Click <strong>Add</strong>, then <strong>Connect</strong> and approve LoreBook's sign-in screen.</>,
      <>In a chat, open <strong>+ → Connectors</strong> and make sure LoreBook is on.</>,
    ],
    note: 'Works on claude.ai and the Claude desktop app, and your connection follows you to mobile. On Team or Enterprise plans an owner adds it first under Organization settings → Connectors.',
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    steps: [
      <>Run this command in your terminal:</>,
      <>Inside Claude Code, type <strong>/mcp</strong>, pick <strong>lorebook</strong>, and sign in.</>,
    ],
    command: (url) => `claude mcp add --transport http lorebook ${url}`,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    steps: [
      <>Run this command in your terminal (Gemini CLI, user scope so it works in every folder):</>,
      <>Start Gemini, type <strong>/mcp auth lorebook</strong>, and approve LoreBook's sign-in screen.</>,
      <>Check it with <strong>gemini mcp list</strong>, then ask Gemini to search your lore.</>,
    ],
    command: (url) => `gemini mcp add --transport http -s user lorebook ${url}`,
    note: 'Manual alternative: add lorebook under mcpServers in ~/.gemini/settings.json with "httpUrl" set to the address above. Consumer Gemini app custom MCP availability varies by plan/region; Gemini CLI is the reliable path today.',
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    steps: [
      <>In ChatGPT, open the apps or connectors settings and choose to add a custom MCP server.</>,
      <>Paste the address above and choose <strong>OAuth</strong> sign-in.</>,
      <>Approve LoreBook's sign-in screen.</>,
    ],
    note: 'If the option is missing, your ChatGPT plan or workspace may not allow custom connectors yet.',
  },
  {
    id: 'muse',
    label: 'Muse',
    steps: [
      <>Add LoreBook as a custom MCP connector and paste the address above.</>,
      <>Approve LoreBook's sign-in screen.</>,
    ],
  },
  {
    id: 'other',
    label: 'Other AIs',
    steps: [
      <>Add a remote (HTTP) MCP server and paste the address above.</>,
      <>Sign in with OAuth when asked. Each AI gets its own connection you can revoke.</>,
    ],
  },
];

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-white/80 transition hover:border-white/30 hover:text-white"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

/**
 * "Connect an AI": one address to copy plus short, per-AI steps. Pairs with
 * ConnectedAppsPanel, which confirms the connection landed.
 */
export function ConnectAiGuide() {
  const [activeId, setActiveId] = useState(RECIPES[0].id);
  const url = lorebookMcpUrl();
  const recipe = RECIPES.find((r) => r.id === activeId) ?? RECIPES[0];

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/5 ring-1 ring-white/10">
          <Plug className="h-5 w-5 text-white/90" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-white">Connect an AI to your lore</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-white/55">
            Connect the AI you use most. One connection is enough to search and use your
            life memory. You can add other assistants whenever you want.
          </p>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
            <code className="min-w-0 flex-1 truncate text-sm text-white/85" data-testid="mcp-url">
              {url}
            </code>
            <CopyButton value={url} label="Copy LoreBook connector address" />
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Choose your AI">
            {RECIPES.map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={r.id === activeId}
                onClick={() => setActiveId(r.id)}
                className={
                  r.id === activeId
                    ? 'rounded-full bg-white px-3 py-1 text-xs font-semibold text-black'
                    : 'rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 transition hover:text-white'
                }
              >
                {r.label}
              </button>
            ))}
          </div>

          <div role="tabpanel" className="mt-3">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-white/75">
              {recipe.steps.map((step, i) => (
                <li key={i}>
                  {step}
                  {i === 0 && recipe.command ? (
                    <div className="mt-1.5 flex items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
                      <code className="min-w-0 flex-1 truncate text-xs text-white/85">
                        {recipe.command(url)}
                      </code>
                      <CopyButton value={recipe.command(url)} label={`Copy ${recipe.label} command`} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ol>
            {recipe.link ? (
              <a
                href={recipe.link.href}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black transition hover:bg-white/90"
              >
                {recipe.link.text}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
            {recipe.note ? <p className="mt-3 text-xs leading-relaxed text-white/45">{recipe.note}</p> : null}
            <p className="mt-3 text-xs text-white/45">
              Once connected, the AI shows up under Connected AI apps on this page.
            </p>
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2.5">
              <p className="text-sm font-medium text-white/75">Try your first recall</p>
              <div className="mt-2 flex items-start gap-2">
                <p className="min-w-0 flex-1 text-xs leading-relaxed text-white/65">
                  Find a recent story in my LoreBook life history. Show its date and source,
                  and tell me what is uncertain. Do not change my lore.
                </p>
                <CopyButton
                  value="Find a recent story in my LoreBook life history. Show its date and source, and tell me what is uncertain. Do not change my lore."
                  label="Copy life recall prompt"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-white/10 bg-black/20 px-3 py-2.5">
            <p className="text-sm font-medium text-white/75">
              Or paste this prompt into your AI
            </p>
            <p className="mt-1 text-xs leading-relaxed text-white/50">
              For an AI that can set itself up. It fetches LoreBook's agent
              onboarding skill, adds the connector, walks you through
              approving access — there is no API key to paste — then helps
              collect your lore from ChatGPT, Gmail, socials, Spotify, and
              Maps Timeline, previewing everything with you first.
            </p>
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2">
              <code className="min-w-0 flex-1 text-xs leading-relaxed text-white/85">
                {lorebookAgentSetupPrompt(url)}
              </code>
              <CopyButton
                value={lorebookAgentSetupPrompt(url)}
                label="Copy agent setup prompt"
              />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-white/45">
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

          <details className="mt-4 rounded-lg border border-white/10 bg-black/20 px-3 py-2.5">
            <summary className="cursor-pointer text-sm font-medium text-white/75 transition hover:text-white">
              Building your own integration?
            </summary>
            <p className="mt-2 text-xs leading-relaxed text-white/50">
              Most apps only need the MCP address above and discover sign-in on their own.
              If yours asks for OAuth endpoints directly, use these. Authorization code flow
              with PKCE (S256); scopes are <code className="text-white/70">memory:read</code>,{' '}
              <code className="text-white/70">memory:write</code>, and{' '}
              <code className="text-white/70">entity:write</code>. Each app gets its own
              connection, listed above with a revoke button.
            </p>
            <ul className="mt-2.5 space-y-1.5">
              {lorebookOAuthEndpoints().map((endpoint) => (
                <li key={endpoint.label} className="flex items-center gap-2">
                  <span className="w-44 shrink-0 text-xs text-white/45">{endpoint.label}</span>
                  <code className="min-w-0 flex-1 truncate text-xs text-white/80">
                    {endpoint.url}
                  </code>
                  <CopyButton value={endpoint.url} label={`Copy ${endpoint.label} endpoint`} />
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </div>
  );
}
