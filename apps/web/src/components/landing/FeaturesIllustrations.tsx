// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { Wisp, type WispMood } from '../Wisp';
import './FeaturesIllustrations.css';

/**
 * Illustrated scenes for the public /features page.
 *
 * Every major section gets a picture, not just an icon: Wisp (the canonical
 * component — never redrawn) inside a small synthetic scene built from
 * SVG/CSS: timeline bands, a character web, an open biography spread, an
 * importer funnel, a confirm queue, a privacy vault, and so on.
 *
 * Honesty rules: names/dates are synthetic, panels are illustrative mock
 * scenes (labelled as such), and nothing here claims to be a screenshot of
 * the live app. Motion is decorative only and stops under
 * prefers-reduced-motion (see FeaturesIllustrations.css).
 */
export type FeatureSceneKind =
  | 'hero'
  | 'talk'
  | 'extract'
  | 'carry'
  | 'history'
  | 'romance'
  | 'timeline'
  | 'knowledge'
  | 'dating'
  | 'eras'
  | 'importers'
  | 'biography'
  | 'twin'
  | 'companions'
  | 'characterWeb'
  | 'integrations'
  | 'events'
  | 'privacy'
  | 'confirm'
  | 'cta';

const SCENE_LABEL: Record<FeatureSceneKind, string> = {
  hero: 'Illustration: Wisp weaving chats, photos, music and places into an open LoreBook beside the product trailer artwork',
  talk: 'Illustration: a journal entry and voice note flowing toward Wisp',
  extract: 'Illustration: people, places and feelings being pulled out of a story into labelled threads',
  carry: 'Illustration: a golden thread carrying past chapters into a new conversation',
  history: 'Illustration: Wisp reading a stack of dated chapters about a synthetic person named Jordan',
  romance: 'Illustration: two character cards connected by a closeness line that rises and dips over time',
  timeline: 'Illustration: a life timeline divided into named eras with a golden thread running through it',
  knowledge: 'Illustration: a belief card with a confidence meter and receipt threads leading back to evidence',
  dating: 'Illustration: a relationship pattern chart with dated moments and a drift arrow',
  eras: 'Illustration: nested era, arc and chapter bands stacked like geological layers',
  importers: 'Illustration: chat, email, music and event exports previewed before flowing into the LoreBook',
  biography: 'Illustration: an open biography book spread with chapter pages and a golden bookmark thread',
  twin: 'Illustration: a dashed future ghost outline behind consent locks, labelled as a future roadmap',
  companions: 'Illustration: Wisp at the center of six companion role cards',
  characterWeb: 'Illustration: a web of synthetic character cards connected to each other and to places',
  integrations: 'Illustration: connected AI and life-source cards orbiting Wisp in a constellation',
  events: 'Illustration: concert tickets and a flyer becoming a dated chapter card',
  privacy: 'Illustration: a glowing vault holding a book, with export and delete keys beside it',
  confirm: 'Illustration: Wisp presenting confirm cards so the owner approves what becomes canon',
  cta: 'Illustration: Wisp ready above an open book, golden thread leading toward a new chapter',
};

const MOOD: Partial<Record<FeatureSceneKind, WispMood>> = {
  hero: 'weaving',
  extract: 'weaving',
  importers: 'weaving',
  confirm: 'weaving',
  cta: 'ready',
  biography: 'ready',
  carry: 'ready',
};

