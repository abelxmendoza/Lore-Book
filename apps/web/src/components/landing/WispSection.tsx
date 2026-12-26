// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

/**
 * Wisp the Lorekeeper — LoreBook's mascot.
 *
 * Wisp is not another assistant personality bolted onto the product. Wisp
 * represents the user's soul in the machine: the ghost of who they have been,
 * kept in their lore, so every AI they connect meets the same person.
 */
function WispMark() {
  return (
    <svg
      viewBox="0 0 120 132"
      role="img"
      aria-label="Wisp the Lorekeeper, a small ghost"
      className="h-28 w-28 sm:h-36 sm:w-36 drop-shadow-[0_0_28px_rgba(168,85,247,0.45)]"
    >
      <defs>
        <linearGradient id="wisp-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f5f3ff" />
          <stop offset="55%" stopColor="#ddd6fe" />
          <stop offset="100%" stopColor="#a78bfa" stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <path
        d="M60 6c26 0 44 20 44 46v58l-13-10-11 12-10-11-10 11-10-11-11 12-13-10V52C16 26 34 6 60 6Z"
        fill="url(#wisp-body)"
      />
      <circle cx="44" cy="54" r="5.5" fill="#2e1065" />
      <circle cx="76" cy="54" r="5.5" fill="#2e1065" />
      <path
        d="M50 72c3 3.5 6.5 5 10 5s7-1.5 10-5"
        fill="none"
        stroke="#2e1065"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <circle cx="34" cy="67" r="5" fill="#f0abfc" opacity="0.55" />
      <circle cx="86" cy="67" r="5" fill="#f0abfc" opacity="0.55" />
    </svg>
  );
}

export function WispSection() {
  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8" aria-labelledby="wisp-heading">
      <div className="max-w-5xl mx-auto rounded-3xl border border-purple-400/20 bg-black/40 backdrop-blur-sm px-6 py-10 sm:px-12 sm:py-14">
        <div className="flex flex-col sm:flex-row items-center gap-8 sm:gap-12">
          <div className="shrink-0 rounded-full border border-purple-400/25 bg-purple-500/10 p-6">
            <WispMark />
          </div>

          <div className="text-center sm:text-left">
            <p className="text-xs font-mono text-primary/80 uppercase tracking-widest mb-2">
              Meet the mascot
            </p>
            <h2 id="wisp-heading" className="text-3xl sm:text-4xl font-bold text-white mb-4">
              Wisp, the <span className="text-primary">Lorekeeper</span>
            </h2>
            <p className="text-base sm:text-lg text-white/75 leading-relaxed mb-4">
              Wisp is your soul in the machine — the ghost of who you have been, kept
              in your lore. Every chapter, person, place, and turning point you record
              becomes part of that ghost, so you stop starting over with every AI.
            </p>
            <p className="text-sm sm:text-base text-white/55 leading-relaxed">
              Wisp is not a chatbot pretending to be you. Wisp keeps the record true —
              where each memory came from, what changed, and what still needs your
              call — and carries it into every conversation, with every AI you connect.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
