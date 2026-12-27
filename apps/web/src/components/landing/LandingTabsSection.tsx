// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useEffect, useState, type ComponentType, type KeyboardEvent } from 'react';
import {
  AtSign,
  Briefcase,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  Instagram,
  Layers,
  MapPin,
  Music,
  ScrollText,
  Ticket,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react';

import { Wisp, type WispMood } from '../Wisp';
import { lorebookAgentSetupPrompt } from '../../features/integrations/ConnectAiGuide';
import { trackActivation, type ActivationTarget } from '../../lib/activationMetrics';

/**
 * Landing tabs redesign: one Wisp-guided explorer instead of a long scroll
 * of stacked sections. Each tab pairs a Wisp guide line (mood = real product
 * state) with a small interactive mini demo.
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
  mood: WispMood;
  wispLine: string;
  heading: string;
  intro: string;
}> = [
  {
    id: 'how',
    label: 'How it works',
    mood: 'idle',
    wispLine: 'Collect your lore, and I weave it into chapters — a biography you can read, and a self you can carry into every AI.',
    heading: 'Collect. Weave. Print. Carry.',
    intro:
      'The vision in one line: collect the lore your life already left, weave it into chapters, compile those chapters into a biography you can download and print, and carry yourself into every AI you connect. Each step below is labeled honestly — what exists today, and what is still proposal.',
  },
  {
    id: 'import',
    label: 'Import',
    mood: 'weaving',
    wispLine: 'Your life already left a trail. I preview everything with you before a single story is kept.',
    heading: 'Your life already left a trail',
    intro:
      'ChatGPT, Claude, Gmail/Yahoo, Instagram/Facebook/Threads/X/TikTok/YouTube, LinkedIn, Maps, Spotify, Mem, health, your own messages, taste, travel, and your event platforms — importers parse in your browser, show dated stories first, and file only what you approve, with provenance. Calendar, photos, notes, GitHub, and movie tickets (Fandango, AMC, Regal, Cinemark, Atom) are building, not live yet.',
  },
  {
    id: 'connected',
    label: 'Connected AIs',
    mood: 'ready',
    wispLine: 'Connect an AI and it meets the same you. Disconnect it and its access stops.',
    heading: 'Every AI you connect knows your story',
    intro:
      'One whole-life record, scoped per AI and approved by you on a consent screen. Read-only or read-and-write — your call, revocable anytime.',
  },
  {
    id: 'eras',
    label: 'Eras',
    mood: 'ready',
    wispLine: 'I weave stories, people, places, and playlists into chapters — in order.',
    heading: 'Chapters of your life, in order',
    intro:
      'Named eras sit on one timeline, so a connected AI answers “What chapters of my life do you know?” from your record, not from guesswork. When enough is woven, chapters compile into a biography — a person, an era, a relationship, or your whole arc — downloadable as a PDF.',
  },
  {
    id: 'trust',
    label: 'Trust',
    mood: 'idle',
    wispLine: 'Provenance kept, access logged, export never hostage. Check it yourself.',
    heading: 'Trust you can check, not just read',
    intro:
      'We do not claim SOC 2 or end-to-end encryption; we have neither, and saying so is part of the point. What you share with a connected AI is then covered by that AI’s privacy settings, and the app walks you through turning its training off.',
  },
  {
    id: 'pricing',
    label: 'Pricing',
    mood: 'idle',
    wispLine: 'Proposal only for now — no checkout, no caps invented. Pay after the magic, not before.',
    heading: 'Pay after the magic, not before',
    intro:
      'First import something real, connect one AI, and ask it “What chapters of my life do you know?” The pricing below is the planned founding offer, published so you can judge it before it exists. This page takes no payment today.',
  },
];

const TAB_IDS = TABS.map((t) => t.id);

function tabFromHash(): TabId {
  if (typeof window === 'undefined') return 'how';
  const hash = window.location.hash.replace('#', '') as TabId;
  return TAB_IDS.includes(hash) ? hash : 'how';
}

/* ------------------------------- mini demos ------------------------------ */

const HOW_STEPS = [
  {
    title: '1 · Collect your lore',
    body: 'Talk naturally, or import the trail you already left — chats, email, socials, playlists. No tags, templates, or forms; preview before anything is kept.',
    demo: '“Moved to the night shift so I could finish my degree. Jamie thinks I’m crazy, but the studio dream is still alive.”',
    demoLabel: 'Synthetic demo entry',
  },
  {
    title: '2 · Weave chapters',
    body: 'People, events, decisions, and recurring scenes are extracted and connected behind the scenes — with provenance, and contradictions flagged for your review, never silently overwritten.',
    demo: 'Wisp filed: era “Night Shift Degree” · person Jamie · turning point “studio dream” · source: your words, dated today.',
    demoLabel: 'What Wisp weaves',
  },
  {
    title: '3 · Print it, carry it',
    body: 'Compiled chapters become a readable biography in your library — download it as a PDF to print or keep offline. The same record carries into every AI you connect, so you stop re-explaining your own life. Honest limit: LoreBook gives you the PDF; it does not print or ship a physical book.',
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
  const current = HOW_STEPS[step];
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="How it works steps">
        {HOW_STEPS.map((s, i) => (
          <button
            key={s.title}
            type="button"
            aria-pressed={step === i}
            onClick={() => setStep(i)}
            className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
              step === i
                ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                : 'border-white/15 bg-white/[0.03] text-white/75 hover:bg-white/10 hover:text-white'
            }`}
          >
            {s.title}
          </button>
        ))}
      </div>
      <p className="mt-5 text-base leading-relaxed text-white/75">{current.body}</p>
      <figure className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-5">
        <figcaption className="text-xs font-mono uppercase tracking-widest text-amber-200/80">
          {current.demoLabel}
        </figcaption>
        <blockquote className="mt-2 text-sm leading-relaxed text-white/85">{current.demo}</blockquote>
      </figure>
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
      <div className="flex flex-wrap gap-2" role="group" aria-label="Import sources">
        {IMPORT_SOURCES.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={sourceId === s.id}
            onClick={() => setSourceId(s.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-medium transition ${
              sourceId === s.id
                ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                : 'border-white/15 bg-white/[0.03] text-white/75 hover:bg-white/10 hover:text-white'
            }`}
          >
            <s.icon className="h-4 w-4" aria-hidden="true" />
            {s.label}
          </button>
        ))}
      </div>
      <p className="mt-5 text-base leading-relaxed text-white/75">{source.body}</p>
      <div className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-5">
        <p className="text-xs font-mono uppercase tracking-widest text-amber-200/80">
          Synthetic preview — nothing imported in this demo
        </p>
        <ul className="mt-3 space-y-2">
          {source.preview.map((line) => (
            <li key={line} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/85">
              {line}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-white/50">{source.provenance}</p>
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Connected AIs demo">
        {DEMO_AIS.map((ai) => {
          const isOn = Boolean(connected[ai]);
          return (
            <div
              key={ai}
              className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-black/40 px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-white">{ai}</p>
                <p className="text-xs text-white/50">
                  {isOn ? 'Connected · read + write, audit-logged' : 'Not connected · no access'}
                </p>
              </div>
              <button
                type="button"
                aria-pressed={isOn}
                aria-label={`${isOn ? 'Disconnect' : 'Connect'} ${ai} (demo)`}
                onClick={() => setConnected((prev) => ({ ...prev, [ai]: !prev[ai] }))}
                className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm font-medium transition ${
                  isOn
                    ? 'border-white/20 bg-white/[0.03] text-white/80 hover:bg-white/10'
                    : 'border-amber-300/50 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25'
                }`}
              >
                {isOn ? 'Disconnect' : 'Connect'}
              </button>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-white/45">
        Synthetic demo — toggling here connects nothing. In the app, each AI gets its own
        revocable connection, approved by you; disconnecting stops its access.
      </p>

      <div className="mt-6 rounded-2xl border border-white/10 bg-black/40 p-5">
        <h3 className="text-base font-semibold text-white">Connect your AI in one prompt</h3>
        <p className="mt-1 text-sm leading-relaxed text-white/65">
          Paste this into an AI that can set itself up. It reads LoreBook’s agent docs, adds the
          connector, and walks you through approving access — no API key to paste.
        </p>
        <div className="mt-3 flex items-start gap-3">
          <code className="min-w-0 flex-1 text-sm leading-relaxed text-white/85">{prompt}</code>
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? 'Copied setup prompt' : 'Copy setup prompt'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-black transition hover:bg-white/90"
          >
            {copied ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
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
      <ol className="flex flex-col gap-2 sm:flex-row" aria-label="Synthetic eras in order">
        {DEMO_ERAS.map((e, i) => (
          <li key={e.name} className="flex-1">
            <button
              type="button"
              aria-pressed={eraIndex === i}
              onClick={() => setEraIndex(i)}
              className={`w-full rounded-2xl border px-4 py-3 text-left transition ${
                eraIndex === i
                  ? 'border-amber-300/60 bg-amber-400/15'
                  : 'border-white/15 bg-white/[0.03] hover:bg-white/10'
              }`}
            >
              <span className="block text-xs font-mono uppercase tracking-widest text-amber-200/80">
                {e.range}
              </span>
              <span className="mt-0.5 block text-sm font-semibold text-white">{e.name}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-5">
        <p className="text-xs font-mono uppercase tracking-widest text-amber-200/80">
          Synthetic chapter · {era.range}
        </p>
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

function TrustDemo() {
  return (
    <div>
      <div className="rounded-2xl border border-white/10 bg-black/40 p-5" aria-label="Synthetic audit log demo">
        <p className="text-xs font-mono uppercase tracking-widest text-emerald-300/90">
          Synthetic audit log — “Who touched your lore”
        </p>
        <ul className="mt-3 space-y-2 text-sm text-white/85">
          <li className="flex flex-wrap justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
            <span>Claude read your eras</span>
            <span className="text-white/45">get_eras · today</span>
          </li>
          <li className="flex flex-wrap justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
            <span>ChatGPT searched “studio launch”</span>
            <span className="text-white/45">search · yesterday</span>
          </li>
          <li className="flex flex-wrap justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
            <span>Gemini connection revoked by you</span>
            <span className="text-white/45">disconnect · last week</span>
          </li>
        </ul>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {TRUST_PROOF.map((item) => (
          <div key={item.title} className="rounded-2xl border border-white/10 bg-black/40 p-5">
            <item.icon className="mb-3 h-5 w-5 text-emerald-300" aria-hidden="true" />
            <h3 className="mb-1.5 font-semibold text-white">{item.title}</h3>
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
        {PLANS.map((plan) => (
          <div key={plan.name} className="flex flex-col rounded-2xl border border-white/10 bg-black/40 p-5">
            <h3 className="font-semibold text-white">{plan.name}</h3>
            <p className="mt-1 text-2xl font-bold text-white">{plan.price}</p>
            <ul className="mt-3 flex-1 space-y-2 text-sm leading-relaxed text-white/65">
              {plan.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <a
              href="/login"
              onClick={() =>
                trackActivation('activation_pricing_interest_clicked', { target: plan.target })
              }
              className="mt-4 inline-flex justify-center rounded-lg border border-white/15 bg-white/[0.03] px-4 py-2 text-sm font-medium text-white transition hover:bg-white/10"
            >
              Start free first
            </a>
          </div>
        ))}
      </div>
      <p className="mt-4 flex items-start gap-2 text-sm leading-relaxed text-white/60">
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
  const [activeId, setActiveId] = useState<TabId>(() => tabFromHash());
  const active = TABS.find((t) => t.id === activeId) ?? TABS[0];
  const Panel = PANELS[active.id];

  useEffect(() => {
    const onHash = () => setActiveId(tabFromHash());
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
    <section className="px-4 py-12 sm:px-6 sm:py-20 lg:px-8" aria-labelledby="landing-tabs-heading">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 text-center sm:mb-10">
          <p className="mb-3 text-xs font-mono uppercase tracking-widest text-primary/80">
            Wisp will show you around
          </p>
          <h2 id="landing-tabs-heading" className="text-3xl font-bold text-white sm:text-4xl md:text-5xl">
            One record. <span className="text-primary">Every AI.</span> Your call.
          </h2>
        </div>

        <ol className="mx-auto mb-8 grid max-w-4xl grid-cols-2 gap-3 text-left lg:grid-cols-4" aria-label="The LoreBook vision">
          {[
            ['Collect lore', 'Talk, or import chats, email, socials, playlists — preview first.'],
            ['Weave chapters', 'Stories, people, and places ordered into named eras.'],
            ['Print biography', 'Compile chapters into a book; download the PDF to print or keep.'],
            ['Carry yourself', 'The same self, readable by every AI you authorize.'],
          ].map(([title, body], i) => (
            <li key={title} className="rounded-2xl border border-white/10 bg-black/40 p-4">
              <p className="text-xs font-mono uppercase tracking-widest text-amber-200/80">
                {i + 1} · {title}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-white/65">{body}</p>
            </li>
          ))}
        </ol>

        <div
          role="tablist"
          aria-label="Explore LoreBook"
          className="flex gap-2 overflow-x-auto pb-2 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              id={`landing-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeId === tab.id}
              aria-controls={`landing-panel-${tab.id}`}
              tabIndex={activeId === tab.id ? 0 : -1}
              onClick={() => select(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`shrink-0 rounded-full border px-5 py-2.5 text-sm font-semibold transition ${
                activeId === tab.id
                  ? 'border-amber-300/60 bg-amber-400/15 text-amber-100'
                  : 'border-white/15 bg-white/[0.03] text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div
          id={`landing-panel-${active.id}`}
          role="tabpanel"
          aria-labelledby={`landing-tab-${active.id}`}
          className="mt-4 rounded-3xl border border-purple-400/20 bg-black/40 p-6 backdrop-blur-sm sm:p-10"
        >
          <div className="flex flex-col gap-6 sm:flex-row sm:gap-8">
            <div className="flex shrink-0 items-start gap-4 sm:w-56 sm:flex-col">
              <div className="rounded-full border border-amber-300/25 bg-amber-400/10 p-4">
                <Wisp mood={active.mood} labelled={false} className="h-16 w-16 sm:h-20 sm:w-20" />
              </div>
              <figure className="min-w-0">
                <figcaption className="text-xs font-mono uppercase tracking-widest text-amber-200/80">
                  Wisp, the Lorekeeper
                </figcaption>
                <blockquote className="mt-1 text-sm leading-relaxed text-white/75">
                  “{active.wispLine}”
                </blockquote>
              </figure>
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="text-2xl font-bold text-white sm:text-3xl">{active.heading}</h3>
              <p className="mt-2 max-w-3xl text-base leading-relaxed text-white/70">{active.intro}</p>
              <div className="mt-6">
                <Panel />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default LandingTabsSection;