/** Golden thread + starfield backdrop shared by every scene. */
function Backdrop({ variant = 0 }: { variant?: number }) {
  const threads = [
    'M-10 150 C 90 90, 180 190, 300 110 S 470 60, 560 120',
    'M-10 60 C 110 140, 220 30, 340 100 S 480 170, 560 80',
    'M-10 180 C 120 120, 240 200, 360 120 S 490 40, 560 90',
  ];
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 540 220" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`fi-thread-${variant}`} x1="0" x2="1">
          <stop offset="0" stopColor="#f5c542" stopOpacity="0.15" />
          <stop offset="0.5" stopColor="#f5c542" />
          <stop offset="1" stopColor="#f472b6" stopOpacity="0.4" />
        </linearGradient>
      </defs>
      {[
        [36, 34], [96, 180], [168, 44], [252, 196], [330, 30], [418, 178], [492, 52], [70, 110], [462, 118],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 2.2 : 1.3} fill="#e9d5ff" opacity={0.35 + (i % 4) * 0.14} />
      ))}
      <path d={threads[variant % threads.length]} fill="none" stroke={`url(#fi-thread-${variant})`} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 7" className="fi-thread" />
      <circle cx="70" cy="205" r="90" fill="#7c3aed" opacity="0.14" />
      <circle cx="480" cy="18" r="80" fill="#0891b2" opacity="0.1" />
    </svg>
  );
}

