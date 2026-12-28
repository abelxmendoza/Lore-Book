// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useState } from 'react';
import { Wisp, WispEmoji, type WispMood } from '../Wisp';
import { TiltCard3D } from './TiltCard3D';

/**
 * Wisp the Lorekeeper — LoreBook's mascot.
 *
 * Wisp is not another assistant personality bolted onto the product. Wisp
 * represents the user's soul in the machine: the ghost of who they have been,
 * kept in their lore, so every AI they connect meets the same person.
 *
 * The ghost itself is the shared `Wisp` component — the same glowing soul
 * rising from the LoreBook, with amber eyes and a golden thread, that appears
 * on the landing page, in onboarding, empty states, and anywhere else Wisp
 * shows up in the app.
 */
const WISP_STATES: { mood: WispMood; label: string; meaning: string; glow: string }[] = [
  {
    mood: 'weaving',
    label: 'Weaving',
    meaning: 'New lore is being woven into your record',
    glow: 'from-purple-500/30 via-fuchsia-500/20 to-amber-400/25',
  },
  {
    mood: 'ready',
    label: 'Ready',
    meaning: 'Your chapters are ready for every AI you connect',
    glow: 'from-purple-500/30 via-cyan-400/20 to-violet-500/25',
  },
  {
    mood: 'idle',
    label: 'Keeping watch',
    meaning: 'Provenance kept — what changed, and what needs your call',
    glow: 'from-purple-600/30 via-violet-500/20 to-amber-300/20',
  },
];

export function WispSection() {
  const [activeMood, setActiveMood] = useState<WispMood>('idle');
  const currentState = WISP_STATES.find((s) => s.mood === activeMood) ?? WISP_STATES[2];

  return (
    <section className="relative z-10 py-14 sm:py-24 px-4 sm:px-6 lg:px-8" aria-labelledby="wisp-heading">
      <div className="max-w-5xl mx-auto">
        <TiltCard3D
          maxTilt={3.5}
          glowColor="rgba(154, 77, 255, 0.2)"
          className="rounded-3xl border border-purple-400/25 bg-gradient-to-br from-[#130a24]/90 via-[#0b0616]/92 to-[#07040d]/95 backdrop-blur-md px-6 py-10 sm:px-12 sm:py-14 shadow-[0_32px_90px_rgba(0,0,0,0.65),0_0_70px_rgba(154,77,255,0.14)]"
        >
          <div className="flex flex-col sm:flex-row items-center gap-8 sm:gap-12">
            {/* 3D Orbital Pedestal showcasing the logo-faithful spectral Wisp */}
            <div className="relative shrink-0 flex flex-col items-center">
              <div
                className="relative flex h-44 w-44 sm:h-52 sm:w-52 items-center justify-center rounded-full"
                style={{ perspective: '900px' }}
              >
                {/* Volumetric back aura */}
                <div
                  aria-hidden="true"
                  className={`absolute inset-1 rounded-full bg-gradient-to-tr ${currentState.glow} blur-2xl transition-all duration-500`}
                />
                {/* Tilted orbital rings. The wrapper holds the tilt so the spin keeps it. */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{ transform: 'rotateX(68deg) rotateZ(-14deg)' }}
                >
                  <div className="h-full w-full rounded-full border border-dashed border-purple-300/40 shadow-[0_0_24px_rgba(154,77,255,0.3)] motion-safe:animate-[spin_18s_linear_infinite]" />
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-3"
                  style={{ transform: 'rotateX(68deg) rotateZ(24deg)' }}
                >
                  <div className="h-full w-full rounded-full border border-dashed border-amber-300/35 motion-safe:animate-[spin_24s_linear_infinite_reverse]" />
                </div>
                {/* Pedestal core */}
                <div className="relative flex h-36 w-36 sm:h-44 sm:w-44 items-center justify-center rounded-full border border-purple-300/25 bg-gradient-to-b from-purple-950/70 via-[#120822]/85 to-black/90 shadow-[inset_0_1px_18px_rgba(185,140,255,0.28)]">
                  <Wisp mood={activeMood} className="h-32 w-32 sm:h-40 sm:w-40" />
                </div>
              </div>
              <span className="mt-2 rounded-full border border-purple-400/30 bg-purple-500/15 px-3 py-0.5 text-[10px] font-mono uppercase tracking-[0.2em] text-purple-200/85">
                {currentState.label}
              </span>
            </div>

            <div className="text-center sm:text-left">
              <p className="text-xs font-mono text-primary/85 uppercase tracking-[0.25em] mb-2">
                <WispEmoji /> Meet the mascot
              </p>
              <h2 id="wisp-heading" className="text-3xl sm:text-4xl font-bold text-white mb-4">
                Wisp, the <span className="bg-gradient-to-r from-purple-300 via-primary to-cyan-300 bg-clip-text text-transparent">Lorekeeper</span>
              </h2>
              <p className="text-base sm:text-lg text-white/80 leading-relaxed mb-4">
                Wisp is your soul in the machine — the ghost of who you have been, kept
                in your lore. Every chapter, person, place, and turning point you record
                becomes part of that ghost, so you stop starting over with every AI.
              </p>
              <p className="text-sm sm:text-base text-white/55 leading-relaxed mb-6">
                Wisp is not a chatbot pretending to be you. Wisp keeps the record true —
                where each memory came from, what changed, and what still needs your
                call — and carries it into every conversation, with every AI you connect.
              </p>
              <ul className="flex flex-wrap justify-center sm:justify-start gap-2" aria-label="What Wisp does">
                {['Keeps the record true', 'Weaves eras in order', 'Carries lore to every AI'].map(
                  (trait) => (
                    <li
                      key={trait}
                      className="rounded-full border border-purple-400/30 bg-purple-500/12 px-3.5 py-1 text-xs font-medium text-purple-100/90 shadow-[0_0_16px_rgba(154,77,255,0.18)]"
                    >
                      {trait}
                    </li>
                  ),
                )}
              </ul>
            </div>
          </div>

          <div className="mt-10 grid gap-3 border-t border-white/10 pt-8 sm:grid-cols-3">
            {WISP_STATES.map((state) => {
              const selected = activeMood === state.mood;
              return (
                <button
                  key={state.label}
                  type="button"
                  onClick={() => setActiveMood(state.mood)}
                  onMouseEnter={() => setActiveMood(state.mood)}
                  aria-pressed={selected}
                  className={`group flex items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-all duration-300 ${
                    selected
                      ? 'border-purple-400/55 bg-purple-500/15 shadow-[0_0_28px_rgba(154,77,255,0.22)] -translate-y-0.5'
                      : 'border-white/10 bg-white/[0.03] hover:border-purple-400/30 hover:bg-white/[0.055]'
                  }`}
                >
                  <Wisp mood={state.mood} labelled={false} book={false} className="h-14 w-14 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-white">{state.label}</p>
                    <p className="text-xs leading-relaxed text-white/60">{state.meaning}</p>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-center text-xs text-white/45">
            You will meet the same Wisp in onboarding, imports, and empty corners of the app —
            one ghost <WispEmoji />, keeping one record.
          </p>
        </TiltCard3D>
      </div>
    </section>
  );
}
