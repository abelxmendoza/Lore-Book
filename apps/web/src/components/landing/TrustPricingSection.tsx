import { Download, Eye, FileText, ScrollText, ShieldCheck, Trash2, Unplug } from 'lucide-react';

import { trackActivation, type ActivationTarget } from '../../lib/activationMetrics';

/**
 * Trust proof + pricing prep + Mem-refugee path, on the landing page.
 *
 * Honesty rules for this section: every claim names a surface that exists
 * today (audit log, disconnect, export/delete, preview-before-import,
 * provenance). No SOC 2 / end-to-end-encryption / compliance claims — we
 * do not have them, so we do not say them. Pricing is the planned founding
 * offer, labeled as not-yet-charging: there is no checkout on this page,
 * and export/delete/disconnect are never behind a paywall.
 */

const TRUST_PROOF = [
  {
    icon: ScrollText,
    title: 'Who touched your lore',
    body: 'Connected AIs leave a trail: the audit log in the app shows which AI read or wrote your lore, what it did, and when. An AI you do not recognize is one tap from revoked.',
  },
  {
    icon: Unplug,
    title: 'Disconnect stops access',
    body: 'Each AI gets its own revocable connection, approved by you on a consent screen. Disconnect it and its access stops — no shared master key to rotate.',
  },
  {
    icon: Download,
    title: 'Export is never hostage',
    body: 'Export your lore from Account → Memory & data whenever you want, paid or not. Charging is for ongoing weaving and agent access, never for getting your own life back.',
  },
  {
    icon: Trash2,
    title: 'Delete means delete here',
    body: 'Deleting lore removes it from LoreBook. The honest limit, stated in the app: it cannot delete copies already shared with a connected AI — delete those in that AI too.',
  },
  {
    icon: Eye,
    title: 'Preview before import',
    body: 'Importers parse in your browser and show dated stories before anything is filed. Email is headers only, social is your own posts only, playlists are only ones you created.',
  },
  {
    icon: FileText,
    title: 'Provenance on every entry',
    body: 'Stories carry their source and real date — ChatGPT, Gmail, Spotify, LinkedIn, Mem — so your AIs answer from evidence, and your corrections outrank every import.',
  },
] as const;

const PROOF_LINKS: Array<{ label: string; href: string; target: ActivationTarget }> = [
  { label: 'Privacy policy', href: '/privacy-policy', target: 'privacy_policy' },
  { label: 'Terms', href: '/terms', target: 'terms' },
  { label: 'Agent reference (llms.txt)', href: '/llms.txt', target: 'llms_txt' },
  { label: 'Open-source repo', href: 'https://github.com/abelxmendoza/Lore-Book', target: 'github' },
  { label: 'Try the demo', href: '/demo', target: 'demo' },
];

const PLANS = [
  {
    name: 'Lorekeeper Starter',
    price: 'Free',
    target: 'free' as ActivationTarget,
    points: [
      'Import preview and your first eras',
      'One connected AI, read-only',
      'Export, delete, and disconnect — always',
    ],
  },
  {
    name: 'Founding Lorekeeper',
    price: '$79/yr or $10/mo',
    target: 'founding' as ActivationTarget,
    points: [
      'Planned for the first 100 paying users, price locked while subscribed',
      'Multiple connected AIs, all importers, canonical eras, audit log',
      'Plain usage caps published before checkout opens — no unlimited-AI trap',
    ],
  },
  {
    name: 'Pro (later)',
    price: '$99–119/yr planned',
    target: 'pro' as ActivationTarget,
    points: [
      'Higher import and agent-write caps',
      'Advanced review and truth tools',
      'Only after founding users prove the value',
    ],
  },
] as const;

export function TrustPricingSection() {
  return (
    <section aria-label="Trust, pricing, and bringing your notes with you" className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-10 sm:mb-12">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-4 py-1 text-xs font-medium text-emerald-300 mb-4">
            <ShieldCheck className="h-3.5 w-3.5" />
            YOUR LORE. YOUR AIs. YOUR CALL.
          </div>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-3 sm:mb-4">
            Trust you can <span className="text-primary">check</span>, not just read
          </h2>
          <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto">
            LoreBook asks for the most personal data an app can hold, so the proof lives in the
            product — audit log, disconnect, export, delete, preview, provenance. We do not claim
            SOC 2 or end-to-end encryption; we have neither, and saying so is part of the point.
            What you share with a connected AI is then covered by that AI&apos;s privacy settings,
            and the app walks you through turning its training off.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {TRUST_PROOF.map((item) => (
            <div key={item.title} className="rounded-2xl border border-white/10 bg-black/40 p-5">
              <item.icon className="h-5 w-5 text-emerald-300 mb-3" />
              <h3 className="text-white font-semibold mb-1.5">{item.title}</h3>
              <p className="text-sm leading-relaxed text-white/65">{item.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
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

        <div className="mt-14 sm:mt-20">
          <div className="text-center mb-8">
            <h2 className="text-3xl sm:text-4xl font-bold text-white mb-3">
              Pay after the magic, not before
            </h2>
            <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto">
              First import something real, connect one AI, and ask it{' '}
              <em>“What chapters of my life do you know?”</em> Pricing opens for people who have
              felt that moment — a second AI, bigger imports, ongoing weaving. This page takes no
              payment today; founding pricing below is the planned offer, published so you can
              judge it before it exists.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {PLANS.map((plan) => (
              <div key={plan.name} className="rounded-2xl border border-white/10 bg-black/40 p-5 flex flex-col">
                <h3 className="text-white font-semibold">{plan.name}</h3>
                <p className="mt-1 text-2xl font-bold text-white">{plan.price}</p>
                <ul className="mt-3 space-y-2 text-sm leading-relaxed text-white/65 flex-1">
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
          <p className="mt-4 text-center text-xs leading-relaxed text-white/45">
            If payment ever lapses, your lore does not: export, delete, and disconnect stay
            available. Canceling a subscription never deletes your account.
          </p>
        </div>

        <div className="mt-14 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-6 sm:p-8">
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2">
            Coming from Mem? Bring your chapters before January 15, 2027
          </h2>
          <p className="text-sm sm:text-base leading-relaxed text-white/70 max-w-3xl">
            Mem closes January 15, 2027, and its export is Markdown notes — the notes leave, the
            learned layer does not. Export your notes from Mem while you still can, then drop the
            .zip of .md files (or a single note) into LoreBook Import Lore as-is: each note becomes
            a dated story with <code className="text-amber-200">import:mem</code> provenance,
            previewed in your browser before anything is filed, duplicates merged. No password is
            ever typed into LoreBook, and you can export everything back out anytime.
          </p>
          <a
            href="/login"
            onClick={() => trackActivation('activation_mem_import_clicked', { target: 'mem_guide' })}
            className="mt-4 inline-flex rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-2 text-sm font-medium text-amber-100 transition hover:bg-amber-400/20"
          >
            Import your Mem notes
          </a>
        </div>
      </div>
    </section>
  );
}

export default TrustPricingSection;