function Chip({ children, className = '', tone = 'purple' }: { children: React.ReactNode; className?: string; tone?: string }) {
  const tones: Record<string, string> = {
    purple: 'border-purple-300/30 bg-purple-950/70 text-purple-100',
    pink: 'border-pink-300/30 bg-pink-950/70 text-pink-100',
    cyan: 'border-cyan-300/30 bg-cyan-950/70 text-cyan-100',
    amber: 'border-amber-300/30 bg-amber-950/70 text-amber-100',
    green: 'border-emerald-300/30 bg-emerald-950/70 text-emerald-100',
  };
  return (
    <span className={`fi-float inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shadow-lg backdrop-blur-sm ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

function MiniCard({ title, lines, className = '', accent = 'text-purple-300' }: { title: string; lines: string[]; className?: string; accent?: string }) {
  return (
    <div className={`fi-float rounded-xl border border-white/15 bg-[#120826]/85 p-3 shadow-[0_16px_40px_rgba(0,0,0,0.45)] backdrop-blur-sm ${className}`}>
      <p className={`text-[10px] font-bold uppercase tracking-widest ${accent}`}>{title}</p>
      {lines.map((line) => (
        <p key={line} className="mt-1 text-xs leading-snug text-white/80">{line}</p>
      ))}
    </div>
  );
}

function PersonNode({ name, sub, className = '', ring = 'ring-purple-300/50' }: { name: string; sub: string; className?: string; ring?: string }) {
  return (
    <div className={`fi-float flex items-center gap-2 rounded-full border border-white/15 bg-[#120826]/85 py-1.5 pl-1.5 pr-3 shadow-lg backdrop-blur-sm ${className}`}>
      <span className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-purple-400 to-pink-500 text-xs font-bold text-white ring-2 ${ring}`} aria-hidden="true">
        {name.slice(0, 1)}
      </span>
      <span>
        <span className="block text-xs font-semibold leading-tight text-white">{name}</span>
        <span className="block text-[10px] leading-tight text-white/55">{sub}</span>
      </span>
    </div>
  );
}

function EraBands({ compact = false }: { compact?: boolean }) {
  const eras = [
    ['2019', 'Awakening', 'from-purple-500/70 to-purple-900/40', 'w-[26%]'],
    ['2021', 'Building years', 'from-pink-500/60 to-rose-900/40', 'w-[34%]'],
    ['2024', 'New city', 'from-cyan-500/60 to-blue-900/40', 'w-[22%]'],
    ['Now', 'Exile into orbit', 'from-amber-400/70 to-orange-900/40', 'w-[18%]'],
  ] as const;
  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {eras.map(([year, name, bg, width]) => (
        <div key={name} className="flex items-center gap-2">
          <span className="w-9 shrink-0 text-right text-[10px] font-bold text-white/50">{year}</span>
          <div className={`h-6 ${width} min-w-[92px] rounded-md bg-gradient-to-r ${bg} px-2 text-[11px] font-semibold leading-6 text-white shadow`}>
            {name}
          </div>
        </div>
      ))}
    </div>
  );
}

function SceneBody({ kind }: { kind: FeatureSceneKind }) {
  switch (kind) {
    case 'hero':
      return (
        <>
          <img
            src="/trailer/lorebook-trailer-v6-poster.jpg"
            alt=""
            loading="eager"
            className="absolute right-3 top-3 hidden w-44 rotate-2 rounded-xl border border-amber-200/30 shadow-2xl sm:block lg:w-56"
          />
          <div className="absolute left-[6%] top-1/2 w-36 -translate-y-1/2 sm:w-44">
            <Wisp mood="weaving" labelled={false} className="w-full" />
          </div>
          <Chip className="absolute left-[38%] top-[12%]" tone="cyan">💬 Chat export</Chip>
          <Chip className="absolute left-[30%] top-[38%]" tone="pink">🎵 Studio Launch playlist</Chip>
          <Chip className="absolute left-[40%] top-[64%]" tone="amber">📍 First headline show · 2019</Chip>
          <Chip className="absolute bottom-[8%] left-[24%]" tone="green">✓ You approve what files</Chip>
          <MiniCard title="Chapter woven" lines={['“The year everything changed…”']} className="absolute bottom-4 right-4 hidden md:block" accent="text-amber-300" />
        </>
      );
    case 'talk':
      return (
        <>
          <MiniCard title="Journal · tonight" lines={['“Long day. Maya called out of nowhere…”']} className="absolute left-4 top-6 w-52 -rotate-2" />
          <Chip className="absolute bottom-8 left-8" tone="cyan">🎙 Voice note · 0:42</Chip>
          <div className="absolute right-[8%] top-1/2 w-28 -translate-y-1/2"><Wisp mood="idle" labelled={false} className="w-full" /></div>
        </>
      );
    case 'extract':
      return (
        <>
          <MiniCard title="One story" lines={['Dinner with Jordan, then the drive home thinking about the studio…']} className="absolute left-4 top-8 w-48 rotate-[-2deg]" />
          <Chip className="absolute right-[26%] top-[14%]" tone="pink">👤 Jordan</Chip>
          <Chip className="absolute right-[12%] top-[42%]" tone="cyan">📍 Studio</Chip>
          <Chip className="absolute right-[28%] top-[70%]" tone="amber">💛 Longing</Chip>
          <div className="absolute bottom-2 right-3 w-20"><Wisp mood="weaving" book={false} labelled={false} className="w-full" /></div>
        </>
      );
    case 'carry':
      return (
        <>
          <div className="absolute left-4 top-1/2 w-40 -translate-y-1/2 space-y-2">
            <MiniCard title="2023 chapter" lines={['What Jordan meant to you']} />
            <MiniCard title="Pattern" lines={['You go quiet, then build']} accent="text-pink-300" />
          </div>
          <MiniCard title="New chat" lines={['“It already knows the backstory.”']} className="absolute right-4 top-1/2 w-44 -translate-y-1/2 rotate-1" accent="text-cyan-300" />
          <div className="absolute left-1/2 top-3 w-20 -translate-x-1/2"><Wisp mood="ready" book={false} labelled={false} className="w-full" /></div>
        </>
      );
    case 'history':
      return (
        <>
          <PersonNode name="Jordan" sub="known since 2021" className="absolute left-5 top-6" />
          <div className="absolute bottom-5 left-5 right-28"><EraBands compact /></div>
          <div className="absolute bottom-3 right-4 w-24"><Wisp mood="idle" labelled={false} className="w-full" /></div>
        </>
      );
    case 'romance':
    case 'dating':
      return (
        <>
          <PersonNode name="You" sub="the narrator" className="absolute left-5 top-8" ring="ring-amber-300/60" />
          <PersonNode name="Maya" sub="dated · spring" className="absolute right-5 top-8" ring="ring-pink-300/60" />
          <svg className="absolute inset-x-6 bottom-6 h-24 w-[calc(100%-3rem)]" viewBox="0 0 400 90" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 70 C 60 65, 90 20, 150 26 S 250 78, 300 60 S 370 18, 400 24" fill="none" stroke="#f472b6" strokeWidth="3" strokeLinecap="round" />
            {[[52, 44], [150, 26], [252, 72], [352, 34]].map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r="5" fill="#fbcfe8" stroke="#db2777" strokeWidth="2" />
            ))}
          </svg>
          <Chip className="absolute bottom-24 left-1/2 -translate-x-1/2" tone="pink">closeness over time ↗</Chip>
        </>
      );
    case 'timeline':
    case 'eras':
      return (
        <>
          <div className="absolute left-5 right-5 top-8"><EraBands /></div>
          <Chip className="absolute bottom-6 left-8" tone="cyan">Era → Arc → Chapter → Scene</Chip>
          <div className="absolute bottom-2 right-4 w-20"><Wisp mood="idle" book={false} labelled={false} className="w-full" /></div>
        </>
      );
    case 'knowledge':
      return (
        <>
          <MiniCard title="Belief · with receipts" lines={['“You commit to long projects under pressure.”']} className="absolute left-5 top-7 w-60 -rotate-1" accent="text-amber-300" />
          <div className="absolute bottom-10 left-6 w-52">
            <div className="h-2.5 overflow-hidden rounded-full bg-white/15"><div className="h-full w-[84%] rounded-full bg-gradient-to-r from-amber-300 to-pink-400" /></div>
            <p className="mt-1.5 text-[11px] font-semibold text-white/70">confidence 84% · 8 scenes cited</p>
          </div>
          <Chip className="absolute right-6 top-10" tone="cyan">🧾 Evidence</Chip>
          <Chip className="absolute bottom-8 right-10" tone="green">↺ Evolves over time</Chip>
        </>
      );
    case 'importers':
      return (
        <>
          <div className="absolute left-4 top-5 grid grid-cols-2 gap-2">
            <Chip tone="cyan">💬 ChatGPT</Chip><Chip tone="purple">✉️ Gmail</Chip>
            <Chip tone="pink">🎵 Spotify</Chip><Chip tone="amber">🎟 Events</Chip>
            <Chip tone="green">📸 Photos</Chip><Chip tone="purple">💼 LinkedIn</Chip>
          </div>
          <MiniCard title="Preview first" lines={['113 stories · approve to file']} className="absolute bottom-6 left-6" accent="text-emerald-300" />
          <div className="absolute right-[7%] top-1/2 w-32 -translate-y-1/2"><Wisp mood="weaving" labelled={false} className="w-full" /></div>
        </>
      );
    case 'biography':
      return (
        <>
          <div className="absolute left-1/2 top-1/2 flex w-[82%] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg shadow-2xl">
            <div className="flex-1 bg-gradient-to-br from-[#f6e8c8] to-[#e3cb9c] p-4 text-[#3b2a12]">
              <p className="text-[10px] font-bold uppercase tracking-widest">Chapter Four</p>
              <p className="mt-1 font-serif text-base font-bold leading-tight">The Building Years</p>
              <div className="mt-3 space-y-1.5" aria-hidden="true">
                {[92, 100, 84, 96, 70].map((w, i) => <div key={i} className="h-1.5 rounded bg-[#8a6a3c]/45" style={{ width: `${w}%` }} />)}
              </div>
            </div>
            <div className="w-1.5 bg-[#8a6a3c]/60" aria-hidden="true" />
            <div className="flex-1 bg-gradient-to-bl from-[#fbf1d9] to-[#e8d3a4] p-4 text-[#3b2a12]">
              <p className="text-[10px] font-bold uppercase tracking-widest">2021 — 2024</p>
              <div className="mt-3 space-y-1.5" aria-hidden="true">
                {[88, 100, 76, 94, 82, 58].map((w, i) => <div key={i} className="h-1.5 rounded bg-[#8a6a3c]/45" style={{ width: `${w}%` }} />)}
              </div>
              <p className="mt-3 text-[11px] font-semibold">Draft you edit &amp; approve</p>
            </div>
          </div>
          <div className="absolute bottom-2 right-3 w-16"><Wisp mood="ready" book={false} labelled={false} className="w-full" /></div>
        </>
      );
    case 'twin':
      return (
        <>
          <div className="absolute left-1/2 top-1/2 w-28 -translate-x-1/2 -translate-y-1/2 opacity-45 grayscale">
            <Wisp mood="idle" labelled={false} className="w-full" />
          </div>
          <svg className="absolute left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="46" fill="none" stroke="#67e8f9" strokeWidth="1.6" strokeDasharray="5 6" />
          </svg>
          <Chip className="absolute left-5 top-6" tone="cyan">🔒 Consent per capture</Chip>
          <Chip className="absolute bottom-6 right-5" tone="amber">Future roadmap — not today</Chip>
        </>
      );
    case 'companions':
      return (
        <>
          <div className="absolute left-1/2 top-1/2 w-28 -translate-x-1/2 -translate-y-1/2"><Wisp mood="idle" labelled={false} className="w-full" /></div>
          <Chip className="absolute left-[8%] top-[14%]" tone="pink">💛 Advisor</Chip>
          <Chip className="absolute right-[8%] top-[14%]" tone="purple">📜 Historian</Chip>
          <Chip className="absolute bottom-[16%] left-[6%]" tone="cyan">🎯 Strategist</Chip>
          <Chip className="absolute bottom-[16%] right-[6%]" tone="amber">📖 Biographer</Chip>
        </>
      );
    case 'characterWeb':
      return (
        <>
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 540 220" aria-hidden="true">
            <path d="M270 110 L110 55 M270 110 L430 50 M270 110 L120 170 M270 110 L425 168 M110 55 L430 50 M120 170 L425 168" stroke="#a78bfa" strokeWidth="1.6" strokeDasharray="4 5" opacity="0.65" />
          </svg>
          <PersonNode name="You" sub="center of the web" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" ring="ring-amber-300/70" />
          <PersonNode name="Jordan" sub="partner · 2021–24" className="absolute left-4 top-5" />
          <PersonNode name="Maya" sub="friend · studio" className="absolute right-4 top-5" ring="ring-pink-300/60" />
          <PersonNode name="Sam" sub="bandmate" className="absolute bottom-5 left-6" ring="ring-cyan-300/60" />
          <Chip className="absolute bottom-7 right-6" tone="amber">📍 The studio</Chip>
        </>
      );
    case 'integrations':
      return (
        <>
          <div className="absolute left-1/2 top-1/2 w-28 -translate-x-1/2 -translate-y-1/2"><Wisp mood="ready" book={false} labelled={false} className="w-full" /></div>
          <Chip className="absolute left-[6%] top-[12%]" tone="cyan">🤖 Muse</Chip>
          <Chip className="absolute right-[6%] top-[12%]" tone="purple">🤖 ChatGPT</Chip>
          <Chip className="absolute left-[4%] top-[46%]" tone="pink">🎵 Music</Chip>
          <Chip className="absolute right-[4%] top-[46%]" tone="amber">🎟 Events</Chip>
          <Chip className="absolute bottom-[10%] left-[14%]" tone="green">✉️ Email</Chip>
          <Chip className="absolute bottom-[10%] right-[14%]" tone="cyan">📸 Social</Chip>
        </>
      );
    case 'events':
      return (
        <>
          <div className="absolute left-6 top-8 w-56 -rotate-3 rounded-xl border border-dashed border-amber-200/50 bg-gradient-to-br from-[#2a1450] to-[#120826] p-4 shadow-2xl">
            <p className="text-[10px] font-bold uppercase tracking-widest text-amber-300">Admit one · synthetic</p>
            <p className="mt-1 text-lg font-bold leading-tight text-white">First Headline Show</p>
            <p className="text-xs text-white/60">Sat · The Small Room · attended ✓</p>
          </div>
          <MiniCard title="Chapter filed" lines={['Only attended becomes a past story']} className="absolute bottom-6 right-6" accent="text-emerald-300" />
          <Chip className="absolute right-8 top-8" tone="pink">🎟 Ticketmaster</Chip>
          <Chip className="absolute right-16 top-[38%]" tone="cyan">📅 Luma</Chip>
        </>
      );
    case 'privacy':
      return (
        <>
          <div className="absolute left-[10%] top-1/2 flex h-36 w-36 -translate-y-1/2 items-center justify-center rounded-full border-2 border-emerald-300/40 bg-emerald-950/40 shadow-[0_0_60px_rgba(52,211,153,0.25)]">
            <div className="w-20"><Wisp mood="idle" labelled={false} className="w-full" /></div>
          </div>
          <Chip className="absolute right-[18%] top-[18%]" tone="green">🔐 Encrypted</Chip>
          <Chip className="absolute right-[10%] top-[46%]" tone="cyan">⬇ Export everything</Chip>
          <Chip className="absolute bottom-[16%] right-[20%]" tone="amber">🗑 Delete everything</Chip>
        </>
      );
    case 'confirm':
      return (
        <>
          <MiniCard title="Wisp asks 👻" lines={['“Is Vanguard Robotics an organization?”']} className="absolute left-5 top-7 w-56 -rotate-1" accent="text-amber-300" />
          <div className="absolute bottom-8 left-6 flex gap-2">
            <Chip tone="green">✓ Approve</Chip><Chip tone="pink">✕ Reject</Chip><Chip tone="cyan">↩ Undo</Chip>
          </div>
          <div className="absolute right-[8%] top-1/2 w-28 -translate-y-1/2"><Wisp mood="weaving" labelled={false} className="w-full" /></div>
        </>
      );
    case 'cta':
      return (
        <>
          <div className="absolute left-1/2 top-1/2 w-36 -translate-x-1/2 -translate-y-1/2"><Wisp mood="ready" labelled={false} className="w-full" /></div>
          <Chip className="absolute left-[10%] top-[18%]" tone="amber">✨ Next chapter</Chip>
          <Chip className="absolute bottom-[18%] right-[10%]" tone="purple">👻 Put your soul in the machine</Chip>
        </>
      );
    default:
      return (
        <div className="absolute left-1/2 top-1/2 w-32 -translate-x-1/2 -translate-y-1/2">
          <Wisp mood={MOOD[kind] ?? 'idle'} labelled={false} className="w-full" />
        </div>
      );
  }
}

export function FeatureScene({
  kind,
  className = '',
  tall = false,
}: {
  kind: FeatureSceneKind;
  className?: string;
  tall?: boolean;
}) {
  const variant = kind.length % 3;
  return (
    <figure
      role="img"
      aria-label={SCENE_LABEL[kind]}
      data-feature-scene={kind}
      className={`relative w-full overflow-hidden rounded-2xl border border-purple-300/20 bg-gradient-to-br from-[#1b0c36] via-[#0d0619] to-[#07040d] shadow-[0_24px_60px_rgba(0,0,0,0.5)] ${tall ? 'min-h-[320px] sm:min-h-[380px]' : 'min-h-[220px]'} ${className}`}
    >
      <Backdrop variant={variant} />
      <SceneBody kind={kind} />
      <figcaption className="absolute bottom-2 left-3 text-[10px] font-medium uppercase tracking-widest text-white/35">
        Illustrative scene · synthetic
      </figcaption>
    </figure>
  );
}
