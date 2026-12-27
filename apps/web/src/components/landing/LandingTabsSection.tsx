// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import {
  AtSign,
  BookOpen,
  Briefcase,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  Gem,
  History,
  Inbox,
  Instagram,
  Layers,
  MapPin,
  Music,
  Plug,
  ScrollText,
  Ticket,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unplug,
  type LucideIcon,
} from 'lucide-react';

import { Wisp, WispEmoji, type WispMood } from '../Wisp';
import { lorebookAgentSetupPrompt } from '../../features/integrations/ConnectAiGuide';
import { trackActivation, type ActivationTarget } from '../../lib/activationMetrics';
import './LandingTabsSection.css';

/**
 * Landing tabs: one Wisp-guided explorer laid out like chapters of a book.
 * Each tab is a chapter in the rail; its panel is an open page with Wisp's
 * line at the top, a short intro, an interactive mini demo, and one honest
 * note at the foot of the page.
 *
 * Honesty rules: every demo is synthetic and labeled as such — nothing here
 * imports, connects, or charges. Pricing is a proposal only: no checkout,
 * and no usage caps are stated because none have been decided; caps will be
 * published before any checkout opens. Trust claims name surfaces that exist
 * today; no SOC 2 / end-to-end-encryption claims.
 */

type TabId = 'how' | 'import' | 'connected' | 'eras' | 'trust' | 'pricing';

const TABS: Array<{
  id: TabId;
  label: string;
  icon: LucideIcon;
  chapter: string;
  mood: WispMood;
  wispLine: string;
  heading: string;
  intro: string;
}> = [
  {
    id: 'how',
    label: 'How it works',
    icon: Sparkles,
    chapter: 'Chapter I',
    mood: 'idle',
    wispLine: 'Collect your lore, and I weave it into chapters — a biography you can read, and a self you can carry into every AI.',
    heading: 'Collect. Weave. Print. Carry.',
    intro: 'Four steps from the trail your life already left to a self every AI can read.',
  },
  {
    id: 'import',
    label: 'Import',
    icon: Inbox,
    chapter: 'Chapter II',
    mood: 'weaving',
    wispLine: 'Your life already left a trail. I preview everything with you before a single story is kept.',
    heading: 'Your life already left a trail',
    intro: 'Importers parse in your browser, show dated stories first, and file only what you approve — with provenance.',
  },
  {
    id: 'connected',
    label: 'Connected AIs',
    icon: Plug,
    chapter: 'Chapter III',
    mood: 'ready',
    wispLine: 'Connect an AI and it meets the same you. Disconnect it and its access stops.',
    heading: 'Every AI you connect knows your story',
    intro: 'One whole-life record, scoped per AI and approved by you. Read-only or read-and-write, revocable anytime.',
  },
  {
    id: 'eras',
    label: 'Eras',
    icon: History,
    chapter: 'Chapter IV',
    mood: 'ready',
    wispLine: 'I weave stories, people, places, and playlists into chapters — in order.',
    heading: 'Chapters of your life, in order',
    intro: 'Named eras sit on one timeline. When enough is woven, they compile into a biography you can download as a PDF.',
  },
  {
    id: 'trust',
    label: 'Trust',
    icon: ShieldCheck,
    chapter: 'Chapter V',
    mood: 'idle',
    wispLine: 'Provenance kept, access logged, export never hostage. Check it yourself.',
    heading: 'Trust you can check, not just read',
    intro: 'Every read and write is logged, every connection is revocable, and your export is always one click away.',
  },
  {
    id: 'pricing',
    label: 'Pricing',
    icon: Gem,
    chapter: 'Chapter VI',
    mood: 'idle',
    wispLine: 'Proposal only for now — no checkout, no caps invented. Pay after the magic, not before.',
    heading: 'Pay after the magic, not before',
    intro: 'Import something real, connect one AI, and ask it “What chapters of my life do you know?” Then decide.',
  },
];

