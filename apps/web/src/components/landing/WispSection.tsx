// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { Wisp, WispEmoji, type WispMood } from '../Wisp';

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
const WISP_STATES: { mood: WispMood; label: string; meaning: string }[] = [
  { mood: 'weaving', label: 'Weaving', meaning: 'New lore is being woven into your record' },
  { mood: 'ready', label: 'Ready', meaning: 'Your chapters are ready for every AI you connect' },
  { mood: 'idle', label: 'Keeping watch', meaning: 'Provenance kept — what changed, and what needs your call' },
];

export function WispSection() {
  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8" aria-labelledby="wisp-heading">
      <div className="max-w-5xl mx-auto rounded-3xl border border-purple-400/20 bg-black/40 backdrop-blur-sm px-6 py-10 sm:px-12 sm:py-14">
        <div className="flex flex-col sm:flex-row items-center gap-8 sm:gap-12">
          <div className="shrink-0 rounded-full border border-amber-300/25 bg-amber-400/10 p-6">
            <Wisp className="h-28 w-28 sm:h-36 sm:w-36" />
          </div>

          <div className="text-center sm:text-left">
            <p className="text-xs font-mono text-primary/80 uppercase tracking-widest mb-2">
              <WispEmoji /> Meet the mascot
            </p>
            <h2 id="wisp-heading" className="text-3xl sm:text-4xl font-bold text-white mb-4">
              Wisp, the <span className="text-primary">Lorekeeper</span>
            </h2>
            <p className="text-base sm:text-lg text-white/75 leading-relaxed mb-4">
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
                    className="rounded-full border border-amber-300/25 bg-amber-400/10 px-3 py-1 text-xs text-amber-200/90"
                  >
                    {trait}
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>

        <div className="mt-10 grid gap-3 border-t border-white/10 pt-8 sm:grid-cols-3">
          {WISP_STATES.map((state) => (
            <div
              key={state.label}
              className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left"
            >
              <Wisp mood={state.mood} labelled={false} book={false} className="h-12 w-12 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-white">{state.label}</p>
                <p className="text-xs leading-relaxed text-white/55">{state.meaning}</p>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-xs text-white/40">
          You will meet the same Wisp in onboarding, imports, and empty corners of the app —
          one ghost <WispEmoji />, keeping one record.
        </p>
      </div>
    </section>
  );
}
