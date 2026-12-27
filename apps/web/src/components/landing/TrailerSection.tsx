// © 2025 Abel Mendoza — Omega Technologies. All Rights Reserved.

import { useRef, useState } from 'react';
import { Play } from 'lucide-react';

/**
 * Product trailer v4 — a fictional life collected into swimlane eras,
 * woven into an autobiography, and carried into every connected AI.
 * The digital-replica and robot beats are framed in the film as future
 * vision, not current capability.
 *
 * The video file lives in apps/web/public/trailer/ and is served as a static
 * asset. Nothing downloads until the visitor presses play (preload="none"
 * plus a poster frame). If the asset is ever missing, the section removes
 * itself instead of showing a broken player.
 */
export const TRAILER_SRC = '/trailer/lorebook-trailer-v4.mp4';
export const TRAILER_POSTER = '/trailer/lorebook-trailer-v4-poster.jpg';

export function TrailerSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  if (unavailable) return null;

  const start = () => {
    setPlaying(true);
    void videoRef.current?.play().catch(() => setUnavailable(true));
  };

  return (
    <section className="py-12 sm:py-20 px-4 sm:px-6 lg:px-8" aria-labelledby="trailer-heading">
      <div className="max-w-5xl mx-auto">
        <div className="text-center mb-8">
          <p className="text-xs font-mono text-primary/80 uppercase tracking-widest mb-2">
            Watch the trailer
          </p>
          <h2 id="trailer-heading" className="text-3xl sm:text-4xl font-bold text-white mb-4">
            Put your soul into the <span className="text-primary">AI</span>
          </h2>
          <p className="text-base sm:text-lg text-white/70 max-w-2xl mx-auto leading-relaxed">
            Collect your lore, weave the chapters, write and publish your
            autobiography — then carry yourself into every AI you connect, so
            you never start over.
          </p>
        </div>

        <div className="relative overflow-hidden rounded-3xl border border-purple-400/20 bg-black/60 shadow-[0_0_60px_rgba(168,85,247,0.25)]">
          <video
            ref={videoRef}
            className="block aspect-video w-full"
            src={TRAILER_SRC}
            poster={TRAILER_POSTER}
            preload="none"
            playsInline
            controls={playing}
            onError={() => setUnavailable(true)}
            aria-label="LoreBook trailer: collect your lore, publish your autobiography, carry yourself into every AI"
          />
          {!playing && (
            <button
              type="button"
              onClick={start}
              className="group absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/25 transition-colors hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label="Play the LoreBook trailer"
            >
              <span className="flex h-20 w-20 items-center justify-center rounded-full border border-purple-300/40 bg-purple-500/25 backdrop-blur-sm transition-transform group-hover:scale-105">
                <Play className="h-9 w-9 fill-white text-white" aria-hidden="true" />
              </span>
              <span className="text-sm font-mono uppercase tracking-widest text-white/85">
                Play trailer · 1:20
              </span>
            </button>
          )}
        </div>

        <p className="mt-6 text-center text-sm sm:text-base text-white/55">
          Then ask your AI: <span className="text-white/85">“What chapters of my life do you know?”</span>
        </p>
      </div>
    </section>
  );
}