/** The one honest note at the foot of each page. */
const HONEST_NOTES: Record<TabId, ReactNode> = {
  how: 'Each step is labeled honestly: what exists today, and what is still proposal.',
  import: 'The Claude importer is new and not yet tested against a real export; preview carefully.',
  connected:
    'What you share with a connected AI is then covered by that AI’s privacy settings; the app walks you through turning its training off.',
  eras: 'Biographies are compiled from what you have woven so far; nothing is invented to fill a chapter.',
  trust: 'We do not claim SOC 2 or end-to-end encryption; we have neither, and saying so is part of the point.',
  pricing: 'The pricing below is the planned founding offer, published so you can judge it before it exists. This page takes no payment today.',
};

const TAB_IDS = TABS.map((t) => t.id);

function tabFromHash(): TabId | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash.replace('#', '') as TabId;
  return TAB_IDS.includes(hash) ? hash : null;
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : true;
}

function DemoLabel({ children, tone = 'amber' }: { children: ReactNode; tone?: 'amber' | 'emerald' }) {
  return (
    <p
      className={`text-[11px] font-mono uppercase tracking-[0.2em] ${
        tone === 'emerald' ? 'text-emerald-300/90' : 'text-amber-200/80'
      }`}
    >
      {children}
    </p>
  );
}

