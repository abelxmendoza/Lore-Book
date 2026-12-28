// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useNavigate } from 'react-router-dom';
import { Button } from '../ui/button';
import { ArrowRight, Shield, Sparkles } from 'lucide-react';
import { HeroLogo } from './HeroLogo';
import { RotatingHeroHeadline } from './RotatingHeroHeadline';
import { TiltCard3D } from './TiltCard3D';
import { CompactEntityChip } from '../../features/chat/components/CompactEntityChip';
import { chipColorForEntity } from '../../lib/entityTypeColors';
import type { CertifiedEntityType } from '../../types/certifiedEntity';
import './HeroSection.css';

const ENTITY_CHIPS = [
  { label: 'Mom', type: 'character' },
  { label: 'Portland', type: 'location' },
  { label: 'New job', type: 'event' },
  { label: 'Alex', type: 'character' },
] satisfies Array<{ label: string; type: CertifiedEntityType }>;

// Semantic/theme chips — concepts extracted by lexical intelligence, not entities.
// Styled as a quieter, secondary category using existing neutral tokens.
const SEMANTIC_CHIPS = ['Self-doubt', 'Growth', 'New chapter'] as const;

const ChatPreview = () => (
  <TiltCard3D
    maxTilt={4.5}
    glowColor="rgba(154, 77, 255, 0.24)"
    className="hero-chat-enter hero-chat-panel w-full rounded-2xl border border-purple-400/25 bg-gradient-to-b from-[#130a24]/90 to-[#080510]/92 backdrop-blur-md shadow-[0_28px_80px_rgba(0,0,0,0.65),0_0_50px_rgba(154,77,255,0.16)]"
  >
    <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-white/10 bg-white/[0.03]">
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="w-2.5 h-2.5 rounded-full bg-rose-400/60 shrink-0" />
        <div className="w-2.5 h-2.5 rounded-full bg-amber-400/60 shrink-0" />
        <div className="w-2.5 h-2.5 rounded-full bg-emerald-400/60 shrink-0" />
        <span className="ml-1.5 text-[10px] sm:text-xs text-white/45 truncate">LoreBook · Career thread</span>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[9px] sm:text-[10px] font-mono uppercase tracking-wider text-cyan-200/90 shrink-0">
        <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-pulse" aria-hidden="true" />
        Live lore
      </span>
    </div>

    <div className="px-3 sm:px-4 py-3 sm:py-4 space-y-2.5 sm:space-y-3">
      <div className="flex flex-wrap gap-1 sm:gap-1.5">
        {ENTITY_CHIPS.map((chip) => (
          <CompactEntityChip
            key={chip.label}
            className={`px-1.5 sm:px-2 py-0.5 max-w-none ${chipColorForEntity({ type: chip.type, status: 'confirmed' })}`}
          >
            {chip.label}
          </CompactEntityChip>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
        <span className="text-[9px] sm:text-[10px] font-mono uppercase tracking-wider text-white/35">Themes</span>
        {SEMANTIC_CHIPS.map((chip) => (
          <span
            key={chip}
            className="rounded-full border border-dashed border-purple-300/25 bg-purple-500/[0.06] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-xs italic text-purple-100/70"
          >
            {chip}
          </span>
        ))}
      </div>

      <div className="flex justify-end">
        <div className="rounded-xl rounded-tr-sm bg-gradient-to-br from-purple-600/35 to-fuchsia-600/25 border border-purple-400/30 px-3 sm:px-3.5 py-2 sm:py-2.5 text-white/95 text-[11px] sm:text-sm leading-relaxed max-w-[94%] shadow-[0_8px_24px_rgba(139,61,255,0.18)]">
          I finally got the job offer from Portland. I'm excited — but now that it's actually
          happening, I'm starting to second-guess everything again.
        </div>
      </div>

      <div className="flex gap-2 sm:gap-2.5 items-start">
        <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-gradient-to-br from-purple-500 via-fuchsia-500 to-cyan-400 shrink-0 mt-0.5 shadow-[0_0_14px_rgba(168,85,247,0.6)]" />
        <div className="rounded-xl rounded-tl-sm bg-white/[0.06] border border-white/10 px-3 sm:px-3.5 py-2 sm:py-2.5 text-white/85 text-[11px] sm:text-sm leading-relaxed min-w-0">
          <span className="text-purple-300 font-medium">Noted.</span> This feels like your call with
          Mom in March — when Portland stopped being an idea and started feeling real. Hesitation tends
          to show up right before your big transitions: Austin, changing majors, now Portland. Same
          quiet question every time — <span className="italic text-white/75">"What if I'm not ready?"</span>
        </div>
      </div>

      <div className="flex justify-end">
        <div className="rounded-xl rounded-tr-sm bg-gradient-to-br from-purple-600/35 to-fuchsia-600/25 border border-purple-400/30 px-3 sm:px-3.5 py-2 sm:py-2.5 text-white/95 text-[11px] sm:text-sm leading-relaxed max-w-[92%] sm:max-w-[88%]">
          Damn. I didn't even realize I was doing it again. Alex said almost the same thing when I was
          talking myself out of accepting.
        </div>
      </div>

      <div className="flex gap-2 sm:gap-2.5 items-start">
        <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-gradient-to-br from-purple-500 via-fuchsia-500 to-cyan-400 shrink-0 mt-0.5 shadow-[0_0_14px_rgba(168,85,247,0.6)]" />
        <div className="rounded-xl rounded-tl-sm bg-white/[0.06] border border-white/10 px-3 sm:px-3.5 py-2 sm:py-2.5 text-white/80 text-[11px] sm:text-sm leading-relaxed min-w-0">
          But none of those moments were
          ever actually stopped by the doubt — you move first and build the confidence after. The
          pattern isn't <span className="text-white/95 font-medium">self-doubt</span>. It's
          <span className="text-white/95 font-medium"> growth</span> showing up disguised as fear.
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-purple-400/20 bg-white/[0.04] px-3 sm:px-3.5 py-2 sm:py-2.5 mt-0.5">
        <span className="text-white/30 text-[10px] sm:text-xs flex-1 truncate">What's on your mind…</span>
        <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center shrink-0 shadow-[0_0_12px_rgba(168,85,247,0.6)]">
          <ArrowRight className="h-2.5 w-2.5 sm:h-3 sm:w-3 text-white" />
        </div>
      </div>
    </div>
  </TiltCard3D>
);

export const HeroSection = () => {
  const navigate = useNavigate();

  return (
    <section className="relative min-h-0 md:min-h-[92vh] px-4 sm:px-6 lg:px-8 pt-[max(5rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] sm:pb-12 md:pb-16">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_62%_48%_at_26%_24%,rgba(154,77,255,0.24),transparent_62%),radial-gradient(ellipse_52%_44%_at_76%_62%,rgba(34,211,238,0.12),transparent_60%),radial-gradient(ellipse_40%_36%_at_55%_12%,rgba(232,121,249,0.12),transparent_60%)] pointer-events-none" />

      <div className="relative z-10 max-w-7xl mx-auto w-full min-w-0">
        <div className="hero-layout">
          <div className="hero-headline-panel">
            <RotatingHeroHeadline />
          </div>

          <div className="hero-logo-column">
            <HeroLogo variant="hero" />
            <p className="hero-logo-tagline inline-flex items-center justify-center gap-1.5">
              <Sparkles className="h-3 w-3 text-purple-300/80" aria-hidden="true" />
              Life memory · Early access
            </p>

            <div className="hero-logo-support">
              <p className="hero-copy-lead">
                Collect your lore, weave it into chapters, compile your biography — and carry
                yourself into every AI you connect.
              </p>

              <div className="hero-copy-actions">
                <Button
                  type="button"
                  onClick={() => navigate('/login')}
                  size="lg"
                  className="w-full sm:w-auto bg-gradient-to-r from-purple-500 via-fuchsia-500 to-pink-500 hover:from-purple-400 hover:via-fuchsia-500 hover:to-pink-500 text-sm sm:text-base px-5 sm:px-6 py-4 sm:py-5 min-h-[48px] shadow-[0_12px_36px_rgba(168,85,247,0.45)] transition-all duration-300 hover:-translate-y-0.5"
                >
                  Start a conversation
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  onClick={() => navigate('/demo')}
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto border-purple-300/25 bg-white/[0.03] text-white/85 hover:bg-purple-500/15 hover:border-purple-300/45 text-sm sm:text-base px-5 sm:px-6 py-4 sm:py-5 min-h-[48px] backdrop-blur-sm transition-all duration-300 hover:-translate-y-0.5"
                >
                  Try demo
                </Button>
              </div>

              <div className="hero-copy-trust">
                <div className="flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>Private by default</span>
                </div>
                <span className="hidden sm:inline text-white/20">·</span>
                <span>Export anytime</span>
                <span className="hidden sm:inline text-white/20">·</span>
                <span>Free to start</span>
              </div>
            </div>
          </div>

          <div className="hero-content-column">
            <ChatPreview />
          </div>
        </div>

        <div className="hero-flow-stats mt-10 sm:mt-12 lg:mt-14 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-5 border-t border-purple-400/15 pt-6 sm:pt-8 lg:pt-10">
          {[
            { num: '01', value: 'Collect', sub: 'Talk + import your trail' },
            { num: '02', value: 'Weave', sub: 'Chapters in order' },
            { num: '03', value: 'Print', sub: 'Biography as a PDF book' },
            { num: '04', value: 'Carry', sub: 'Yourself into every AI' },
          ].map(({ num, value, sub }, stepIndex) => (
            <div
              key={value}
              className="hero-flow-stat rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3.5 text-center lg:text-left backdrop-blur-sm transition-all duration-300 hover:border-purple-400/35 hover:bg-purple-500/[0.06]"
              style={{ animationDelay: `${stepIndex * 140}ms` }}
            >
              <div className="flex items-baseline justify-center lg:justify-start gap-2 mb-0.5">
                <span className="text-[10px] font-mono text-purple-300/60">{num}</span>
                <p className="text-sm sm:text-lg md:text-xl font-bold text-primary">{value}</p>
              </div>
              <p className="text-[10px] sm:text-xs text-white/50 leading-snug">{sub}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