function Chip({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition ${
        active
          ? 'border-amber-300/60 bg-amber-400/15 text-amber-100 shadow-[0_0_18px_-6px_rgba(245,197,66,0.6)]'
          : 'border-white/15 bg-white/[0.03] text-white/75 hover:border-white/30 hover:bg-white/10 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

/* ------------------------------- mini demos ------------------------------ */

const HOW_STEPS = [
  {
    title: 'Collect your lore',
    icon: Inbox,
    body: 'Talk naturally, or import the trail you already left — chats, email, socials, playlists. No tags, templates, or forms; preview before anything is kept.',
    demo: '“Moved to the night shift so I could finish my degree. Jamie thinks I’m crazy, but the studio dream is still alive.”',
    demoLabel: 'Synthetic demo entry',
  },
  {
    title: 'Weave chapters',
    icon: Layers,
    body: 'People, events, decisions, and recurring scenes are extracted and connected behind the scenes — with provenance, and contradictions flagged for your review, never silently overwritten.',
    demo: 'Wisp filed: era “Night Shift Degree” · person Jamie · turning point “studio dream” · source: your words, dated today.',
    demoLabel: 'What Wisp weaves',
  },
  {
    title: 'Print biography',
    icon: BookOpen,
    body: 'Compiled chapters become a readable biography in your library — download it as a PDF to print or keep offline. Honest limit: LoreBook gives you the PDF; it does not print or ship a physical book.',
    demo: 'Night Shift Degree · 2019–2022 — “The studio dream survived every 3 a.m. shift. Jamie called it crazy; the record calls it the turning point.”',
    demoLabel: 'A page of your biography',
  },
  {
    title: 'Carry yourself',
    icon: Plug,
    body: 'The same record carries into every AI you connect, so you stop re-explaining your own life.',
    demo: 'You ask a new AI: “What chapters of my life do you know?” It answers from your eras — Garage Band Years, Night Shift Degree, Studio Launch.',
    demoLabel: 'The magic moment',
  },
  {
    id: 'ticketmaster',
    icon: Ticket,
    label: 'Events',
    body: 'Built: paste/email import for Ticketmaster, Eventbrite, Meetup, Luma, DICE, Partiful, Posh, Plots, movie tickets (Fandango, AMC, Regal, Cinemark, Atom), and event flyers (attach image, OCR first) — past shows and upcoming tickets/RSVPs become dated chapters, preview first. Building: daily Luma iCal + Partiful ICS snapshot sync. No platform offers a consumer my-tickets API (Ticketmaster Discovery is enrichment only; Eventbrite/Meetup are organizer/Pro), so the rest is honest fallback — confirmation emails and paste, never fake native sync. Credentials and secret feed URLs are never typed into lore. Order numbers, barcodes, and prices never become lore.',
    preview: ['2019 · First headline show, Hollywood Palladium', '2027 · Upcoming stadium show (tickets held)'],
    provenance: 'import:ticketmaster · import:eventbrite · import:meetup · guided sign-in, manual fallback',
  },
] as const;

function HowDemo() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(() => !prefersReducedMotion());
  const current = HOW_STEPS[step];

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(() => setStep((s) => (s + 1) % HOW_STEPS.length), 5200);
    return () => window.clearInterval(timer);
  }, [auto]);

  const pick = (i: number) => {
    setAuto(false);
    setStep(i);
  };

  return (
    <div>
      <ol className="lb-journey grid grid-cols-2 gap-3 sm:grid-cols-4" role="group" aria-label="How it works steps">
        {HOW_STEPS.map((s, i) => {
          const done = i < step;
          const on = i === step;
          return (
            <li key={s.title} className="relative">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => pick(i)}
                className={`group flex w-full flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                  on
                    ? 'border-amber-300/60 bg-amber-400/[0.12] shadow-[0_0_30px_-10px_rgba(245,197,66,0.55)]'
                    : done
                      ? 'border-purple-300/30 bg-purple-500/10'
                      : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]'
                }`}
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full border ${
                    on ? 'border-amber-300/60 bg-amber-400/20 text-amber-100' : 'border-white/15 bg-black/40 text-purple-200'
                  }`}
                >
                  <s.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-white/45">Step {i + 1}</span>
                <span className="text-sm font-semibold text-white">{s.title}</span>
              </button>
              {on && auto && <span className="lb-journey-timer" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
      <div key={step} className="lb-page-in mt-5 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <p className="text-base leading-relaxed text-white/75">{current.body}</p>
        <figure className="rounded-2xl border border-white/10 bg-black/45 p-5">
          <figcaption>
            <DemoLabel>{current.demoLabel}</DemoLabel>
          </figcaption>
          <blockquote className="mt-2 font-serif text-[15px] leading-relaxed text-white/90">{current.demo}</blockquote>
        </figure>
      </div>
    </div>
  );
}

const IMPORT_SOURCES = [
  {
    id: 'chatgpt',
    icon: FileText,
    label: 'ChatGPT / Gmail',
    body: 'Drop the whole export as-is, even if it is gigabytes. Chat history clusters into dated stories; email is headers only — bodies never leave your browser, codes and resets dropped.',
    preview: ['2021 · School-and-work years (214 conversations)', '2023 · Studio launch planning (96 conversations)'],
    provenance: 'import:chatgpt · preview before anything is filed',
  },
  {
    id: 'claude',
    icon: FileText,
    label: 'Claude',
    body: 'Drop the Claude export .zip as-is: only conversations.json is read in your browser, only your own (human) messages become lore, assistant replies and secrets dropped. Honest note: this importer is new and not yet tested against a real Claude export — preview carefully before importing.',
    preview: ['2024 · Robot prototype years (human messages only)', '2025 · Studio launch planning (human messages only)'],
    provenance: 'import:claude · format untested against a real export yet',
  },
  {
    id: 'social',
    icon: Instagram,
    label: 'Socials',
    body: 'Instagram, Facebook, Threads, X: your own posts and reels become dated stories. No DMs, no comments, no follower lists — just what you chose to publish.',
    preview: ['2019 · First headline show (own posts)', '2024 · Album announcement arc (own posts)'],
    provenance: 'import:social · own posts only',
  },
  {
    id: 'linkedin',
    icon: Briefcase,
    label: 'LinkedIn',
    body: 'Your career chapter: roles, schools, and milestones anchor the work side of your timeline. You export it yourself; no password is ever typed into LoreBook.',
    preview: ['2018–2022 · Night-shift technician, degree in progress', '2023 · Founded a small studio'],
    provenance: 'import:linkedin · your export, parsed in-browser',
  },
  {
    id: 'maps',
    icon: MapPin,
    label: 'Maps places',
    body: 'Opt-in Timeline export: places you actually went attach to the eras they belong to. Places only — no live tracking, no home address, no coordinates in your lore.',
    preview: ['2019 · Observatory, Hollywood Palladium (tagged venues)', '2022 · Guanajuato, Uluwatu (trip places)'],
    provenance: 'import:google-maps-timeline · places only',
  },
  {
    id: 'spotify',
    icon: Music,
    label: 'Playlists',
    body: 'The playlists you created — only yours, never followed or editorial ones — carry date ranges that name the era you were living in.',
    preview: ['2016–2018 · “Garage Band Years” playlist chapter', '2023–now · “Studio Launch” playlist chapter'],
    provenance: 'import:spotify-playlist · only playlists you created',
  },
  {
    id: 'own-content',
    icon: Instagram,
    label: 'X / TikTok / YouTube',
    body: 'Your own posts, videos, and uploads become dated stories — captions and transcripts where your export has them. Retweets, liked videos, DMs, comments, followers, and watch/search history are never read here. New importers, not yet tested against real exports — preview carefully.',
    preview: ['2023 · First devlog series (own uploads)', '2025 · Album rollout posts (own posts)'],
    provenance: 'import:x · import:tiktok · import:youtube-own · own content only',
  },
  {
    id: 'health-messages-travel',
    icon: Layers,
    label: 'Health · Messages · Travel',
    body: 'Health becomes aggregate era chapters only — workout counts by year, never weight, heart rate, sleep, or labs. WhatsApp/Discord/Messenger/iMessage import your own messages only; other people are never quoted. TripIt/Airbnb/airline receipts become destination-and-dates chapters, never codes, seats, or prices. New importers — preview carefully.',
    preview: ['2024 · 112 workouts, mostly running (aggregate only)', '2025 · Guanajuato, 6 days (travel chapter)'],
    provenance: 'import:apple-health · import:whatsapp · import:travel · aggregates and own words only',
  },
  {
    id: 'mem',
    icon: Layers,
    label: 'Mem notes',
    body: 'Coming from Mem? It closes January 15, 2027. Drop the .zip of Markdown notes (or a single note) into Import Lore as-is: each note becomes a dated story, previewed first, duplicates merged.',
    preview: ['2020 · “Why I keep a journal” (Mem note)', '2022 · “People who shaped the studio” (Mem note)'],
    provenance: 'import:mem · export while you still can',
  },
] as const;

function ImportDemo() {
  const [sourceId, setSourceId] = useState<(typeof IMPORT_SOURCES)[number]['id']>('chatgpt');
  const source = IMPORT_SOURCES.find((s) => s.id === sourceId) ?? IMPORT_SOURCES[0];
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Import sources">
        {IMPORT_SOURCES.map((s) => {
          const on = sourceId === s.id;
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={on}
              onClick={() => setSourceId(s.id)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition ${
                on
                  ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                  : 'border-white/10 bg-white/[0.03] text-white/75 hover:border-white/25 hover:bg-white/10 hover:text-white'
              }`}
            >
              <s.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {s.label}
            </button>
          );
        })}
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <p className="text-base leading-relaxed text-white/75">{source.body}</p>
        <div className="rounded-2xl border border-white/10 bg-black/45 p-5">
          <DemoLabel>Synthetic preview — nothing imported in this demo</DemoLabel>
          <ul key={source.id} className="mt-3 space-y-2">
            {source.preview.map((line, i) => (
              <li
                key={line}
                className="lb-story-in flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white/85"
                style={{ animationDelay: `${i * 220}ms` }}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-300 shadow-[0_0_10px_rgba(245,197,66,0.8)]" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-3 inline-flex rounded-full border border-purple-300/20 bg-purple-500/10 px-3 py-1 font-mono text-[11px] text-purple-100/80">
            {source.provenance}
          </p>
        </div>
      </div>
      <p className="mt-4 flex items-start gap-2 text-sm leading-relaxed text-white/60">
        <AtSign className="mt-0.5 h-4 w-4 shrink-0 text-purple-300" aria-hidden="true" />
        Handles belong to people: attach social accounts to the characters in your lore, so
        @someone in a post resolves to the actual person — never guessed from a similar name.
      </p>
    </div>
  );
}

const DEMO_AIS = ['Claude', 'ChatGPT', 'Gemini', 'Muse'] as const;

function ConnectedDemo() {
  const [connected, setConnected] = useState<Record<string, boolean>>({ Claude: true });
  const [copied, setCopied] = useState(false);
  const prompt = lorebookAgentSetupPrompt();
  const count = DEMO_AIS.filter((ai) => connected[ai]).length;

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
    <div>
      <div className="mb-3 flex items-center justify-between">
        <DemoLabel>Synthetic demo · {count} of {DEMO_AIS.length} connected</DemoLabel>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Connected AIs demo">
        {DEMO_AIS.map((ai) => {
          const isOn = Boolean(connected[ai]);
          return (
            <div
              key={ai}
              className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition ${
                isOn ? 'border-purple-300/35 bg-purple-500/[0.12]' : 'border-white/10 bg-black/40'
              }`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full border text-sm font-bold ${
                    isOn ? 'border-purple-300/50 bg-purple-400/20 text-white' : 'border-white/15 bg-white/[0.03] text-white/50'
                  }`}
                  aria-hidden="true"
                >
                  {ai[0]}
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">{ai}</p>
                  <p className="text-xs text-white/50">
                    {isOn ? 'Connected · read + write, audit-logged' : 'Not connected · no access'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isOn}
                aria-label={`${isOn ? 'Disconnect' : 'Connect'} ${ai} (demo)`}
                onClick={() => setConnected((prev) => ({ ...prev, [ai]: !prev[ai] }))}
                className={`relative h-7 w-12 shrink-0 rounded-full border transition ${
                  isOn ? 'border-amber-300/60 bg-amber-400/40' : 'border-white/20 bg-white/10'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${isOn ? 'left-6' : 'left-0.5'}`}
                />
              </button>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-white/45">
        Synthetic demo — toggling here connects nothing. In the app, each AI gets its own
        revocable connection, approved by you; disconnecting stops its access.
      </p>

      <div className="mt-6 rounded-2xl border border-amber-300/20 bg-gradient-to-br from-amber-400/[0.07] to-purple-500/[0.07] p-5">
        <h3 className="text-base font-semibold text-white">Connect your AI in one prompt</h3>
        <p className="mt-1 text-sm leading-relaxed text-white/65">
          Paste this into an AI that can set itself up. It reads LoreBook’s agent docs, adds the
          connector, and walks you through approving access — no API key to paste.
        </p>
        <div className="mt-3 flex items-start gap-3 rounded-xl border border-white/10 bg-black/50 p-3">
          <code className="min-w-0 flex-1 text-sm leading-relaxed text-white/85">{prompt}</code>
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? 'Copied setup prompt' : 'Copy setup prompt'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black transition hover:bg-white/90"
          >
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-white/45">
          Agent-readable docs:{' '}
          <a href="/llms.txt" target="_blank" rel="noreferrer" className="text-white/70 underline decoration-white/30 underline-offset-2 hover:text-white">
            llms.txt
          </a>
          {' · '}
          <a href="/llms-full.txt" target="_blank" rel="noreferrer" className="text-white/70 underline decoration-white/30 underline-offset-2 hover:text-white">
            llms-full.txt
          </a>
          {' · '}
          <a href="/agent-onboarding/SKILL.md" target="_blank" rel="noreferrer" className="text-white/70 underline decoration-white/30 underline-offset-2 hover:text-white">
            agent-onboarding/SKILL.md
          </a>
        </p>
      </div>
    </div>
  );
}

const DEMO_ERAS = [
  {
    name: 'Garage Band Years',
    range: '2016–2018',
    stories: ['First headline show with Jamie', 'Playlist chapter “Garage Band Years” begins', 'Observatory nights, tagged venues'],
  },
  {
    name: 'Night Shift Degree',
    range: '2019–2022',
    stories: ['Night-shift technician, degree in progress', 'Career chapter anchors the work arc', 'Trip places: Guanajuato, Uluwatu'],
  },
  {
    name: 'Studio Launch',
    range: '2023–now',
    stories: ['Founded a small studio', 'Album announcement arc, own posts', 'Playlist chapter “Studio Launch” — current era'],
  },
] as const;

function ErasDemo() {
  const [eraIndex, setEraIndex] = useState(2);
  const era = DEMO_ERAS[eraIndex];
  return (
    <div>
      <div className="relative">
        <div className="lb-timeline-line absolute left-0 right-0 top-[22px] hidden h-px sm:block" aria-hidden="true" />
        <ol className="relative flex flex-col gap-2 sm:flex-row sm:gap-4" aria-label="Synthetic eras in order">
          {DEMO_ERAS.map((e, i) => {
            const on = eraIndex === i;
            return (
              <li key={e.name} className="flex-1">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setEraIndex(i)}
                  className="group flex w-full items-center gap-3 text-left sm:flex-col sm:items-start"
                >
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 transition ${
                      on
                        ? 'border-amber-300 bg-amber-400/25 shadow-[0_0_24px_rgba(245,197,66,0.55)]'
                        : 'border-purple-300/40 bg-[#12091f] group-hover:border-purple-200'
                    }`}
                    aria-hidden="true"
                  >
                    <span className={`h-2.5 w-2.5 rounded-full ${on ? 'bg-amber-200' : 'bg-purple-300/60'}`} />
                  </span>
                  <span>
                    <span className="block text-xs font-mono uppercase tracking-widest text-amber-200/80">{e.range}</span>
                    <span className={`mt-0.5 block text-sm font-semibold ${on ? 'text-white' : 'text-white/70'}`}>{e.name}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      <div key={era.name} className="lb-page-in lb-parchment mt-6 rounded-2xl p-5 sm:p-6">
        <DemoLabel>Synthetic chapter · {era.range}</DemoLabel>
        <h4 className="mt-1 font-serif text-xl font-semibold text-white">{era.name}</h4>
        <ul className="mt-3 space-y-2">
          {era.stories.map((story) => (
            <li key={story} className="text-sm leading-relaxed text-white/85">
              — {story}
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-white/10 pt-3 text-sm text-white/60">
          Ask any connected AI: <em>“What chapters of my life do you know?”</em> People, places,
          projects, and recurring scenes carry forward inside each era — named, not anonymous,
          with history attached.
        </p>
      </div>
    </div>
  );
}

const TRUST_PROOF = [
  {
    icon: ScrollText,
    title: 'Who touched your lore',
    body: 'The audit log shows which AI read or wrote your lore, what it did, and when.',
  },
  {
    icon: Unplug,
    title: 'Disconnect stops access',
    body: 'Each AI has its own revocable connection. Disconnect it and its access stops.',
  },
  {
    icon: Download,
    title: 'Export is never hostage',
    body: 'Export your lore from Account → Memory & data whenever you want, paid or not.',
  },
  {
    icon: Trash2,
    title: 'Delete means delete here',
    body: 'Deleting lore removes it from LoreBook. Honest limit: it cannot delete copies already shared with a connected AI.',
  },
  {
    icon: Eye,
    title: 'Preview before import',
    body: 'Importers parse in your browser and show dated stories before anything is filed.',
  },
  {
    icon: FileText,
    title: 'Provenance on every entry',
    body: 'Stories carry source and real date. Your corrections outrank every import.',
  },
] as const;

const PROOF_LINKS: Array<{ label: string; href: string; target: ActivationTarget }> = [
  { label: 'Privacy policy', href: '/privacy-policy', target: 'privacy_policy' },
  { label: 'Terms', href: '/terms', target: 'terms' },
  { label: 'Agent reference (llms.txt)', href: '/llms.txt', target: 'llms_txt' },
  { label: 'Open-source repo', href: 'https://github.com/abelxmendoza/Lore-Book', target: 'github' },
  { label: 'Try the demo', href: '/demo', target: 'demo' },
];

const AUDIT_LOG = [
  ['Claude read your eras', 'get_eras · today'],
  ['ChatGPT searched “studio launch”', 'search · yesterday'],
  ['Gemini connection revoked by you', 'disconnect · last week'],
] as const;

function TrustDemo() {
  return (
    <div>
      <div className="overflow-hidden rounded-2xl border border-emerald-300/20 bg-black/60" aria-label="Synthetic audit log demo">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
          <DemoLabel tone="emerald">Synthetic audit log · recent access</DemoLabel>
          <span className="lb-live-dot h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
        </div>
        <ul className="divide-y divide-white/5 font-mono text-sm text-white/85">
          {AUDIT_LOG.map(([what, when], i) => (
            <li
              key={what}
              className="lb-story-in flex flex-wrap justify-between gap-2 px-5 py-3"
              style={{ animationDelay: `${i * 260}ms` }}
            >
              <span>{what}</span>
              <span className="text-white/45">{when}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TRUST_PROOF.map((item) => (
          <div key={item.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-emerald-300/30">
            <item.icon className="mb-2.5 h-5 w-5 text-emerald-300" aria-hidden="true" />
            <h3 className="mb-1 font-semibold text-white">{item.title}</h3>
            <p className="text-sm leading-relaxed text-white/65">{item.body}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-white/50">Check it yourself:</span>
        {PROOF_LINKS.map((link) => (
          <a
            key={link.target}
            href={link.href}
            onClick={() => trackActivation('activation_trust_proof_clicked', { target: link.target })}
            className="rounded-full border border-white/15 bg-white/[0.03] px-3 py-1 text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            {link.label}
          </a>
        ))}
      </div>
    </div>
  );
}

const PLANS = [
  {
    name: 'Lorekeeper Starter',
    price: 'Free',
    target: 'free' as ActivationTarget,
    points: [
      'Import preview and your first eras',
      'Connect an AI and ask what chapters it knows',
      'Export, delete, and disconnect — always',
    ],
  },
  {
    name: 'Founding Lorekeeper',
    price: '$79/yr or $10/mo',
    target: 'founding' as ActivationTarget,
    points: [
      'Proposal for the first 100 paying users, price locked while subscribed',
      'For people who felt the magic and want more of it',
      'Usage caps are not decided yet — they will be published before checkout opens',
    ],
  },
  {
    name: 'Pro (later)',
    price: 'Price not set',
    target: 'pro' as ActivationTarget,
    points: [
      'Only after founding users prove the value',
      'Advanced review and truth tools',
      'No price or caps promised today',
    ],
  },
] as const;

function PricingDemo() {
  return (
    <div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {PLANS.map((plan) => {
          const featured = plan.target === 'founding';
          return (
            <div
              key={plan.name}
              className={`relative flex flex-col rounded-2xl border p-5 ${
                featured
                  ? 'border-amber-300/50 bg-gradient-to-b from-amber-400/[0.12] to-purple-500/[0.08] shadow-[0_0_40px_-14px_rgba(245,197,66,0.6)] md:-translate-y-2'
                  : 'border-white/10 bg-black/40'
              }`}
            >
              {featured && (
                <span className="absolute -top-3 left-5 rounded-full border border-amber-300/50 bg-[#1a1026] px-3 py-0.5 text-[11px] font-mono uppercase tracking-widest text-amber-200">
                  Founding offer · proposal
                </span>
              )}
              <h3 className="font-semibold text-white">{plan.name}</h3>
              <p className="mt-1 text-2xl font-bold text-white">{plan.price}</p>
              <ul className="mt-3 flex-1 space-y-2 text-sm leading-relaxed text-white/65">
                {plan.points.map((point) => (
                  <li key={point} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-amber-300/80" aria-hidden="true" />
                    {point}
                  </li>
                ))}
              </ul>
              <a
                href="/login"
                onClick={() => trackActivation('activation_pricing_interest_clicked', { target: plan.target })}
                className={`mt-4 inline-flex justify-center rounded-lg px-4 py-2 text-sm font-medium transition ${
                  featured
                    ? 'bg-gradient-to-r from-purple-500 to-pink-500 text-white hover:from-purple-600 hover:to-pink-600'
                    : 'border border-white/15 bg-white/[0.03] text-white hover:bg-white/10'
                }`}
              >
                Start free first
              </a>
            </div>
          );
        })}
      </div>
      <p className="mt-5 flex items-start gap-2 text-sm leading-relaxed text-white/60">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
        Proposal only: no checkout exists on this page, and no usage caps have been invented to
        fill the cards. If payment ever lapses, your lore does not — export, delete, and
        disconnect stay available, and canceling a subscription never deletes your account.
      </p>
    </div>
  );
}

const PANELS: Record<TabId, ComponentType> = {
  how: HowDemo,
  import: ImportDemo,
  connected: ConnectedDemo,
  eras: ErasDemo,
  trust: TrustDemo,
  pricing: PricingDemo,
};

/* --------------------------------- section -------------------------------- */

export function LandingTabsSection() {
  const [activeId, setActiveId] = useState<TabId>(() => tabFromHash() ?? 'how');
  const sectionRef = useRef<HTMLElement>(null);
  const active = TABS.find((t) => t.id === activeId) ?? TABS[0];
  const activeIndex = TABS.indexOf(active);
  const Panel = PANELS[active.id];

  useEffect(() => {
    // The hero's step strip links here (#import, #eras, …): open that chapter and bring it into view.
    const onHash = () => {
      const id = tabFromHash();
      if (!id) return;
      setActiveId(id);
      sectionRef.current?.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const select = (id: TabId) => {
    setActiveId(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(index + delta + TABS.length) % TABS.length];
    select(next.id);
    document.getElementById(`landing-tab-${next.id}`)?.focus();
  };

  return (
    <section
      ref={sectionRef}
      id="explore"
      className="relative scroll-mt-20 px-4 py-14 sm:px-6 sm:py-24 lg:px-8"
      aria-labelledby="landing-tabs-heading"
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(139,92,246,0.18),transparent_60%)]" aria-hidden="true" />
      <div className="relative mx-auto max-w-6xl">
        <div className="mb-10 text-center">
          <p className="mb-3 text-xs font-mono uppercase tracking-[0.3em] text-primary/80"><WispEmoji /> Wisp will show you around</p>
          <h2 id="landing-tabs-heading" className="text-3xl font-bold text-white sm:text-4xl md:text-5xl">
            One record. <span className="text-primary">Every AI.</span> Your call.
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-base text-white/60">
            Six short chapters. Every demo here is synthetic: nothing imports, connects, or charges.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Explore LoreBook"
          className="lb-tab-rail mx-auto flex max-w-5xl gap-2 overflow-x-auto p-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((tab, index) => {
            const on = activeId === tab.id;
            return (
              <button
                key={tab.id}
                id={`landing-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={`landing-panel-${tab.id}`}
                tabIndex={on ? 0 : -1}
                onClick={() => select(tab.id)}
                onKeyDown={(event) => onKeyDown(event, index)}
                className={`flex min-w-[8.5rem] flex-1 shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left transition ${
                  on
                    ? 'bg-gradient-to-br from-amber-400/20 to-purple-500/20 text-amber-50 ring-1 ring-amber-300/50'
                    : 'text-white/65 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <tab.icon className={`h-4 w-4 shrink-0 ${on ? 'text-amber-200' : 'text-purple-300/70'}`} aria-hidden="true" />
                <span className="text-sm font-semibold">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div
          id={`landing-panel-${active.id}`}
          role="tabpanel"
          aria-labelledby={`landing-tab-${active.id}`}
          className="lb-book-page relative mt-5 overflow-hidden rounded-[28px] p-6 sm:p-10"
        >
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-6">
            <div className="lb-wisp-stage shrink-0 self-start">
              <Wisp mood={active.mood} labelled={false} className="h-20 w-20 sm:h-24 sm:w-24" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-mono uppercase tracking-[0.3em] text-amber-200/70">
                {active.chapter} · {activeIndex + 1} of {TABS.length}
              </p>
              <h3 className="mt-1 text-2xl font-bold text-white sm:text-3xl">{active.heading}</h3>
              <figure className="lb-speech mt-3 max-w-3xl rounded-2xl rounded-tl-sm px-4 py-3">
                <figcaption className="text-[11px] font-mono uppercase tracking-[0.2em] text-amber-200/80">
                  Wisp, the Lorekeeper
                </figcaption>
                <blockquote className="mt-0.5 text-sm leading-relaxed text-white/85">“{active.wispLine}”</blockquote>
              </figure>
            </div>
          </div>

          <p className="mt-6 max-w-3xl text-base leading-relaxed text-white/70">{active.intro}</p>

          <div key={active.id} className="lb-page-in mt-6">
            <Panel />
          </div>

          <p className="mt-8 flex items-start gap-2 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/55">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300/80" aria-hidden="true" />
            <span>
              <span className="font-semibold text-white/75">Honest note: </span>
              {HONEST_NOTES[active.id]}
            </span>
          </p>
        </div>
      </div>
    </section>
  );
}

export default LandingTabsSection;
